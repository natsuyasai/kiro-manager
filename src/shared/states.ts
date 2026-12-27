// 作業の状態についての決まり。画面と管理役で同じものを使う。
import type { AreaMode, Check, Report, Task, TaskKind, TaskState } from './types.ts';

export const STATE_LABEL: Record<TaskState, string> = {
  proposed: '開始の確認待ち',
  preparing: '準備中',
  running: '作業中',
  question: '質問中',
  blocked: '進めない',
  agree: '取り決めの承認待ち',
  check: '確認待ち',
  ready: '統合待ち',
  unread: '報告を読めない',
  stopped: '停止',
  done: '完了',
  dropped: '取り下げ',
};

export const KIND_LABEL: Record<TaskKind, string> = {
  agree: '先に決める',
  work: '変更する',
  research: '調べるだけ',
};

const LIVE: ReadonlySet<TaskState> = new Set(['preparing', 'running']);
const CLOSED: ReadonlySet<TaskState> = new Set(['proposed', 'done', 'dropped']);
const WAITS_FOR_USER: ReadonlySet<TaskState> = new Set([
  'proposed',
  'question',
  'blocked',
  'agree',
  'check',
  'ready',
  'unread',
  'stopped',
]);

/** Kiroが動いている */
export const isLive = (state: TaskState): boolean => LIVE.has(state);
/** 始まっていて、まだ終わっていない */
export const isOpen = (state: TaskState): boolean => !CLOSED.has(state);
/** 利用者の返事か判断を待っている */
export const needsUser = (task: Pick<Task, 'state' | 'checking'>): boolean =>
  WAITS_FOR_USER.has(task.state) && !task.checking;

/** 報告を受けた後の状態。「完了」と書かれても、変更する作業は管理役が調べるまで確認中にする */
export function stateAfterReport(kind: TaskKind, report: Pick<Report, 'status'>): TaskState {
  switch (report.status) {
    case 'question':
      return 'question';
    case 'blocked':
      return 'blocked';
    case 'done':
      return kind === 'research' ? 'done' : 'check';
  }
}

/** 調べ終わった後の状態。テストに合格し、気になる点が1つもない時だけ統合待ちにする */
export function stateAfterCheck(
  kind: TaskKind,
  mode: AreaMode,
  check: Pick<Check, 'test' | 'notes'>,
): TaskState {
  if (kind === 'agree') return 'agree';
  // Gitのないフォルダは、もう変更が入っている。統合はなく、利用者が見て終える
  if (mode !== 'worktree') return 'check';
  return check.test?.ok === true && check.notes.length === 0 ? 'ready' : 'check';
}
