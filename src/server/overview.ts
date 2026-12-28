// 画面に渡す全体と、確認が必要なものの一覧。
import fs from 'node:fs';
import path from 'node:path';
import { isGoing } from '../shared/plan.ts';
import { tailOf } from '../shared/replies.ts';
import { STATE_LABEL, isLive, needsUser } from '../shared/states.ts';
import type { ActorView, Disk, Message, Plan, Turn as Waiting, View } from '../shared/types.ts';
import { commandOf } from './approvals/policy.ts';
import type { Core } from './common/core.ts';
import { asText } from './common/json.ts';
import { nowUsing } from './kiro/offer.ts';
import { mainId } from './common/values.ts';
import type { Parts } from './parts.ts';

const MAX_TALK = 300;
const DISK_MS = 5000;

const inTalk = (m: Message): boolean => m.who === 'main' || m.to === 'main';

/** 画面に渡す分。会話と、作業ごとのやり取りを別々に数えるので、作業が多く話しても会話は減らない */
export function recent(all: readonly Message[], max = MAX_TALK): Pick<View, 'msgs' | 'older'> {
  const talk = all.filter(inTalk);
  const work = all.filter((m) => !inTalk(m));
  const kept = new Set([...talk.slice(-max), ...work.slice(-max)]);
  return { msgs: all.filter((m) => kept.has(m)), older: Math.max(0, talk.length - max) };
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
    const last = Math.max(0, a.flows.last, ...talks.map((x) => x.last));
    const quiet = a.busy && last > 0 && !talks.some((x) => x.asking);
    return {
      live: tailOf(a.live, 6000),
      tools: tools.map(([key, t]) => {
        const command = t['kind'] === 'execute' ? commandOf(t) : null;
        const title = command ?? asText(t['title']);
        return { id: key, title: title.slice(0, 200), status: asText(t['status']) };
      }),
      quiet: quiet ? Math.round((Date.now() - last) / 1000) : 0,
      use: nowUsing(s?.offer ?? null),
      stepUses: a.agent.steps.flatMap((x) => {
        const use = nowUsing(x.offer);
        const title = a.flows.nameOf(x.id);
        return use === null || title === '' ? [] : [{ title, use }];
      }),
    };
  }

  /** フォルダが今あるか。画面に渡すたびに読みに行かないよう、少しの間は前の答えを使う */
  #disk(dir: string): Disk {
    const old = this.#disks.get(dir);
    if (old !== undefined && Date.now() - old.at < DISK_MS) return old.disk;
    const disk = { found: fs.existsSync(dir), kiro: fs.existsSync(path.join(dir, '.kiro')) };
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

  /** すべてのプロジェクトから、利用者の番のものを待っている順に集める */
  #turns(): Waiting[] {
    const out: Waiting[] = [];
    for (const p of this.#core.store.all('project', (x) => !x.hidden)) {
      const add = (
        id: string,
        task: string | null,
        label: string,
        title: string,
        since: string,
      ): void => {
        out.push({ id, project: p.id, projectName: p.name, task, label, title, since });
      };
      const said = this.#core.messages((m) => m.project === p.id && m.who === 'main', 1)[0]?.at;
      const at = p.mainAt ?? said ?? p.at;
      const { plans } = this.#parts;
      const going = plans.going(p.id);
      if (p.main === 'stopped' && going?.pause?.by !== 'stop')
        add(`${p.id}-main`, null, 'メインセッションが停止中', p.mainWhy, at);
      if (p.question !== null)
        add(`${p.id}-question`, null, 'メインセッションからの質問', p.question.text, at);
      if (p.finish !== null) add(`${p.id}-finish`, null, '依頼の完了', p.finish, at);
      const planned = plans.proposed(p.id);
      if (planned !== undefined) add(planned.id, null, '計画の承認', planned.goal, planned.since);
      if (going?.state === 'paused') add(going.id, null, '計画の一時停止', going.goal, going.since);
      const tasks = this.#core.tasksOf(p.id);
      for (const t of tasks) {
        if (needsUser(t) && !plans.covers(t))
          add(t.id, t.id, STATE_LABEL[t.state], `${this.#core.placeName(t)}: ${t.title}`, t.since);
      }
      for (const { view: a } of this.#parts.permits.asks.values()) {
        if (a.project !== p.id) continue;
        const task = tasks.some((t) => t.id === a.actor) ? a.actor : null;
        add(a.id, task, '許可待ち', `${a.label}: ${a.command ?? a.title}`, a.at);
      }
    }
    return out.toSorted((a, b) => (a.since < b.since ? -1 : 1));
  }

  /** 承認待ち、進行中、最後に終わった計画 */
  #plans(project: string): Plan[] {
    const all = this.#parts.plans.all(project);
    const last = all.findLast((p) => p.state === 'done');
    return all.filter((p) => p.state === 'proposed' || isGoing(p) || p === last);
  }

  view(project: string, temporary: boolean): View {
    const asks = [...this.#parts.permits.asks.values()].map((a) => a.view);
    const projects = this.#core.store
      .all('project', (p) => !p.hidden)
      .map(({ inbox, ...p }) => ({
        ...p,
        waiting: inbox.length,
        live: this.#core.tasksOf(p.id).filter((t) => isLive(t.state)).length,
        disk: this.#disk(p.dir),
        auto: this.#parts.permits.autoOn.has(p.id),
      }));
    return {
      rev: this.#core.rev,
      closing: this.#core.closing,
      temporary,
      practice: this.#core.options.practice,
      sample: this.#core.options.sample,
      examples: this.#core.options.examples,
      version: this.#core.options.kiro.version,
      settings: this.#core.settings(),
      models: this.#parts.models.items,
      riskyDir: this.riskyDir(),
      projects,
      shelf: this.#core.store
        .all('project', (p) => p.hidden)
        .map(({ id, name, dir, deleting }) => ({ id, name, dir, left: deleting?.left ?? null })),
      turns: this.#turns(),
      asks: asks.filter((a) => a.project === project),
      places: this.#core.placesOf(project).map((p) => ({ ...p, disk: this.#disk(p.dir) })),
      tasks: this.#core.tasksOf(project).map((t) => ({
        ...t,
        act: this.#actorView(t.id),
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
              place: this.#core.store.get('place', place ?? '')?.name ?? look?.name ?? '',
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
      ...recent(this.#core.store.all('msg', (m) => m.project === project)),
      perms: this.#core.store.all('perm', (p) => p.project === project).slice(-300),
      areas: this.#core.store.all('area', (a) => a.project === project && a.mode !== 'read'),
      running: this.#parts.actors.running.size,
      kept: this.#core.store.all('area').reduce((n, a) => n + a.bytes, 0),
    };
  }
}
