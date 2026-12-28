// Kiroのワークフローの見張り。承認した1つだけを受け入れ、終わりの合図が来るまで「動いている」とみなす。
import { flowActive, flowEnded } from '../../shared/states.ts';
import type { FlowRun, FlowState, FlowStep, PlanStep } from '../../shared/types.ts';
import { asJson, asList, asText, dig, isJson } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { now } from '../common/values.ts';

const RUN_STATES: readonly string[] = [
  'running',
  'paused',
  'completed',
  'failed',
  'aborted',
] satisfies FlowState[];
const STEP_STATES: readonly string[] = [...RUN_STATES, 'pending', 'skipped'];
const isRunState = (s: string): s is FlowState => RUN_STATES.includes(s);
const isStepState = (s: string): s is FlowStep['state'] => STEP_STATES.includes(s);

const MAX_DEPTH = 32;
const MAX_QUESTION = 2000;

/** 中に段を持たないもの。段と、外の様子を待つもの */
const LEAVES: readonly string[] = ['step', 'watch'];
const idOf = (node: unknown): string => asText(dig(node, 'nodeId') ?? dig(node, 'id'));

/** 入れ子の計画を、上から順の段の一覧にする。同じ段の繰り返しは1つにまとめ、新しい状態を残す */
export function leavesOf(nodes: unknown, depth = 0): FlowStep[] {
  if (depth > MAX_DEPTH) return [];
  const all = asList(nodes).flatMap((node): FlowStep[] => {
    const id = idOf(node);
    if (LEAVES.includes(asText(dig(node, 'type')))) {
      const state = asText(dig(node, 'status'));
      const agent = asText(dig(node, 'agentName') ?? dig(node, 'agent'));
      return id === ''
        ? []
        : [{ id, title: id, agent, state: isStepState(state) ? state : 'pending' }];
    }
    const inside = ['children', 'steps', 'branches'].map((k) => dig(node, k)).find(Array.isArray);
    return leavesOf(inside, depth + 1);
  });
  return [...new Map(all.map((s) => [s.id, s])).values()];
}

/** 新しい状態で、今の一覧を上書きする。一覧にない段は、後ろに足す */
function merge(steps: readonly FlowStep[], fresh: readonly FlowStep[]): FlowStep[] {
  const byId = new Map(steps.map((s) => [s.id, s]));
  for (const f of fresh) byId.set(f.id, { ...f, agent: f.agent || (byId.get(f.id)?.agent ?? '') });
  return [...byId.values()];
}

const NODE_STATE: Record<string, FlowStep['state']> = {
  node_start: 'running',
  node_paused: 'paused',
  node_complete: 'completed',
};

function withState(run: FlowRun, state: FlowState): FlowRun {
  if (state === 'running') return { ...run, state, question: '', asker: '' };
  return { ...run, state, ended: flowEnded(state) ? now() : '' };
}

/** 状態を聞いた答えか、終わりの知らせに付いてくる全体の様子を取り込む */
export function readState(run: FlowRun, state: unknown): FlowRun {
  const root = dig(state, 'root');
  const steps = root === undefined ? run.steps : merge(run.steps, leavesOf([root]));
  const next = { ...run, steps };
  const status = asText(dig(state, 'status'));
  if (!isRunState(status) || status === run.state) return next;
  const why = asText(dig(state, 'pauseReason'));
  return withState({ ...next, question: next.question || why }, status);
}

export function startOf(params: unknown): FlowRun {
  return {
    id: asText(dig(params, 'workflowId')),
    name: asText(dig(params, 'workflowName')),
    state: 'running',
    steps: leavesOf(dig(params, 'nodeTree')),
    question: '',
    asker: '',
    at: now(),
    ended: '',
  };
}

/** 知らせを1つ取り込む。終わった後の知らせでは、もう変えない */
export function fold(run: FlowRun, kind: string, params: Json): FlowRun {
  if (flowEnded(run.state)) return run;
  if (kind === 'run_start') {
    return withState({ ...run, steps: merge(leavesOf(params['nodeTree']), run.steps) }, 'running');
  }
  if (kind === 'notify') {
    if (params['severity'] !== 'warning') return run;
    const question = asText(params['message']).slice(0, MAX_QUESTION);
    return { ...run, question, asker: asText(params['callerSessionId']) };
  }
  if (kind === 'paused') {
    const asker = asList(params['attention'])
      .map((a) => asText(dig(a, 'sessionId')))
      .find((s) => s !== '');
    const question = run.question || asText(params['pauseReason']);
    return { ...withState(run, 'paused'), question, asker: asker ?? run.asker };
  }
  if (kind === 'run_complete') {
    const state = { ...asJson(params['finalState']), status: params['status'] };
    return readState(run, state);
  }
  const usual = NODE_STATE[kind];
  // 通信の失敗でやり直すまでの待ちは、止まったことにしない
  if (usual === undefined || params['kind'] === 'retry-wait') return run;
  const id = idOf(params);
  const known = run.steps.find((s) => s.id === id);
  if (id === '' || (known === undefined && !LEAVES.includes(asText(params['type'])))) return run;
  const status = asText(params['status']);
  const state = isStepState(status) ? status : usual;
  return {
    ...run,
    steps: merge(run.steps, [{ id, title: id, agent: asText(params['agentName']), state }]),
  };
}

export interface FlowsOptions {
  /** 承認した計画があれば、使い切って返す。なければnull */
  admit: () => readonly PlanStep[] | null;
  /** 承認していないワークフローを止める */
  refuse: (id: string) => void;
  onChange: (run: FlowRun) => void;
}

/** 1つのKiroの中のワークフロー */
export class Flows {
  readonly #o: FlowsOptions;
  readonly #refused = new Set<string>();
  /** 計画に書いた、段の名前 */
  #titles = new Map<string, string>();
  /** 段のセッションの番号から、段の番号を引く */
  readonly #names = new Map<string, string>();
  run: FlowRun | null = null;
  /** 承認していないために止めた、作業の会話が始めたワークフローの数。減らない */
  refusals = 0;
  /** 最後に知らせが届いた時刻 */
  last = 0;

  constructor(o: FlowsOptions) {
    this.#o = o;
  }

  get active(): boolean {
    return flowActive(this.run);
  }

  /** 段の番号。段のセッションでなければ空 */
  idOf(session: string): string {
    return this.#names.get(session) ?? '';
  }

  nameOf(session: string): string {
    const id = this.idOf(session);
    return this.#titles.get(id) ?? id;
  }

  /** kindは、知らせの名前の最後の部分。ownerは、作業の会話の番号 */
  take(kind: string, params: Json, owner: string): void {
    const id = asText(params['workflowId']);
    if (id === '' || this.#refused.has(id)) return;
    this.last = Date.now();
    if (kind === 'node_start') {
      const session = asText(params['sessionId']);
      if (session !== '') this.#names.set(session, idOf(params));
    }
    if (this.run?.id === id) {
      this.#set(fold(this.run, kind, params));
      return;
    }
    if (kind !== 'run_start') return;
    const own = asText(params['parentSessionId']) === owner;
    // 段の中から別のワークフローを始めた時も、承認した計画にはないので止める
    const plan = own && !this.active ? this.#o.admit() : null;
    if (plan !== null) {
      this.#titles = new Map(plan.map((p) => [p.id, p.title]));
      this.#set(startOf(params));
      return;
    }
    this.#refused.add(id);
    if (own) this.refusals++;
    this.#o.refuse(id);
  }

  /** 状態を聞いた答えを取り込む */
  sync(answer: unknown): void {
    const state = dig(answer, 'state');
    if (this.run !== null && this.active && isJson(state)) this.#set(readState(this.run, state));
  }

  /** Kiroを止めた後。合図が来ていなければ、止めたことにする */
  close(): void {
    if (this.run !== null && this.active) this.#set(withState(this.run, 'aborted'));
  }

  #set(run: FlowRun): void {
    if (run === this.run) return;
    const plan = this.#titles;
    const steps = run.steps.map((s) => {
      const title = plan.get(s.id);
      return { ...s, title: title ?? s.id, extra: plan.size > 0 && title === undefined };
    });
    this.run = { ...run, steps };
    this.#o.onChange(this.run);
  }
}
