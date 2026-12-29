// 画面へ渡す状態の、送り方。状態を部分に分け、画面が持っている部分と中身が同じなら、送らない。
// 会話、作業の検査の結果、許可の履歴は大きく、変わるのは時々なので、返事が届くたびに送り直さずに済む。
import type { TaskView, View } from './types.ts';

/** 部分の名前と、その中身から作った短い印。中身が同じなら、印も同じ */
export type Sums = Record<string, string>;

export interface Wire {
  sums: Sums;
  /** 画面が持っている分と、印が違った部分だけ */
  parts: Record<string, unknown>;
}

/** 作業のうち、Kiroが話している間だけ次々に変わる分。作業の記録とは別の部分にする */
export const LIVES = 'lives';
type Live = Pick<TaskView, 'id' | 'act' | 'talk' | 'asking'>;
type Still = Omit<TaskView, 'act' | 'talk' | 'asking'>;

const isLively = (t: Live): boolean => t.act !== null || t.talk !== null || t.asking;

/** 状態を、別々に比べる部分に分ける */
export function partsOf(view: View): Record<string, unknown> {
  const { tasks, ...rest } = view;
  return {
    ...rest,
    tasks: tasks.map(({ act: _act, talk: _talk, asking: _asking, ...still }): Still => still),
    [LIVES]: tasks
      .filter(isLively)
      .map(({ id, act, talk, asking }): Live => ({ id, act, talk, asking })),
  };
}

/** 分けた部分を、元の状態に戻す。sameTasksは、作業がどちらも変わっていない時の、前に組み立てた作業 */
export function viewOf(parts: Record<string, unknown>, sameTasks?: readonly TaskView[]): View {
  const { [LIVES]: lives, tasks, ...rest } = parts;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- partsOfが、同じ型から作ったもの
  const by = new Map((lives as Live[]).map((l) => [l.id, l]));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- partsOfが、同じ型から作ったもの
  const stills = tasks as Still[];
  const joined =
    sameTasks ??
    stills.map((t): TaskView => ({ ...t, act: null, talk: null, asking: false, ...by.get(t.id) }));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- partsOfが分けたものを、同じ名前で戻している
  return { ...rest, tasks: joined } as View;
}

/** 持っている部分の印を、求めに付ける1行にする */
export const haveText = (sums: Sums): string =>
  Object.entries(sums)
    .map(([name, sum]) => `${name}=${sum}`)
    .join(';');

export function readHave(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of text.split(';')) {
    const at = pair.indexOf('=');
    if (at > 0) out.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return out;
}

/** 画面の側。届いた部分を、持っている部分と合わせて、全部の状態にする */
export class Receiver {
  #sums: Sums = {};
  #parts: Record<string, unknown> = {};
  #view: View | null = null;

  /** 今持っている部分の印。次の求めに付ける */
  get have(): string {
    return haveText(this.#sums);
  }

  /**
   * 届いた分を合わせる。送られなかった部分を持っていなければnull。
   * 2つの求めの答えが前後して届いた時に起こり、その時は、全部を受け取り直す
   */
  take(wire: Wire): View | null {
    const parts: Record<string, unknown> = {};
    for (const [name, sum] of Object.entries(wire.sums)) {
      if (Object.hasOwn(wire.parts, name)) parts[name] = wire.parts[name];
      else if (this.#sums[name] === sum) parts[name] = this.#parts[name];
      else return null;
    }
    const same = (name: string): boolean => parts[name] === this.#parts[name];
    // 作業が変わっていなければ、前に組み立てたものをそのまま使い、画面は描き直さない
    const kept = this.#view !== null && same('tasks') && same(LIVES) ? this.#view.tasks : undefined;
    const view = viewOf(parts, kept);
    this.#sums = wire.sums;
    this.#parts = parts;
    this.#view = view;
    return view;
  }
}
