// メインセッション。依頼と出来事を渡し、提案を受け取る。
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { notesOf, projectParts } from '../../shared/memory.ts';
import { HOME_NAME } from '../../shared/places.ts';
import { questionsOf, requestsIn } from '../../shared/requests.ts';
import { withoutBlocks } from '../../shared/replies.ts';
import { cutShortText, follow, FULL } from '../../shared/usage.ts';
import { isOpen, lastJob } from '../../shared/states.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { GuidePart, Job, Ops, Project, Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { againText, Fail, isPassing, must, NO_FOLDER, reasonOf } from '../common/errors.ts';
import { asText } from '../common/json.ts';
import { CLOSED, mainId, now, STOPPED } from '../common/values.ts';
import { MAKERS } from '../agents/tools.ts';
import { askedBy } from '../agents/actors.ts';
import type { Actor } from '../agents/actors.ts';
import { stoppedBacks, stoppedBacksNote } from '../agents/backs.ts';
import { managerBrief, readManager } from '../agents/blocks.ts';
import { managerKind, managerRuleOf } from '../agents/fixed.ts';
import { HOLES, render } from '../../shared/fixed.ts';
import type { FixedId } from '../../shared/fixed.ts';
import type { Action } from '../agents/blocks.ts';
import { fromUser, handOver, isFromUser, planNow, whichRequest } from '../agents/lead-prompts.ts';
import {
  mainChange,
  mainFixedChange,
  mainHandover,
  mainMaxChange,
  mainParts,
  OWN_PARTS,
} from '../agents/prompts.ts';
import { rangeNote } from '../agents/range-prompts.ts';
import { subsOnly } from '../agents/spoken.ts';
import type { Parts } from '../parts.ts';
import { soloAskForTool } from './lead.ts';

/** 今の応答1回分。どの依頼のことかは、応答を読むまで決まらないことがある */
export interface Talk {
  /** 依頼の番号を書かなかった操作の行き先 */
  job: Job | undefined;
  /** 続きか新しい依頼か分からない文のための、仮の番号。使わなければ、依頼にならない */
  draft: Job | null;
  /** 利用者の文を含む */
  asked: boolean;
  /** この応答の前から出ていた質問 */
  questions: ReadonlySet<string>;
  /** この応答で、承認を待たずに計画を始めた依頼 */
  skipped: Set<string>;
  /** この応答で名前を付けた、新しい依頼 */
  names: Map<string, Job>;
  /** 渡した文が、どの依頼のことか。分からない文があればvague */
  about: ReadonlySet<string>;
  vague: boolean;
}

/** メインセッションの提案のうち、作業の記録にそのまま入れる分 */
const pick = (
  { kind, title, goal, done, flow }: Action & { type: 'start' },
  job: Job | undefined,
): Pick<Task, 'kind' | 'title' | 'goal' | 'done'> & Pick<Partial<Task>, 'job' | 'flow'> => ({
  kind,
  title,
  goal,
  done,
  ...(flow ? { flow: { approved: false, run: null } } : {}),
  ...(job === undefined ? {} : { job: job.id }),
});

/** そのツールが読む、フォルダの決まりの文書を、見出しつきで並べる。Kiroなら .kiro のsteeringとspecs */
function listDocs(root: string, tool: ToolId, max = 60): string[] {
  const out: string[] = [];
  const add = (at: string): void => {
    const text = fs.readFileSync(path.join(root, at), 'utf8').slice(0, 4000);
    const title = /^#+\s*(.+)$/m.exec(text)?.[1] ?? '';
    out.push(`  - ${at}${title === '' ? '' : `（${title.slice(0, 60)}）`}`);
  };
  const walk = (dir: string): void => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return;
      const at = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(at);
      else if (e.isFile() && e.name.endsWith('.md')) add(at);
    }
  };
  const { files, folders } = TOOLS[tool].docs;
  for (const f of files)
    if (fs.statSync(path.join(root, f), { throwIfNoEntry: false })?.isFile() === true) add(f);
  for (const d of folders) walk(d);
  return out;
}

/** 作業に任せるか、利用者に聞く操作 */
const HANDS_OVER: ReadonlySet<Action['type']> = new Set(['plan', 'start', 'send', 'ask_user']);

/** 操作の間を空ける長さ。間に停止を押すテストだけで使う */
const ACT_MS = Number(process.env['KM_ACT_MS'] ?? 0);

export class MainSession {
  readonly #core: Core;
  readonly #parts: Parts;
  /** 応答が終わったら、続けて文を渡すプロジェクト */
  readonly #awake = new Set<string>();

  /** それぞれの会話に、最後に渡した利用者の指示 */
  readonly #told = new WeakMap<Actor, string>();
  /** 会話に渡してある、役割の説明とアプリの決まり。決まりは、任せ方ごとに覚える */
  readonly #toldFixed = new WeakMap<Actor, { role: string; rules: Map<FixedId, string> }>();
  /** 会話に渡してある、同時に動かせる作業の数 */
  readonly #toldMax = new WeakMap<Actor, number>();

  /** 今の応答 */
  readonly #turns = new Map<string, Talk>();
  /** 次の応答を起こした依頼。上限は、その依頼の分から引く */
  readonly #causes = new Map<string, Set<string>>();

  /** Kiroが途中で終了した後、自動で始め直したプロジェクト。応答できたら消す */
  readonly #retried = new Set<string>();

  /** 利用者が、停止して続きから再開するよう求めたプロジェクト */
  readonly #renewing = new Set<string>();
  /** 同じ文をもう一度渡すプロジェクト。上限から引き直さない */
  readonly #again = new Set<string>();

  /** 1つずつ確認する任せ方で、次の文の送り先に選んだ依頼。Kiroには番号を見せない */
  readonly #chosen = new Map<string, string>();

  /** 送り先を選ばなかった利用者の文。どの依頼のことかは、応答を読むと分かることがある */
  readonly #untied = new Map<string, string[]>();

  /** 利用者が応答を止めたプロジェクト */
  readonly #halted = new Set<string>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /**
   * 会話を始めた後に、利用者が、役割の説明かアプリの決まりを書き換えたか。任せ方が変わっただけなら、渡し直さない。
   * 別の任せ方にしている間に書き換えた決まりは、任せ方を戻した時に渡す
   */
  #rewritten(actor: Actor, now: { role: string; id: FixedId; rules: string }): boolean {
    const told = this.#toldFixed.get(actor);
    if (told === undefined) return false;
    const rules = told.rules.get(now.id);
    return told.role !== now.role || (rules !== undefined && rules !== now.rules);
  }

  #noteFixed(actor: Actor, now: { role: string; id: FixedId; rules: string }): void {
    const rules = this.#toldFixed.get(actor)?.rules ?? new Map<FixedId, string>();
    this.#toldFixed.set(actor, { role: now.role, rules: rules.set(now.id, now.rules) });
  }

  /** 会話の初めに渡す文の部分 */
  parts(p: Project): GuidePart[] {
    const tool = this.#core.toolOf(p);
    const places = this.#core
      .placesOf(p.id)
      .map((place) => ({ place, docs: listDocs(place.dir, tool) }));
    return mainParts(
      p,
      places,
      this.#core.settings().max,
      this.#parts.lead.leads(p),
      this.#parts.guides.fixed,
      tool,
    );
  }

  #intro(p: Project): string {
    return this.#parts.guides.fill('main', this.parts(p));
  }

  #handover(p: Project): string {
    const tasks = this.#core
      .tasksOf(p.id)
      .filter((t) => t.state !== 'dropped' && t.own !== true)
      .slice(-30)
      .map((task) => ({ task, place: this.#core.placeName(task) }));
    const talk = this.#core
      .messages(
        (m) => m.project === p.id && (m.who === 'main' || (m.who === 'user' && m.to === 'main')),
        20,
      )
      .map((m) => {
        const files = this.#parts.attached.note(p.id, m.files ?? []);
        return files === '' ? m : { ...m, text: `${m.text}\n${files}` };
      });
    const { plans, jobs } = this.#parts;
    const name = (id: string | null): string => this.#core.findPlace(id)?.name ?? '';
    const planned = plans.going(p.id).map((plan) => planNow(plan, plans.tasks(plan), name));
    const open = this.#parts.lead.leads(p) ? jobs.outline(p) : '';
    const requests = open === '' ? '' : `今の依頼:\n${open}`;
    const over = jobs.past(p);
    const before = over === '' ? '' : `終わった依頼:\n${over}`;
    const past = [requests, ...planned, before, this.#parts.own.outline(p)].filter((x) => x !== '');
    return mainHandover(this.#intro(p), jobs.agreements(p), tasks, talk, past.join('\n\n'));
  }

  /**
   * 出来事はためておき、メインセッションの手が空いた時にまとめて渡す。
   * Kiroには番号の入ったtextを、画面には利用者が見て分かるshownを残す
   */
  inform(
    project: string,
    text: string,
    shown: string,
    hold = false,
    about: { task?: string; asked?: string; quiet?: boolean; job?: string | undefined } = {},
  ): void {
    const { job = this.#core.store.get('task', about.task ?? '')?.job, ...shownAs } = about;
    const p = this.#core.projectOf(project);
    const known = this.#parts.jobs.find(p, job);
    const tag = known !== undefined && this.#parts.lead.leads(p) ? `［依頼 ${known.id}］` : '';
    this.#core.setProject(p, { inbox: [...p.inbox, `${tag}${text}`] });
    if (shown !== '')
      this.#core.log(project, 'manager', 'main', shown, {
        ...shownAs,
        ...(known === undefined ? {} : { job: known.id }),
      });
    if (about.asked !== undefined) this.#parts.lead.heard(p, known?.id);
    // 止めている依頼の出来事では起こさない。再開した時か、ほかの用で動いた時に、まとめて渡す
    if (hold || this.#parts.plans.rests(project, job)) return;
    if (known !== undefined) this.#cause(project, known.id);
    this.#wake(project);
  }

  #cause(project: string, job: string): void {
    const all = this.#causes.get(project) ?? new Set();
    this.#causes.set(project, all.add(job));
  }

  /** 作業の出来事を伝える。利用者が直接始めた作業では、メインセッションを起こさず、次に動く時にまとめて渡す */
  report(
    t: Task,
    text: string,
    shown: string,
    { hold = false, asked }: { hold?: boolean; asked?: string } = {},
  ): void {
    this.inform(t.project, text, shown, hold || t.direct === true, {
      task: t.id,
      ...(asked === undefined ? {} : { asked }),
      ...(t.led === true && asked === undefined ? { quiet: true } : {}),
    });
  }

  say(o: Ops['say']): void {
    const { project, text, question, reply } = o;
    const p = this.#core.projectOf(project);
    const { jobs, plans, lead, replies } = this.#parts;
    must(text.trim() !== '', '内容を入力してください。', 'text');
    const files = this.#parts.attached.use(project, o.files ?? []);
    const target = reply === undefined ? null : replies.find(p, reply);
    must(
      reply === undefined || target !== null,
      '返信先が見つかりません。カードに答え終わったか、発言が消えています。返信をキャンセルすると、そのまま送信できます。',
      'text',
    );
    // 返信では、返信先だけが、何への答えかを決める。画面に出ていたほかの計画や質問への答えにはしない
    const plan = target === null ? o.plan : target.plan;
    const said = this.#core.log(project, 'user', 'main', text.trim(), {
      ...(target === null ? {} : { reply: target.to }),
      ...(files.length === 0 ? {} : { files }),
    });
    const answer = (why: string): void => {
      this.#core.log(project, 'manager', 'main', why);
    };
    // ファイルを付けた「はい」は、中身を読んでほしいということなので、承認にしない
    if (plan !== undefined && files.length === 0) {
      const did = plans.replied(p, plan, text, target !== null);
      const of = plans.of(plan).job;
      if (did !== null && of !== undefined) this.#core.tie(said, of);
      if (did === 'did') return;
      if (did === 'folder') {
        answer('初めて使うフォルダがあるため、カードのボタンで承認してください。');
        return;
      }
    } else if (target !== null) {
      const missed = plans.unaimed(p, target.job, text);
      if (missed !== null) answer(missed);
    } else if (o.job === undefined && o.fresh !== true && files.length === 0) {
      const unclear = plans.unclear(p, text);
      if (unclear !== null) {
        answer(unclear);
        return;
      }
    }
    // アプリが出した確認の文は、利用者に向けて書いてある。答えに入っていれば、ツールに渡す形に直す
    const whole = soloAskForTool(
      [text.trim(), this.#parts.attached.note(project, files)].filter((x) => x !== '').join('\n\n'),
    );
    const quote =
      target === null ? '' : soloAskForTool(replies.quote(p, target, lead.leads(p)));
    jobs.readOn(p);
    const job = o.job ?? target?.job;
    const route = jobs.route(p, { ...o, ...(job === undefined ? {} : { job }) });
    // 新しい依頼として送った文は、前の依頼の質問への答えではない
    if (target === null) {
      if (o.fresh !== true)
        jobs.answered(p, question, route.how === 'given' ? route.job?.id : undefined);
    } else if (target.question !== undefined) jobs.answered(p, target.question.id);
    if (route.job !== null) this.#core.tie(said, route.job.id);
    if (route.how !== 'given')
      this.#untied.set(project, [...(this.#untied.get(project) ?? []), said]);
    lead.heard(p, route.job?.id);
    const how = lead.leads(p) ? route : { job: null, how: 'loose' as const };
    if (route.job !== null && how.job === null) this.#chosen.set(project, route.job.id);
    this.#core.setProject(p, {
      hidden: false,
      main: p.main === 'stopped' ? 'idle' : p.main,
      inbox: [...p.inbox, fromUser(whole, how.how, how.job, quote)],
    });
    this.#wake(project);
  }

  /** 応答を始める前に、どの依頼のことかを、分かる範囲で決める */
  #talk(p: Project, batch: readonly string[]): Talk {
    const { jobs, lead } = this.#parts;
    const said = batch.filter(isFromUser);
    const named = said.map((t) => jobs.find(p, /^利用者から（(?:新しい)?依頼 (k\d+)/.exec(t)?.[1]));
    const causes = [...(this.#causes.get(p.id) ?? [])];
    const only = causes.length === 1 && said.length === 0 ? jobs.find(p, causes[0]) : undefined;
    const chosen = jobs.find(p, this.#chosen.get(p.id));
    if (said.length > 0) this.#chosen.delete(p.id);
    const loose = named.includes(undefined) && lead.leads(p);
    const text = said.findLast((_, i) => named[i] === undefined) ?? '';
    return {
      job:
        named.findLast((j) => j !== undefined) ??
        chosen ??
        only ??
        jobs.open(p).at(-1) ??
        lastJob(p),
      draft: loose ? jobs.draft(text.replace(/^.*\n/, '')) : null,
      asked: said.length > 0,
      questions: new Set(questionsOf(p).map((q) => q.id ?? '')),
      skipped: new Set(),
      names: new Map(),
      about: new Set([...named, chosen].flatMap((j) => j?.id ?? []).concat(causes)),
      vague: named.includes(undefined) && chosen === undefined,
    };
  }

  /** 届いた文をすぐに渡す。応答中なら、終わった後に続けて渡す */
  #wake(id: string): void {
    this.#awake.add(id);
    void this.#pump(id);
  }

  async #pump(id: string): Promise<void> {
    const p = this.#core.projectOf(id);
    if (this.#core.closing || this.#core.isHeld(id)) return;
    if (p.hidden || p.main !== 'idle' || p.inbox.length === 0) return;
    const { lead, jobs, own } = this.#parts;
    const again = this.#again.delete(id);
    if (!again && !lead.mayThink(p, p.inbox.some(isFromUser), this.#causes.get(id) ?? new Set()))
      return;
    this.#awake.delete(id);
    const batch = [...p.inbox];
    // 応答の間に新しい依頼が届いても、この応答の操作は、今の依頼のものにする
    const chosen = this.#chosen.get(id);
    const causes = this.#causes.get(id);
    const talk = this.#talk(p, batch);
    const untied = this.#untied.get(id) ?? [];
    this.#untied.delete(id);
    this.#causes.delete(id);
    this.#turns.set(id, talk);
    this.#halted.delete(id);
    // 前の応答が終わる間際に押された「待つのをやめる」が残っていると、次の停止が、始め直しになる
    this.#renewing.delete(id);
    this.#core.setProject(p, { main: 'running', mainWhy: '', mainWith: false });
    const which = talk.draft === null ? '' : whichRequest(jobs.outline(p));
    try {
      const { actor, text } = await this.#mainActor(p, `${handOver(batch).join('\n\n')}${which}`);
      // Kiroを起動する間に止められた
      if (this.#halted.has(id)) throw new Fail(STOPPED);
      const tasks = this.#core.tasksOf(id);
      const known = {
        places: [...this.#core.placesOf(id).map((x) => x.name), HOME_NAME],
        open: tasks.filter((t) => isOpen(t.state)).map((t) => t.id),
        closed: tasks
          .filter(
            (t) =>
              t.own !== true && (t.state === 'done' || (t.led === true && t.state === 'ready')),
          )
          .map((t) => t.id),
        lead: lead.leads(p),
        requests: requestsIn(p).map((j) => j.id),
        notes: notesOf(p).map((n) => n.id),
      };
      const { fixed } = this.#parts.guides;
      const rule = {
        full: (key: string) => managerRuleOf(fixed, key, known.lead),
        brief: (key: string) => managerBrief(key, known.lead),
        kind: managerKind(fixed, known.lead),
      };
      const { read, raw, marks, thought } = await this.#parts.actors.converse(
        actor,
        text,
        rule,
        (t, key) => readManager(t, key, known),
      );
      const subs = subsOnly(marks);
      const more = { thought, ...(subs.length === 0 ? {} : { marks: subs }) };
      this.#retried.delete(id);
      this.#renewing.delete(id);
      this.#core.setProject(p, { inbox: p.inbox.slice(batch.length) });
      if (read.ok) lead.declare(p, read.actions, talk);
      if (talk.draft !== null) own.belongs(p, talk.draft.id, talk.job?.id ?? '');
      own.settle(p);
      const of = this.#oneJob(p, read.ok ? read.actions : [], talk);
      const [lone, ...others] = untied;
      if (lone !== undefined && others.length === 0) this.#core.tie(lone, of.job);
      if (read.ok) {
        const { body, actions } = read;
        const { store } = this.#core;
        const before = store.all('msg').at(-1)?.id ?? '';
        // することだけを書いた返答は、その記録が会話に残る
        if (body !== '' || actions.length === 0) {
          const quiet = body === '' && known.lead;
          const said = this.#core.log(id, 'main', 'user', body === '' ? '（本文なし）' : body, {
            quiet,
            ...more,
            ...of,
          });
          if (actor.session !== null) this.#parts.asides.mark(id, said, actor.session);
        }
        let undone = 0;
        for (const [i, a] of actions.entries()) {
          if (i > 0 && ACT_MS > 0) await sleep(ACT_MS);
          // 行っている間に止められたら、残りは始めない。止めた計画の作業への返事だけは、再開した時に渡すために残す
          if (this.#halted.has(id) && !lead.keeps(p, a)) undone++;
          else await lead.act(p, a, talk);
        }
        // 後で続けられるように、行わなかったことを伝える
        if (undone > 0) this.#leftUndone(p, undone);
        this.#sendBack(p, actions, talk);
        // することだけを書いた返答では、考えた内容を、その記録に付ける
        const [did] = store.all(
          'msg',
          (m) => m.project === id && m.who === 'manager' && m.id > before,
        );
        if (thought !== undefined && body === '' && actions.length > 0 && did !== undefined)
          this.#core.think(did.id, thought);
        if (subs.length > 0 && body === '' && actions.length > 0 && did !== undefined)
          this.#core.delegated(did.id, subs);
      } else {
        const bad =
          'メインセッションの返信を正しく読み取れませんでした。受け取った全文を表示しています。続ける時は、もう一度依頼を送信してください。';
        this.#core.log(id, 'main', 'user', raw, { bad, ...more, ...of });
      }
      // 操作の途中で止められた。その前に届いた利用者の文は、応答の途中で止めた時と同じに、再開するまで残す
      const unread = this.#halted.delete(id) && lead.calmed(id) && p.inbox.some(isFromUser);
      this.#core.setProject(p, unread ? { main: 'stopped', mainWhy: STOPPED } : { main: 'idle' });
      // 後で伝えればよいものだけが残っている時は、起こさない。起こすと、同じ失敗を繰り返して止まらなくなる
      if (this.#awake.has(id)) void this.#pump(id);
    } catch (e) {
      await this.#parts.actors.stopActor(mainId(id));
      if (talk.draft !== null) own.belongs(p, talk.draft.id, talk.job?.id ?? '');
      own.settle(p);
      this.#untied.set(id, [...untied, ...(this.#untied.get(id) ?? [])]);
      const renew = this.#renewing.delete(id);
      const halted = this.#halted.delete(id);
      const retry = !halted && isPassing(e) && lead.leads(p) && !this.#retried.has(id);
      if (renew || retry) {
        // 渡した文は残っている。記録から始め直して、同じ依頼のこととして、もう一度渡す
        if (!renew) this.#retried.add(id);
        this.#again.add(id);
        for (const job of causes ?? []) this.#cause(id, job);
        if (chosen !== undefined && !this.#chosen.has(id)) this.#chosen.set(id, chosen);
        this.#core.setProject(p, { main: 'idle' });
        const why = renew ? '停止して、続きから再開しました。' : againText(e);
        this.#core.log(id, 'manager', 'main', `メインセッションは、${why}`);
        this.#wake(id);
        return;
      }
      this.#retried.delete(id);
      this.#core.setProject(p, {
        main: 'stopped',
        mainWhy: this.#whyStopped(halted, e),
      });
    }
  }

  /**
   * ワークスペースと同じ名前の別のフォルダへの変更を断ったのに、作業に任せ直さずに応答が終わったら、もう一度伝える。
   * 断った理由は応答の途中でも渡しているが、読む前に応答が終わることがある。利用者の文1回につき、1度だけ
   */
  #sendBack(p: Project, actions: readonly Action[], talk: Talk): void {
    const text = this.#parts.own.strayed(p, mainId(p.id));
    if (text === '' || !talk.asked || actions.some((a) => HANDS_OVER.has(a.type))) return;
    this.inform(p.id, text, '', false, { job: talk.job?.id });
  }

  /** 今の応答が、どの依頼のものか。応答していなければ、ない */
  turnJob(project: string): string | undefined {
    if (this.#core.projectOf(project).main !== 'running') return undefined;
    return this.#turns.get(project)?.job?.id;
  }

  /** 応答か、その操作の途中で、利用者が止めた */
  halted(project: string): boolean {
    return this.#halted.has(project);
  }

  #leftUndone(p: Project, n: number): void {
    this.inform(
      p.id,
      `利用者が停止したため、前の応答に書かれた操作のうち、${n}件は行っていません。要るものは、利用者の指示の後で、もう一度書いてください。`,
      `停止したため、メインセッションの残りの操作${n}件は行いませんでした。`,
      true,
    );
  }

  /** 応答が1つの依頼のことだけなら、その依頼。返信した時の送り先になるので、迷う時は決めない */
  #oneJob(p: Project, actions: readonly Action[], talk: Talk): { job?: string } {
    const touched = this.#parts.lead.touched(p, actions, talk);
    if (talk.vague && touched.length === 0) return {};
    const [job, ...others] = new Set([...talk.about, ...touched]);
    return job === undefined || others.length > 0 ? {} : { job };
  }

  #whyStopped(halted: boolean, e: unknown): string {
    if (this.#core.closing) return CLOSED;
    return halted ? STOPPED : reasonOf(e);
  }

  /** メインセッションの会話。なければ始めて、これまでの経過を文に足す */
  async #mainActor(p: Project, text: string): Promise<{ actor: Actor; text: string }> {
    // 前から動いているKiroでも、フォルダがなくなっていれば続けない
    if (!fs.existsSync(p.dir)) throw new Fail(NO_FOLDER, p.dir);
    const id = mainId(p.id);
    await this.#parts.actors.packed(id);
    const old = this.#parts.actors.running.get(id);
    const range = this.#parts.permits.range(p.id);
    const limits = range === null ? '' : rangeNote(range);
    const own = [
      this.#parts.guides.fill('main', [...projectParts(p, true), ...OWN_PARTS]),
      ...(limits === '' ? [] : [limits]),
    ]
      .filter((x) => x !== '')
      .join('\n\n');
    // メインセッションが自分で残した記憶は、もう知っている。利用者が変えた時だけ渡し直す
    const mark = `${this.#parts.guides.fill('main', OWN_PARTS)}\n${this.#parts.memory.edits(p.id)}\n${limits}`;
    // 役割の説明と、アプリの決まり。初めと終わりの、アプリが入れる部分
    const { fixed } = this.#parts.guides;
    const rulesId: FixedId = this.#parts.lead.leads(p) ? 'main-rules-lead' : 'main-rules-each';
    const fixedNow = { role: fixed('main-role'), id: rulesId, rules: fixed(rulesId) };
    const long = (old?.session?.filled ?? 0) >= FULL;
    if (long)
      this.#core.log(
        p.id,
        'manager',
        'main',
        '会話が長くなったため、記録から新しい会話を始めました。',
        { quiet: true },
      );
    const { models } = this.#parts;
    const tool = models.toolToStart(p.id, null, p.chat);
    const chosen = models.chosen(tool, () => this.#core.projectOf(p.id));
    const { actors } = this.#parts;
    const same = old !== undefined && old.tool === tool;
    const reset = same ? actors.reset(old) : '';
    const recast = (same && actors.outgrown(old, chosen.agentName())) || reset !== '';
    if (recast && !long)
      this.#core.log(
        p.id,
        'manager',
        'main',
        `${reset === '' ? 'エージェント' : `${reset}の設定`}を変えたため、記録を引き継いだ新しいセッションで進めます。`,
        { quiet: true },
      );
    const { max } = this.#core.settings();
    if (old !== undefined && !old.agent.leaving && !long && old.tool === tool && !recast) {
      const rewritten = this.#rewritten(old, fixedNow);
      // 決まりを渡し直す時は、その中に新しい数が入る
      const more = !rewritten && (this.#toldMax.get(old) ?? max) !== max ? mainMaxChange(max) : '';
      this.#toldMax.set(old, max);
      this.#noteFixed(old, fixedNow);
      const changes = [
        ...(this.#told.get(old) === mark ? [] : [mainChange(own)]),
        ...(rewritten
          ? [
              mainFixedChange(
                [fixedNow.role, render(fixedNow.rules, { [HOLES.max]: String(max) })]
                  .filter((x) => x !== '')
                  .join('\n\n'),
              ),
            ]
          : []),
      ];
      if (changes.length === 0)
        return { actor: old, text: more === '' ? text : `${more}\n\n${text}` };
      this.#told.set(old, mark);
      const shown = '変更した指示を、メインセッションに渡しました。';
      this.#core.log(p.id, 'manager', 'main', shown);
      const all = [...changes, more, text].filter((x) => x !== '');
      return { actor: old, text: all.join('\n\n') };
    }
    const behind = actors.behind(old);
    await this.#parts.actors.stopActor(id);
    if (behind.length > 0) this.#core.log(p.id, 'manager', 'main', stoppedBacks(behind));
    this.#parts.own.forget(id);
    const who = { actor: id, project: p.id, label: 'メインセッション' };
    const { watch } = this.#parts.areas;
    const actor = await this.#parts.actors.startActor(id, p.dir, {
      env: this.#parts.permits.gitEnv(p.id),
      tool,
      ...chosen,
      onUse: (used) => this.#core.setProject(p, { used }),
      onChat: (chat) => this.#core.setProject(p, { chat: follow(p.chat, chat) }),
      onCutShort: (why) =>
        void this.#core.log(p.id, 'manager', 'main', `メインセッションの${cutShortText(why)}`),
      onAsk: async (call, _session, sub) => {
        const { own } = this.#parts;
        const talk = this.#turns.get(p.id);
        const { keep, safe } = own.keepFor(p, talk?.draft ?? talk?.job, call);
        const fences = own.fences(p);
        const busy = own.busy(p);
        // ワークスペースと重なる所では、作業の変更まで元に戻しかねない
        const scope = {
          root: p.dir,
          edits: safe ? 'free' : 'ask',
          fences,
          namesakes: own.namesakes(p),
          busy,
          noBackup: !safe || busy || fences.length > 0,
          reads: this.readable(p),
          calm: MAKERS[tool].asksReads,
        } as const;
        const yes = await this.#parts.permits.decide(
          { ...who, label: askedBy(who.label, sub) },
          scope,
          p.dir,
          call,
          keep,
          (why) => {
            void actor.session?.steer(why, () => undefined);
          },
        );
        // 同じフォルダで進む作業の変更にも、メインセッションのコマンドの分が混ざる
        if (yes)
          watch.started(
            id,
            call,
            () => actor.session?.tool(asText(call['toolCallId']))?.['status'],
          );
        return yes;
      },
      // 裏のコマンドが終わった時など。頼まれたことの返事ではないので、することは読まない
      onWake: (text) => {
        const said = withoutBlocks(text);
        if (p.main !== 'idle' || said === '') return;
        this.#core.log(p.id, 'main', 'user', said);
      },
      onPassed: (call) => this.#parts.permits.passed(who, p.dir, p.dir, call, TOOLS[tool].name),
      onSwapped: (call) => this.#parts.permits.swapped(who, call, TOOLS[tool].name),
      onDone: (tool) => {
        this.#parts.own.wrote(p, tool);
        this.#parts.own.landed(id, p, tool);
        watch.ended(id, tool);
      },
    });
    // 起動した時に、ツールがエージェントの設定を書き換えた。作業と同じに、気づけるようにする
    if (actor.note !== '') this.#core.log(p.id, 'manager', 'main', actor.note);
    watch.join(
      id,
      { dir: p.dir, cwd: p.dir },
      () => this.#parts.actors.running.get(id) === actor,
      () => actor.session?.backs.going === true,
    );
    const head = p.started
      ? `${this.#handover(p)}\n\n続けて、次の連絡に対応してください。`
      : this.#intro(p);
    this.#told.set(actor, mark);
    this.#noteFixed(actor, fixedNow);
    this.#toldMax.set(actor, max);
    models.keepTool(p.id, null, tool);
    this.#core.setProject(p, { started: true });
    const all = [head, limits, stoppedBacksNote(behind), text];
    return { actor, text: all.filter((x) => x !== '').join('\n\n') };
  }

  /** メインセッションが、聞かずに読んでよいフォルダ。利用者が使用を許可した所と、その作業用コピー */
  readable(p: Project): string[] {
    const areas = this.#core.store.all('area', (a) => a.project === p.id && !a.gone);
    return [
      ...[...this.#core.placesOf(p.id), ...areas].map((x) => x.dir),
      this.#parts.attached.dirOf(p.id),
    ];
  }

  /** メインセッションの頼みを、利用者が確かめる案にする。使えない場所なら、案にせず理由を返す */
  async propose(p: Project, a: Action & { type: 'start' }, job: Job | undefined): Promise<boolean> {
    const at = await this.#parts.places.whereIs(p, a.place);
    if (typeof at === 'string') {
      const text = `「${a.title}」は開始できません。フォルダ ${a.place}: ${at}`;
      this.#parts.lead.refuse(p, text, `作業${text}`);
      return false;
    }
    const files = this.#parts.handed.check(p, a.files);
    if (typeof files === 'string') {
      this.#parts.lead.refuse(p, `「${a.title}」は開始できません。${files}`, files);
      return false;
    }
    const t = this.#parts.starts.newTask(p, { ...pick(a, job), ...at, after: a.after });
    this.#parts.handed.give(t, files);
    return true;
  }

  resumeMain({ project, model }: Ops['resumeMain']): void {
    const p = this.#core.projectOf(project);
    must(p.main === 'stopped', 'メインセッションは停止していません。');
    this.#use(project, model);
    const ask = '会話を引き継ぎました。今の状況を短くまとめ、次に要ることがあれば頼んでください。';
    this.#core.log(project, 'manager', 'main', 'メインセッションを再開しました。', {
      asked: p.mainAt ?? now(),
    });
    this.#parts.lead.heard(p, undefined);
    this.#core.setProject(p, {
      main: 'idle',
      mainWhy: '',
      inbox: p.inbox.length > 0 ? p.inbox : [ask],
    });
    this.#wake(project);
  }

  /** 再開する時に選んだモデル。エフォートは、そのモデルの既定にする */
  #use(project: string, model: string | undefined): void {
    if (model !== undefined)
      this.#parts.models.setPick({ project, place: null, model, effort: '' });
  }

  /** Kiroが黙った時に、待つのをやめて、同じ文を新しい会話に渡す */
  async renewMain({ project, model }: Ops['renewMain']): Promise<void> {
    const p = this.#core.projectOf(project);
    must(p.main === 'running', 'メインセッションは、もう応答を終えています。');
    this.#use(project, model);
    this.#renewing.add(project);
    await this.#parts.actors.stopActor(mainId(project));
  }

  /** 止め終わる前に、計画が再開された。止まるのを待って、同じ文をもう一度渡す */
  goOn(project: string): void {
    if (this.#halted.delete(project)) this.#renewing.add(project);
  }

  async stopMain({ project }: Ops['stopMain']): Promise<void> {
    if (this.#core.projectOf(project).main === 'running') this.#halted.add(project);
    await this.#parts.actors.stopActor(mainId(project));
  }
}
