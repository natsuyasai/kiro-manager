// ワークフローの状況を、画面でどう見せるか。知らせがない時に、進んでいるように見せない。
import { QUIET, QUIET_TOOL } from './quiet.ts';
import { flowActive, FLOW_LABEL, flowEnded, isLive } from './states.ts';
import type {
  Flow,
  FlowRun,
  FlowSign,
  FlowState,
  FlowStep,
  PlanStep,
  StepTalk,
  TaskView,
} from './types.ts';

/**
 * 段の見せ方。段の状態のほかに、
 * asking: 許可を待っている / mute: 実行中のはずだが、知らせが長く届いていない / unrun: 始まらないまま終わった / cut: 途中で止まった / lost: 終わったかどうかが届かなかった
 */
export type StepLook = FlowStep['state'] | 'asking' | 'mute' | 'unrun' | 'cut' | 'lost';
export const LOOK_LABEL: Record<StepLook, string> = {
  ...FLOW_LABEL,
  asking: '許可待ち',
  mute: '知らせなし',
  unrun: '実行せず',
  cut: '途中で停止',
  lost: '結果の知らせなし',
};

/** 全体が終わった後は、途中のまま残った段を「実行中」と見せない */
export function lookOf(
  state: FlowState,
  step: Pick<FlowStep, 'state'>,
  talk?: Pick<StepTalk, 'asking'>,
  silent = false,
): StepLook {
  if (flowEnded(state)) {
    if (step.state === 'pending') return 'unrun';
    if (step.state === 'running' || step.state === 'paused')
      return state === 'completed' ? 'lost' : 'cut';
    return step.state;
  }
  if (step.state !== 'running') return step.state;
  return talk?.asking === true ? 'asking' : silent ? 'mute' : 'running';
}

type Flowing = Pick<TaskView, 'state' | 'report'> & { flow?: Flow };

/** 計画を承認し、始まりの知らせを待っている */
export const flowWaits = ({ state, flow }: Flowing): boolean =>
  flow?.approved === true && isLive(state);
/** 始まるのを待っているか、動いているか、回答を待って止まっている */
export const flowGoing = (task: Flowing): boolean => flowWaits(task) || flowActive(task.flow?.run);

/** 画面に出すワークフロー。始まる前は、承認した計画から作る。何もなければnull */
export function flowShown(task: Flowing): { run: FlowRun; waits: boolean } | null {
  if (!flowWaits(task)) {
    const run = task.flow?.run ?? null;
    return run === null ? null : { run, waits: false };
  }
  const steps = (task.report?.plan ?? []).map(({ id, title }: PlanStep): FlowStep => ({
    id,
    title,
    agent: '',
    state: 'pending',
  }));
  const none = { id: '', name: '', question: '', asker: '', at: '', ended: '' };
  return { run: { ...none, state: 'running', steps }, waits: true };
}

/** 図の1行。並べて進む段は、列に分けて1行にまとめる */
export type FlowRow = { step: FlowStep } | { side: string; lanes: FlowStep[][] };

export function flowRows(steps: readonly FlowStep[]): FlowRow[] {
  const out: FlowRow[] = [];
  const sides = new Map<string, FlowStep[][]>();
  for (const step of steps) {
    const { side } = step;
    if (side === undefined) {
      out.push({ step });
      continue;
    }
    let lanes = sides.get(side.id);
    if (lanes === undefined) {
      lanes = [];
      sides.set(side.id, lanes);
      out.push({ side: side.id, lanes });
    }
    // 列の番号は、0から順とは限らない。同じ列の段を集める
    const lane = lanes.find((l) => l[0]?.side?.lane === side.lane);
    if (lane === undefined) lanes.push([step]);
    else lane.push(step);
  }
  return out;
}

/** 段が、今していること。分からなければnull */
export function doingOf(
  talk: Pick<StepTalk, 'text' | 'marks'> | undefined,
): { text: string; tool?: string } | null {
  if (talk === undefined) return null;
  const tools = talk.marks.flatMap((m) => ('tool' in m ? [m.tool] : []));
  const now = tools.findLast((t) => t.status === 'in_progress');
  if (now !== undefined) return { text: '今の操作', tool: now.title };
  const last = tools.at(-1);
  if (last !== undefined) return { text: '最後の操作', tool: last.title };
  return talk.text.trim() === '' ? null : { text: '返答を書いています' };
}

const working = (steps: readonly StepTalk[]): boolean =>
  steps.some((s) => s.marks.some((m) => 'tool' in m && m.tool.status === 'in_progress'));

/** この段だけが、長く黙っている時の長さ。ミリ秒。ほかの段が動いていても分かる */
export function mutedFor(step: FlowStep, talk: StepTalk | undefined, now: number): number | null {
  if (talk?.heard === undefined || talk.asking === true || step.watch === true) return null;
  const ms = now - Date.parse(talk.heard);
  return step.state === 'running' && ms >= limitOf([talk]) ? ms : null;
}

/** 前の知らせからどれだけたつと、知らせるか。コマンドの実行中は、黙っているのが普通なので長く待つ */
const limitOf = (steps: readonly StepTalk[]): number =>
  (working(steps) ? QUIET_TOOL : QUIET) * 1000;

export interface Silence {
  /** 最後の知らせからの長さ。ミリ秒 */
  ms: number;
  /** その間に、Kiroに様子を聞いた答えの説明。聞いていなければ空 */
  answer: string;
}

/** 長く知らせが届いていなければ、その長さと、聞いて分かったこと。待っているのが普通の時は、nullにする */
export function silenceOf(
  run: Pick<FlowRun, 'state' | 'steps'>,
  sign: FlowSign | undefined,
  steps: readonly StepTalk[],
  now: number,
): Silence | null {
  if (run.state !== 'running' || sign === undefined) return null;
  if (steps.some((s) => s.asking === true)) return null;
  const going = run.steps.filter((s) => s.state === 'running');
  if (going.length > 0 && going.every((s) => s.watch === true)) return null;
  const ms = now - Date.parse(sign.heard);
  if (ms < limitOf(steps)) return null;
  const { asked } = sign;
  // 前の知らせより前に聞いた答えは、今の様子を表さない
  if (asked === undefined || asked.at < sign.heard) return { ms, answer: '' };
  return {
    ms,
    answer:
      asked.state === null
        ? 'Kiroに様子を聞きましたが、答えを受け取れませんでした。'
        : `Kiroに様子を聞くと、「${FLOW_LABEL[asked.state]}」と答えています。長く考えているだけのこともあります。`,
  };
}

/** 今見せる段。待たせている段があれば、それを先にする */
export function stepNow(
  run: Pick<FlowRun, 'state' | 'steps'>,
  talks: readonly StepTalk[],
): { steps: FlowStep[]; look: StepLook } | null {
  const looks = run.steps.map((step) => ({
    step,
    look: lookOf(
      run.state,
      step,
      talks.find((t) => t.id === step.id),
    ),
  }));
  for (const look of ['paused', 'asking', 'running'] as const) {
    const steps = looks.filter((l) => l.look === look).map((l) => l.step);
    if (steps.length > 0) return { steps, look };
  }
  return null;
}
