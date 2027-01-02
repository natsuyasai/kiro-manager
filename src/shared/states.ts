// 作業の状態についての決まり。画面とこのアプリで同じものを使う。
import type {
  AreaMode,
  Check,
  FlowRun,
  FlowState,
  FlowStep,
  Job,
  MainState,
  Project,
  Report,
  Task,
  TaskKind,
  TaskState,
} from './types.ts';

export const STATE_LABEL: Record<TaskState, string> = {
  proposed: '開始の許可待ち',
  queued: '順番待ち',
  preparing: '準備中',
  running: '実行中',
  plan: '計画の承認待ち',
  question: '回答待ち',
  blocked: '続行できない',
  agree: '共通仕様の承認待ち',
  check: '結果の確認待ち',
  ready: 'マージ待ち',
  unread: '報告を読み取れない',
  stopped: '停止中',
  done: '完了',
  dropped: '中止',
};

export const KIND_LABEL: Record<TaskKind, string> = {
  agree: '共通仕様を決める',
  work: 'ファイルを変更する',
  research: '調査だけ（ファイルを変更しない）',
};
/** 札など、狭い所での短い呼び方 */
export const KIND_SHORT: Record<TaskKind, string> = {
  agree: KIND_LABEL.agree,
  work: 'ファイルを変更',
  research: '調査だけ',
};

const LIVE: ReadonlySet<TaskState> = new Set(['preparing', 'running']);
const CLOSED: ReadonlySet<TaskState> = new Set(['proposed', 'queued', 'done', 'dropped']);
const WAITS_FOR_USER: ReadonlySet<TaskState> = new Set([
  'proposed',
  'plan',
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

/**
 * 変更を、今は元に戻せない理由。戻せる時はnull。
 * 画面はこの理由でボタンを押せなくし、アプリは同じ理由で求めを受けない
 */
export function whyNoUndo(
  t: Pick<Task, 'state' | 'checking' | 'own'>,
  main: MainState,
): string | null {
  if (isLive(t.state) || t.checking)
    return 'この作業は実行中です。停止してから、元に戻してください。';
  // メインセッションの成果物は、応答の途中でも書き換わる
  if (t.own === true && main === 'running')
    return 'メインセッションが応答しています。終わってから、元に戻してください。';
  return null;
}
/** 始まっていて、まだ終わっていない */
export const isOpen = (state: TaskState): boolean => !CLOSED.has(state);
/** メインセッションに任せていても、利用者だけが決められる状態 */
const ONLY_USER: ReadonlySet<TaskState> = new Set(['proposed', 'plan', 'stopped']);
/** 利用者の返事か判断を待っている。メインセッションに任せた作業と、順番を待つ作業は、含めない */
export const needsUser = (
  task: Pick<Task, 'state' | 'checking'> & Pick<Partial<Task>, 'led' | 'next'>,
): boolean =>
  WAITS_FOR_USER.has(task.state) &&
  !task.checking &&
  task.next === undefined &&
  (task.led !== true || ONLY_USER.has(task.state));

/** メインセッションが、報告や結果を見て、次を決めるところ */
export const withMain = (
  task: Pick<Task, 'state' | 'checking'> & Pick<Partial<Task>, 'led' | 'next'>,
): boolean =>
  task.led === true &&
  WAITS_FOR_USER.has(task.state) &&
  task.state !== 'ready' &&
  !needsUser(task) &&
  !task.checking &&
  task.next === undefined;

/** 画面に出す、作業の今の状態 */
export function stateText(
  task: Pick<Task, 'state' | 'checking'> & Pick<Partial<Task>, 'led' | 'next'>,
): string {
  if (task.checking) return '検査中';
  if (task.next !== undefined) return STATE_LABEL.queued;
  return withMain(task) ? 'メインセッションが確認中' : STATE_LABEL[task.state];
}

/** 報告を受けた後の状態。「完了」と書かれても、変更する作業はこのアプリが調べるまで確認中にする */
export function stateAfterReport(kind: TaskKind, report: Pick<Report, 'status'>): TaskState {
  switch (report.status) {
    case 'plan':
      return 'plan';
    case 'question':
      return 'question';
    case 'blocked':
      return 'blocked';
    case 'done':
      return kind === 'research' ? 'done' : 'check';
  }
}

/** 調べ終わった後の状態。テストに合格し、気になる点が1つもない時だけマージ待ちにする */
export function stateAfterCheck(
  kind: TaskKind,
  mode: AreaMode,
  check: Pick<Check, 'test' | 'notes'>,
): TaskState {
  if (kind === 'agree') return 'agree';
  // Gitのないフォルダは、もう変更が入っている。マージはなく、利用者が見て終える
  if (mode !== 'worktree') return 'check';
  return check.test?.ok === true && check.notes.length === 0 ? 'ready' : 'check';
}

/** 詳細パネルの幅。狭すぎず、会話を隠さない範囲 */
export const PANE = { min: 320, max: 900, first: 420, step: 40 } as const;
export const paneWidth = (width: number): number =>
  Math.min(PANE.max, Math.max(PANE.min, Math.round(width)));

/** メインセッションに送った、いちばん新しい依頼 */
export const lastJob = (p: Pick<Project, 'jobs'>): Job | undefined =>
  p.jobs?.findLast((j) => j.direct !== true);

export const FLOW_LABEL: Record<FlowStep['state'], string> = {
  pending: '開始前',
  running: '実行中',
  paused: '回答待ち',
  completed: '完了',
  failed: '失敗',
  aborted: '停止',
  skipped: '省略',
};

const FLOW_ENDS: ReadonlySet<FlowStep['state']> = new Set<FlowState>([
  'completed',
  'failed',
  'aborted',
]);
/** 「できるまで繰り返す」で選べる、繰り返しの上限。Kiroの初めの値は5 */
export const ROUNDS = [3, 5, 10] as const;
export const FIRST_ROUNDS = 5;

export const flowEnded = (state: FlowState): boolean => FLOW_ENDS.has(state);
/** 始まっていて、終わりの合図がまだない。回答を待って止まっている間も含む */
export const flowActive = (run: Pick<FlowRun, 'state'> | null | undefined): boolean =>
  run !== null && run !== undefined && !flowEnded(run.state);
/** 計画の段を並べるために、Kiroが初めに1つだけ動かす段の呼び方 */
export const LEAD_TITLE = '段取り';
/** 計画の段を並べる初めの段を除いた、数える段 */
export const flowSteps = (run: Pick<FlowRun, 'steps'>): FlowStep[] =>
  run.steps.filter((s) => s.lead !== true);
export const flowDone = (run: Pick<FlowRun, 'steps'>): number =>
  flowSteps(run).filter((s) => s.state === 'completed' || s.state === 'skipped').length;

/** 質問で止まったワークフローへの、いつも選べる答え */
export const END_FLOW = 'ワークフローを終わらせて、ここまでの結果を報告';
