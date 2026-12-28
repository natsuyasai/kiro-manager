// 順番待ち。同時に動かせる数と、Gitのないワークスペースの決まりが許した時に始める。
import { isLive } from '../../shared/states.ts';
import type { Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad } from '../common/errors.ts';
import type { Parts } from '../parts.ts';

/** 始める順。今動いている作業の少ない依頼を先にし、同じなら、長く待っているものから */
export function inTurn<T extends Pick<Task, 'project' | 'job' | 'since'>>(
  waiting: readonly T[],
  live: readonly Pick<Task, 'project' | 'job'>[],
): T[] {
  const busy = (t: T): number =>
    live.filter((x) => x.project === t.project && x.job === t.job).length;
  return waiting.toSorted((a, b) => busy(a) - busy(b) || (a.since < b.since ? -1 : 1));
}

export class Queue {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
    this.#core.onSettle.push(() => this.pump());
  }

  /** 空いていればすぐに始め、いっぱいなら順番を待つ */
  add(t: Task, text: string): void {
    const next = [t.next ?? '', text].filter((x) => x !== '').join('\n\n');
    this.#core.setTask(t, { next, ...(t.begun ? {} : { state: 'queued' }) });
    this.pump();
  }

  #mayGo(t: Task): boolean {
    // 検査の途中で始めると、書き換えている間のファイルを検査してしまう
    if (t.checking || isLive(t.state) || t.state === 'done' || t.state === 'dropped') return false;
    if (this.#core.projectOf(t.project).hidden || this.#core.ending.has(t.project)) return false;
    if (t.led === true && t.plan !== undefined)
      return this.#core.store.get('plan', t.plan)?.state === 'active';
    return true;
  }

  pump(): void {
    if (this.#core.closing) return;
    let waiting = this.#core.store.all('task', (t) => t.next !== undefined && this.#mayGo(t));
    while (waiting.length > 0) {
      const live = this.#core.store.all('task', (t) => isLive(t.state));
      const [t] = inTurn(waiting, live);
      if (t === undefined) return;
      waiting = waiting.filter((x) => x !== t);
      const { next = '' } = t;
      try {
        this.#parts.tasks.begin(t, next);
      } catch (e) {
        // まだ空いていない。次に何かが終わった時に、もう一度見る
        if (!(e instanceof Bad)) throw e;
      }
    }
  }
}
