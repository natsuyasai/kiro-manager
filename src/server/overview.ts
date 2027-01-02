// 画面に渡す全体と、確認が必要なものの一覧。
import fs from 'node:fs';
import path from 'node:path';
import { isGoing, stepsOver } from '../shared/plan.ts';
import { tailOf } from '../shared/replies.ts';
import { picksOf, TOOLS } from '../shared/tools.ts';
import type { ToolId } from '../shared/tools.ts';
import { inPart, inTalk } from '../shared/talk.ts';
import {
  askedNow,
  finishesOf,
  outcomes,
  questionLabel,
  requestState,
} from '../shared/requests.ts';
import { STATE_LABEL, isLive, lastJob, needsUser } from '../shared/states.ts';
import type {
  ActorView,
  Disk,
  FixedTalk,
  FlowSign,
  Message,
  Part,
  Plan,
  Project,
  RequestItem,
  TalkView,
  Thought,
  Turn as Waiting,
  TurnKind,
  View,
} from '../shared/types.ts';
import type { Core } from './common/core.ts';
import { WIN } from './common/proc.ts';
import type { Actor } from './agents/actors.ts';
import { nowUsing } from './agents/offer.ts';
import { jobIn } from './agents/backs.ts';
import { clipped, spoken, subsOnly, toolView } from './agents/spoken.ts';
import { isMain, mainId } from './common/values.ts';
import type { Parts } from './parts.ts';

const MAX_TALK = 300;
/** 探した発言の前に、一緒に渡す数 */
const MARGIN = 20;
const MAX_DONE = 30;
const MAX_PERMS = 300;
/** 画面が受け取るたびに渡す、書きかけの返事の長さ */
const MAX_LIVE = 30_000;
const DISK_MS = 5000;
/** ホームに出す、終わった依頼の数 */
const MAX_OVER = 8;
/** ホームに出す報告の長さ */
const MAX_RESULT = 200;
const clip = (text: string): string =>
  text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}…` : text;

/** 段の発言は、その作業のものとして数える */
const whoOf = (m: Message): string => m.who.split(':')[0] ?? m.who;

/** 画面に渡す分。会話と、作業ごとのやり取りを別々に数えるので、作業が多く話しても会話は減らない */
export function recent(
  all: readonly Message[],
  max = MAX_TALK,
): Pick<View, 'msgs' | 'older' | 'cut'> {
  const talk = all.filter(inTalk);
  const work = all.filter((m) => !inTalk(m));
  const kept = new Set([...talk.slice(-max), ...work.slice(-max)]);
  // 渡さなかった分が、どの作業と依頼のものか。詳細は、これを見て「まだ読み込んでいない」と伝える
  const left = all.filter((m) => !kept.has(m));
  const cut = {
    tasks: [...new Set(left.filter((m) => !inTalk(m)).flatMap((m) => [whoOf(m), m.to]))],
    jobs: [...new Set(left.flatMap((m) => (inTalk(m) && m.job !== undefined ? [m.job] : [])))],
    files: left.some((m) => inPart(m, { files: true })),
  };
  return { msgs: all.filter((m) => kept.has(m)), older: Math.max(0, talk.length - max), cut };
}

/** 1つの作業、依頼、渡したファイルの発言のうち、beforeより古い分。beforeが空なら、新しいほうから */
export function pastOf(
  all: readonly Message[],
  part: Part,
  before: string,
  max = MAX_TALK,
): Pick<View, 'msgs' | 'older'> {
  const mine = all.filter((m) => inPart(m, part));
  const at = before === '' ? mine.length : mine.findIndex((m) => m.id === before);
  const old = at === -1 ? [] : mine.slice(0, at);
  return { msgs: old.slice(-max), older: Math.max(0, old.length - max) };
}

/** 前に渡した分より古い会話。新しいほうから、一度に渡す分だけ。fromがあれば、その発言の少し前まで */
export function past(
  all: readonly Message[],
  before: string,
  max = MAX_TALK,
  from = '',
): Pick<View, 'msgs' | 'older'> {
  const talk = all.filter(inTalk);
  const at = talk.findIndex((m) => m.id === before);
  const old = at === -1 ? [] : talk.slice(0, at);
  const start = old.findIndex((m) => m.id === from);
  const count = start === -1 ? max : Math.max(max, old.length - start + MARGIN);
  return { msgs: old.slice(-count), older: Math.max(0, old.length - count) };
}

/** 見た所より後の、メインセッションの返事の数。見た所の記録がなければ、全部見たものとする */
export const freshOf = (msgs: readonly Message[], seen: string | undefined): number =>
  seen === undefined
    ? 0
    : msgs.filter((m) => m.who === 'main' && m.quiet !== true && m.id > seen).length;

const iso = (ms: number): string => new Date(ms).toISOString();

/** ワークフローが動いているかの手がかり。作業の会話の知らせは数えない */
function signOf({ staged, flows, agent }: Actor): FlowSign {
  const heard = iso(Math.max(staged, flows.last, ...agent.steps.map((s) => s.last)));
  return { heard, ...(flows.asked === undefined ? {} : { asked: flows.asked }) };
}

export class Overview {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly #risky = new Map<string, boolean>();
  readonly #disks = new Map<string, { at: number; disk: Disk }>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  #actorView(id: string): ActorView | null {
    const a = this.#parts.actors.running.get(id);
    if (a === undefined) return null;
    const s = a.session;
    const talks = s === null ? [] : [s, ...a.agent.steps];
    const tools = talks.flatMap((x) => [...x.tools.entries()]).slice(-12);
    // ワークフローの間は、こちらから様子を聞いた答えも届く。それだけでは、進んでいるとは分からない
    const heard = a.flows.active ? a.flows.last : a.agent.heard;
    const last = Math.max(a.staged, heard, ...talks.map((x) => x.last));
    // 許可への回答を待っている間は、Kiroが黙っているのではない
    const quiet = a.stage !== null && !talks.some((x) => x.asking);
    const subs =
      a.busy && s !== null && isMain(id)
        ? subsOnly(spoken(s).marks).flatMap((m) => ('tool' in m ? [m.tool] : []))
        : [];
    const front =
      s?.turn === true && !a.flows.active
        ? [...s.tools]
            .filter(
              ([, t]) =>
                t['kind'] === 'execute' && t['status'] === 'in_progress' && jobIn(t) === '',
            )
            .map(([key, t]) => toolView(key, t))
        : [];
    return {
      tool: a.tool,
      live: tailOf(a.live, 6000),
      ...(a.busy && s?.thinking !== undefined ? { thought: s.thinking } : {}),
      ...(subs.length === 0 ? {} : { subs }),
      tools: tools.map(([key, t]) => toolView(key, t)),
      quiet: quiet ? Math.round((Date.now() - last) / 1000) : 0,
      ...(a.stage === null ? {} : { stage: a.stage }),
      ...(a.agent.limited ? { limited: true } : {}),
      use: nowUsing(s?.offer ?? null),
      ...(s === null || a.agent.dead ? {} : { session: s.id }),
      ...(a.packing === null ? {} : { packing: true }),
      ...(s === null || a.agent.dead || s.backs.views.length === 0 ? {} : { backs: s.backs.views }),
      ...(front.length === 0 ? {} : { front }),
      stepUses: a.agent.steps.flatMap((x) => {
        const use = nowUsing(x.offer);
        const title = a.flows.nameOf(x.id);
        return use === null || title === '' ? [] : [{ title, use }];
      }),
    };
  }

  /** 詳細の会話に出す、まだ記録になっていない分 */
  #talk(id: string): TalkView | null {
    const a = this.#parts.actors.running.get(id);
    if (a === undefined) return null;
    const s = a.session;
    const now = clipped(a.busy && s !== null ? spoken(s) : { raw: '', marks: [] }, MAX_LIVE);
    return {
      text: now.raw,
      marks: now.marks,
      ...(a.busy && s?.thinking !== undefined ? { thought: s.thinking } : {}),
      steps: a.flows.active
        ? (a.flows.run?.steps ?? []).flatMap((step) => {
            const session = a.agent.steps.findLast((x) => a.flows.idOf(x.id) === step.id);
            if (session === undefined) return [];
            const { raw: text, marks } = clipped(spoken(session), MAX_LIVE);
            return [
              {
                id: step.id,
                title: step.title,
                state: step.state,
                text,
                marks,
                ...(session.thinking === undefined ? {} : { thought: session.thinking }),
                heard: iso(Math.max(session.last, a.staged)),
                ...(session.asking ? { asking: true } : {}),
              },
            ];
          })
        : [],
      ...(a.flows.active ? { flow: signOf(a) } : {}),
      steers: a.steers,
      canCut: s?.turn === true && !a.flows.active && !a.cut,
    };
  }

  /** フォルダが今あるか。画面に渡すたびに読みに行かないよう、少しの間は前の答えを使う */
  #disk(dir: string): Disk {
    const old = this.#disks.get(dir);
    if (old !== undefined && Date.now() - old.at < DISK_MS) return old.disk;
    const has = (id: ToolId): boolean => fs.existsSync(path.join(dir, TOOLS[id].folder));
    const disk = { found: fs.existsSync(dir), kiro: has('kiro'), claude: has('claude') };
    this.#disks.set(dir, { at: Date.now(), disk });
    return disk;
  }

  /** フォルダの上のどこかに、このアプリを展開したフォルダがあるか。画面に渡すたびに調べ直さない */
  #isRisky(dir: string): boolean {
    const known = this.#risky.get(dir);
    if (known !== undefined) return known;
    const up = path.dirname(dir);
    const risky = up !== dir && (this.#core.options.isUnpacked(up) || this.#isRisky(up));
    this.#risky.set(dir, risky);
    return risky;
  }

  riskyDir(): string | null {
    const projects = this.#core.store.all('project', (p) => !p.hidden).map((p) => p.dir);
    return [this.#parts.settings.root, ...projects].find((d) => this.#isRisky(d)) ?? null;
  }

  /** このプロジェクトで、利用者の番のもの */
  turnsOf(p: Project): Waiting[] {
    const out: Waiting[] = [];
    const add = (
      kind: TurnKind,
      id: string,
      label: string,
      title: string,
      since: string,
      {
        task = null,
        job,
        calm = false,
      }: { task?: string | null; job?: string | undefined; calm?: boolean } = {},
    ): void => {
      const of = { project: p.id, projectName: p.name, ...(job === undefined ? {} : { job }) };
      out.push({ id, ...of, task, kind, label, title, since, ...(calm ? { calm } : {}) });
    };
    const { plans } = this.#parts;
    const going = plans.going(p.id);
    const at = p.mainAt ?? p.at;
    // 計画と一緒に止めた時は、計画のカード1枚から再開できる
    const together = p.mainWith === true && going.some((x) => x.pause?.by === 'stop');
    if (p.main === 'stopped' && !together)
      add('main', `${p.id}-main`, 'メインセッションが停止中', p.mainWhy, at);
    for (const q of askedNow(p)) {
      const id = `${p.id}-question-${q.id ?? ''}`;
      add('question', id, questionLabel(q), q.text, q.at ?? at, { job: q.job });
    }
    for (const f of finishesOf(p))
      add('finish', `${p.id}-finish-${f.job}`, '依頼の完了', f.text, f.at, {
        job: f.job,
        calm: true,
      });
    for (const x of plans.proposed(p.id))
      add('plan', x.id, '計画の承認', x.goal, x.since, { job: x.job });
    for (const x of going)
      if (x.state === 'paused')
        add('plan', x.id, '計画の一時停止', x.goal, x.since, { job: x.job });
    const tasks = this.#core.tasksOf(p.id);
    for (const t of tasks) {
      if (!needsUser(t) || plans.covers(t)) continue;
      const title = `${this.#core.placeName(t)}: ${t.title}`;
      const of = { task: t.id, job: t.job, calm: t.state === 'ready' };
      add('task', t.id, STATE_LABEL[t.state], title, t.since, of);
    }
    for (const { view: a } of this.#parts.permits.asks.values()) {
      if (a.project !== p.id) continue;
      const t = tasks.find((x) => x.id === a.actor);
      const of = { task: t?.id ?? null, job: t?.job };
      add('ask', a.id, '許可待ち', `${a.label}: ${a.command ?? a.title}`, a.at, of);
    }
    return out;
  }

  /** すべてのプロジェクトから、利用者の番のものを待っている順に集める */
  #turns(): Waiting[] {
    return this.#core.store
      .all('project', (x) => !x.hidden)
      .flatMap((p) => this.turnsOf(p))
      .toSorted((a, b) => (a.since < b.since ? -1 : 1));
  }

  /** 承認待ちと進行中の計画のすべてと、最近終わった計画 */
  #plans(project: string): Plan[] {
    const all = this.#parts.plans.all(project);
    const done = new Set(all.filter((p) => p.state === 'done').slice(-MAX_DONE));
    return all.filter((p) => p.state === 'proposed' || isGoing(p) || done.has(p));
  }

  /** ホームに出す依頼。会話だけのものは出さない */
  #requests(turns: readonly Waiting[]): RequestItem[] {
    const all = this.#core.store
      .all('project', (p) => !p.hidden)
      .flatMap((p) => {
        const plans = this.#parts.plans.all(p.id);
        const tasks = this.#core.tasksOf(p.id).filter((t) => t.state !== 'dropped');
        const mine = turns.filter((t) => t.project === p.id);
        // 会話だけの依頼も、メインセッションがその依頼に応答している間は、進行中と出す。
        // 直接追加して中止したセッションや、今の応答と関係のない依頼は、出さない
        const newest = lastJob(p);
        const talking = this.#parts.main.turnJob(p.id);
        return (p.jobs ?? []).flatMap((job): RequestItem[] => {
          const now = requestState(job, { tasks, plans }, mine);
          const state = now === 'talk' && job === newest && job.id === talking ? 'run' : now;
          if (state === 'talk') return [];
          const work = tasks.filter((t) => t.job === job.id);
          const plan = plans.findLast((x) => x.job === job.id && isGoing(x));
          const made = outcomes(job.id, work);
          const tests = made.flatMap((t) => (t.check?.test ? [t.check.test.ok] : []));
          const report = mine.find((t) => t.kind === 'finish' && t.job === job.id);
          const [first] = work;
          const last = work.reduce((at, t) => (t.since > at ? t.since : at), '');
          const over = state === 'done' || state === 'merge';
          return [
            {
              id: job.id,
              project: p.id,
              projectName: p.name,
              title: job.title,
              state,
              ...(plan === undefined ? {} : { steps: stepsOver(plan, tasks) }),
              doing: work.filter((t) => isLive(t.state)).map((t) => t.title),
              ...(report === undefined ? {} : { report: report.id }),
              result: over ? clip(job.result ?? work.at(-1)?.report?.summary ?? '') : '',
              files: made.reduce((n, t) => n + (t.check?.files.length ?? 0), 0),
              merges: work.filter((t) => t.state === 'ready').length,
              ...(tests.length === 0 ? {} : { tested: tests.every(Boolean) }),
              ...(job.direct === true && first !== undefined ? { task: first.id } : {}),
              at: over ? (job.over ?? last) : (plan?.since ?? first?.since ?? ''),
            },
          ];
        });
      })
      .toSorted((a, b) => (a.at < b.at ? 1 : -1));
    const over = all.filter((r) => r.state === 'done' || r.state === 'merge');
    // まだ見ていない報告と、マージ待ちは、古くても出す
    const kept = new Set(
      over.filter((r, i) => i < MAX_OVER || r.report !== undefined || r.merges > 0),
    );
    return all.filter((r) => kept.has(r) || !over.includes(r));
  }

  /** 考えた内容。今の応答の分は、動いているKiroから読む */
  thought(id: string): Omit<Thought, 'id'> {
    const none = { text: '', cut: false };
    const { text, cut } =
      [...this.#parts.actors.running.values()]
        .flatMap((a) => [...(a.session === null ? [] : [a.session]), ...a.agent.steps])
        .map((s) => s.thoughtFrom())
        .find((t) => t?.id === id) ??
      this.#core.store.get('thought', id) ??
      none;
    return { text, cut };
  }

  past(project: string, before: string, from = '', part?: Part): Pick<View, 'msgs' | 'older'> {
    const all = this.#core.store.all('msg', (m) => m.project === project);
    return part === undefined ? past(all, before, MAX_TALK, from) : pastOf(all, part, before);
  }

  /** 別のツールの時に選んだモデルとエージェントは、選んでいないものとして見せる */
  #mine<T extends Pick<Project, 'tool' | 'pick' | 'agent' | 'kept'>>(x: T): T {
    const { kept: _k, pick: _p, agent: _a, ...own } = x;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- なくてもよい項目だけを除いた
    return { ...own, ...picksOf(x, this.#core.toolOf(x)) } as T;
  }

  #fixedTalk(project: string): { fixedTalk?: FixedTalk } {
    const fixedTalk = this.#parts.guides.talkOf(project);
    return fixedTalk === undefined ? {} : { fixedTalk };
  }

  view(project: string, temporary: boolean): View {
    const turns = this.#turns();
    const asks = [...this.#parts.permits.asks.values()].map((a) => a.view);
    const perms = this.#core.store.all('perm', (p) => p.project === project);
    const msgs = Map.groupBy(this.#core.store.all('msg'), (m) => m.project);
    const projects = this.#core.store
      .all('project', (p) => !p.hidden)
      .map(({ inbox, ...p }) => ({
        ...this.#mine(p),
        waiting: inbox.length,
        live: this.#core.tasksOf(p.id).filter((t) => isLive(t.state)).length,
        fresh: freshOf(msgs.get(p.id) ?? [], p.seen),
        disk: this.#disk(p.dir),
        auto: this.#parts.permits.autoOn.has(p.id),
        advice: this.#parts.advisor.of(p.id) ?? null,
        ...this.#fixedTalk(p.id),
        ...this.#parts.asides.of(p.id),
      }));
    return {
      rev: this.#core.rev,
      of: project,
      closing: this.#core.closing,
      temporary,
      practice: this.#core.options.practice,
      sample: this.#core.options.sample,
      windows: WIN,
      examples: this.#core.options.examples,
      settings: this.#core.settings(),
      ruleSet: this.#parts.book.setOf(null),
      models: this.#parts.models.items,
      tools: this.#core.here.map((id) => ({
        id,
        version: this.#core.options.tools[id]?.version ?? '',
      })),
      logDir: this.#parts.actors.trace.dir,
      riskyDir: this.riskyDir(),
      rootKept: this.#parts.settings.kept,
      projects,
      shelf: this.#core.store
        .all('project', (p) => p.hidden)
        .map(({ id, name, dir, deleting }) => ({ id, name, dir, left: deleting?.left ?? null })),
      turns,
      requests: this.#requests(turns),
      asks: asks.filter((a) => a.project === project),
      places: this.#core
        .placesOf(project)
        .map((p) => ({ ...this.#mine(p), disk: this.#disk(p.dir) })),
      tasks: this.#core.tasksOf(project).map((t) => ({
        ...t,
        act: this.#actorView(t.id),
        talk: this.#talk(t.id),
        asking: asks.some((a) => a.actor === t.id),
      })),
      plans: this.#plans(project),
      tree: projects.flatMap((p) =>
        this.#core
          .tasksOf(p.id)
          .filter((t) => t.state !== 'dropped' && t.own !== true)
          .map(
            ({ id, project: of, title, state, checking, since, job, led, next, place, look }) => ({
              id,
              project: of,
              title,
              state,
              checking,
              since,
              ...(job === undefined ? {} : { job }),
              ...(led === undefined ? {} : { led }),
              ...(next === undefined ? {} : { next }),
              place: this.#core.findPlace(place)?.name ?? look?.name ?? '',
              placeId: place,
            }),
          ),
      ),
      treePlaces: projects.flatMap((p) =>
        this.#core
          .placesOf(p.id)
          .map(({ id, project: of, name, dir }) => ({ id, project: of, name, dir })),
      ),
      main: this.#actorView(mainId(project)),
      ...recent(msgs.get(project) ?? []),
      perms: perms.slice(-MAX_PERMS),
      permsLeft: Math.max(0, perms.length - MAX_PERMS),
      areas: this.#core.store.all('area', (a) => a.project === project && a.mode !== 'read'),
      terms: this.#parts.terms.views,
      shells: this.#parts.terms.shells,
      running: this.#parts.actors.running.size,
      kept: this.#core.store.all('area').reduce((n, a) => n + a.bytes, 0),
    };
  }
}
