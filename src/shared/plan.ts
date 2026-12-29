// 計画についての決まり。画面とこのアプリで同じものを使う。
import { isLive } from './states.ts';
import type { Plan, LeadStep, Task } from './types.ts';

/** 計画を承認する前に、確認なしで始められる調査の数。依頼1つごと */
export const MAX_SCOUTS = 3;
/** 同時に動かせる作業の数の上限。設定で選ぶ */
export const MAX_AT_ONCE = 8;

/** 続けて進められる回数。手順が多いほど増やすが、際限なくは動かさない */
export const turnsFor = (steps: number): number => 10 + 8 * steps;

const plain = (text: string): string =>
  text
    .normalize('NFKC')
    .trim()
    .replace(/[。.!]+$/u, '')
    .trim()
    .toLowerCase();

const listed = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/));

const YES = listed(
  'はい ok okです おk お願いします はい、お願いします はいお願いします それでお願いします この計画でお願いします 進めて 進めてください それで進めて それで進めてください この計画で進めて この計画で進めてください 承認 承認します',
);
const GO_ON = listed('再開 再開して 再開してください 続けて 続けてください 続きから再開');

/**
 * 計画への承諾だけを書いた返事か。
 * 1語でも足してあれば承諾にしない。「はい、でも」や「いいです」のような、別の意味になる文は、メインセッションが読む
 */
export const isYes = (text: string): boolean => YES.has(plain(text));
/** 一時停止した計画を続けるだけの返事か */
export const isGoOn = (text: string): boolean => GO_ON.has(plain(text));

export type StepMark = 'wait' | 'run' | 'main' | 'you' | 'rest' | 'merge' | 'done' | 'off';

/** 計画の1つの手順が、今どうなっているか */
export function stepMark(
  step: Pick<LeadStep, 'task'>,
  tasks: readonly (Pick<Task, 'id' | 'state' | 'checking'> & {
    led?: boolean | undefined;
    next?: string | undefined;
    paused?: boolean | undefined;
    asking?: boolean;
  })[],
): StepMark {
  const t = tasks.find((x) => x.id === step.task);
  if (t === undefined || t.state === 'queued') return 'wait';
  // 計画と一緒に止めた分は、計画を再開すれば進む。1つずつ答えるものではない
  if (t.state === 'stopped' && t.paused === true) return 'rest';
  if (t.asking === true || t.state === 'stopped' || t.state === 'plan') return 'you';
  if (isLive(t.state) || t.checking) return 'run';
  if (t.next !== undefined) return 'wait';
  if (t.state === 'done') return 'done';
  if (t.state === 'dropped') return 'off';
  if (t.state === 'ready') return 'merge';
  return t.led === true ? 'main' : 'you';
}

export const STEP_LABEL: Record<StepMark, string> = {
  wait: '開始前',
  run: '実行中',
  main: 'メインセッションが確認中',
  you: '要確認',
  rest: '停止中',
  merge: 'マージ待ち',
  done: '完了',
  off: '中止',
};

/** 計画の手順の数と、そのうち終わった数 */
export function stepsOver(
  plan: Pick<Plan, 'steps'>,
  tasks: Parameters<typeof stepMark>[1],
): { all: number; over: number } {
  const marks = plan.steps.map((s) => stepMark(s, tasks));
  const over = marks.filter((m) => m === 'done' || m === 'merge' || m === 'off').length;
  return { all: marks.length, over };
}

/** 計画の題名の下に出す1行。「3件中1件が終わりました」 */
export const countText = ({ all, over }: { all: number; over: number }): string =>
  `${all}件中${over}件が終わりました`;

/** 進めている間の計画か。一時停止も含める */
/** 停止の操作で止まった計画。理由を読まなくても、まとめて再開してよい */
export const isHalted = (p: Pick<Plan, 'state' | 'pause'>): boolean =>
  p.state === 'paused' && p.pause?.by === 'stop';
export const isGoing = (p: Pick<Plan, 'state'>): boolean =>
  p.state === 'active' || p.state === 'paused';
