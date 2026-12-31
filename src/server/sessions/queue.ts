// 順番待ち。同時に動かせる数と、Gitのないワークスペースの決まりが許した時に始める。
import { isGoing } from '../../shared/plan.ts';
import { isLive } from '../../shared/states.ts';
import type { Task } from '../../shared/types.ts';
import { NO_FLOW, planApproved } from '../agents/flow-prompts.ts';
import type { Core } from '../common/core.ts';
import { Bad, must } from '../common/errors.ts';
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

const isOver = (t: Pick<Task, 'state'>): boolean => t.state === 'done' || t.state === 'dropped';

const joined = (...texts: (string | undefined)[]): string =>
  texts.filter((x) => x !== undefined && x !== '').join('\n\n');

/** 計画のカードに答えた時に、順番待ちに入れた文 */
const answerOf = (t: Pick<Task, 'flow' | 'report'>): string =>
  t.flow?.approved === true ? planApproved(t.report?.plan ?? []) : NO_FLOW;

export class Queue {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
    this.#core.onSettle.push(() => this.pump());
  }

  /** 空いていればすぐに始め、いっぱいなら順番を待つ */
  add(t: Task, text: string, change: Partial<Task> = {}): void {
    const next = joined(t.left, t.next, text);
    this.#core.setTask(t, {
      ...change,
      next,
      left: undefined,
      ...(t.begun ? {} : { state: 'queued' }),
    });
    this.pump();
  }

  /** 停止した。順番待ちをやめ、まだ渡していない文は、再開した時のために残す */
  rest(t: Task, why: string): void {
    // 承認しただけの計画は、もう一度カードで確かめる。一緒に待っていた利用者の指示は、答え直した時に渡す
    const answer = t.state === 'plan' && t.flow !== undefined ? answerOf(t) : '';
    const at = answer === '' ? -1 : (t.next ?? '').indexOf(answer);
    if (t.flow !== undefined && t.next !== undefined && at >= 0) {
      const own = joined(
        t.left,
        t.next.slice(0, at).trim(),
        t.next.slice(at + answer.length).trim(),
      );
      this.#core.setTask(t, {
        next: undefined,
        why: '',
        left: own === '' ? undefined : own,
        flow: { ...t.flow, approved: false },
      });
      return;
    }
    const left = joined(t.left, t.next);
    this.#core.setTask(t, { state: 'stopped', why, next: undefined, left });
  }

  /** 完了にする前に確かめる。渡していない指示が残ったまま終わらせると、その指示がなくなる */
  mustBeTold(t: Task): void {
    must(
      t.next === undefined,
      `作業「${t.title}」には、まだ渡していない指示が順番を待っています。その分が終わってから、完了にしてください。`,
    );
  }

  /** 止めた後に動き出さないようにする、順番待ちの作業。計画に入っている分は、計画と一緒に止まっている */
  loose(project: string): Task[] {
    return this.#core
      .tasksOf(project)
      .filter((t) => t.next !== undefined && !isLive(t.state) && !isOver(t) && !this.planned(t));
  }

  /** 進行中か一時停止の計画に入っている。完了を報告した計画や中止した計画は、もう作業を待たせない */
  planned(t: Task): boolean {
    const plan = this.#core.store.get('plan', t.plan ?? '');
    return t.led === true && plan !== undefined && isGoing(plan);
  }

  #mayGo(t: Task): boolean {
    // 検査の途中で始めると、書き換えている間のファイルを検査してしまう
    if (t.checking || isLive(t.state) || isOver(t)) return false;
    if (this.#core.projectOf(t.project).hidden || this.#core.isHeld(t.project)) return false;
    if (this.planned(t)) return this.#core.store.get('plan', t.plan ?? '')?.state === 'active';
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
        // まだ空いていない。次に何かが終わった時に、もう一度見る。待っている理由は、画面に出す
        if (!(e instanceof Bad)) throw e;
        if (t.why !== e.message) this.#core.setTask(t, { why: e.message });
      }
    }
  }
}
