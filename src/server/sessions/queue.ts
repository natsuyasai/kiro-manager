// 順番待ち。同時に動かせる数と、Gitのないワークスペースの決まりが許した時に始める。
import { isLive } from '../../shared/states.ts';
import type { Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad } from '../common/errors.ts';
import type { Parts } from '../parts.ts';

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
    const waiting = this.#core.store
      .all('task', (t) => t.next !== undefined && this.#mayGo(t))
      .toSorted((a, b) => (a.since < b.since ? -1 : 1));
    for (const t of waiting) {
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
