// ワークフローの状況の見せ方。分からないことを、進んでいるように見せない。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { Flows, fold, leavesOf, readState, startOf } from '../../src/server/agents/kiro/flows.ts';
import {
  doingOf,
  flowGoing,
  flowRows,
  flowShown,
  lookOf,
  mutedFor,
  silenceOf,
  stepNow,
} from '../../src/shared/flow-view.ts';
import type { FlowRun, FlowSign, FlowState, FlowStep, StepTalk } from '../../src/shared/types.ts';

const AT = '2026-01-01T00:00:00.000Z';
const after = (s: number): number => Date.parse(AT) + s * 1000;
const step = (id: string, o: Partial<FlowStep> = {}): FlowStep => ({
  id,
  title: id,
  agent: '',
  state: 'pending',
  ...o,
});
const run = (state: FlowState, steps: FlowStep[]): FlowRun => ({
  id: 'wf_1',
  name: '',
  state,
  steps,
  question: '',
  asker: '',
  at: AT,
  ended: '',
});
const talk = (o: Partial<StepTalk> = {}): StepTalk => ({
  id: 'a',
  title: 'a',
  state: 'running',
  text: '',
  marks: [],
  ...o,
});
const tool = (status: string): StepTalk['marks'] => [
  { pos: 0, tool: { id: 'c', title: 'npm test', status } },
];
const sign = (o: Partial<FlowSign> = {}): FlowSign => ({ heard: AT, ...o });
const leaf = (nodeId: string, type = 'step'): object => ({ nodeId, type });
const both = (lane: number): object => ({ side: { id: 'both', lane } });
const note = (r: FlowRun, kind: string, more: object = {}): FlowRun =>
  fold(r, kind, { nodeId: 'a', type: 'step', ...more });
const states = fc.constantFrom<FlowStep['state']>(
  'pending',
  'running',
  'paused',
  'completed',
  'failed',
  'aborted',
  'skipped',
);

describe('段の見せ方', () => {
  prop.prop([fc.constantFrom<FlowState>('completed', 'failed', 'aborted'), states, fc.boolean()])(
    '全体が終わった後は、どの段も動いているように見えない',
    (state, now, asking) => {
      const look = lookOf(state, { state: now }, { asking });
      expect(['running', 'asking', 'paused', 'pending']).not.toContain(look);
    },
  );
  test('終わった後に途中のまま残った段は、終わり方で言い分ける', () => {
    expect(lookOf('completed', step('a', { state: 'running' }))).toBe('lost');
    expect(lookOf('aborted', step('a', { state: 'paused' }))).toBe('cut');
    expect(lookOf('failed', step('a'))).toBe('unrun');
    expect(lookOf('running', step('a', { state: 'running' }), { asking: true })).toBe('asking');
    expect(lookOf('running', step('a'), { asking: true })).toBe('pending');
  });
  test('待たせている段を、動いている段より先に見せる', () => {
    const steps = [
      step('a', { state: 'running' }),
      step('b', { state: 'running' }),
      step('c', { state: 'paused' }),
    ];
    const both = run('running', steps.slice(0, 2));
    expect(stepNow(both, [])?.steps.map((s) => s.id)).toEqual(['a', 'b']);
    expect(stepNow(both, [talk({ id: 'b', asking: true })])).toMatchObject({
      look: 'asking',
      steps: [{ id: 'b' }],
    });
    expect(stepNow(run('running', steps), [])?.look).toBe('paused');
    expect(stepNow(run('running', [step('a')]), [])).toBeNull();
  });
  test('今していることは、動いている操作、最後の操作、返答の順に決める', () => {
    expect(doingOf(undefined)).toBeNull();
    expect(doingOf(talk())).toBeNull();
    expect(doingOf(talk({ text: 'x' }))?.text).toBe('返答を書いています');
    expect(doingOf(talk({ text: 'x', marks: tool('completed') }))?.text).toBe('最後の操作');
    expect(doingOf(talk({ marks: tool('in_progress') }))).toEqual({
      text: '今の操作',
      tool: 'npm test',
    });
  });
});

describe('始まる前', () => {
  const plan = [{ id: 'a', title: '調べる', what: '', changes: false }];
  const report = { status: 'plan' as const, summary: '', question: '', options: [], plan };
  test('承認した後は、計画の段を開始前として見せる', () => {
    const task = { state: 'running' as const, report, flow: { approved: true, run: null } };
    expect(flowGoing(task)).toBe(true);
    expect(flowShown(task)).toMatchObject({ waits: true, run: { steps: [{ state: 'pending' }] } });
  });
  test('承認の前と、止まった後は、始まりを待っているように見せない', () => {
    const flow = { approved: false, run: null };
    expect(flowShown({ state: 'plan', report, flow })).toBeNull();
    const stopped = { state: 'stopped' as const, report, flow: { approved: true, run: null } };
    expect(flowGoing(stopped)).toBe(false);
    expect(flowShown({ state: 'running', report })).toBeNull();
  });
});

describe('知らせがない時', () => {
  const going = run('running', [step('a', { state: 'running' })]);
  test('1分たつまでは知らせない。コマンドの実行中は2分待つ', () => {
    expect(silenceOf(going, sign(), [talk()], after(59))).toBeNull();
    expect(silenceOf(going, sign(), [talk()], after(60))).toEqual({ ms: 60_000, answer: '' });
    const busy = [talk({ marks: tool('in_progress') })];
    expect(silenceOf(going, sign(), busy, after(119))).toBeNull();
    expect(silenceOf(going, sign(), busy, after(120))?.ms).toBe(120_000);
  });
  test('待っているのが普通の時と、手がかりのない時は、知らせない', () => {
    const late = after(999);
    expect(silenceOf(going, undefined, [], late)).toBeNull();
    expect(silenceOf(going, sign(), [talk({ asking: true })], late)).toBeNull();
    expect(silenceOf({ ...going, state: 'paused' }, sign(), [], late)).toBeNull();
    const watch = step('w', { state: 'running', watch: true });
    expect(silenceOf(run('running', [watch]), sign(), [], late)).toBeNull();
    expect(silenceOf(run('running', [watch, ...going.steps]), sign(), [], late)).not.toBeNull();
    // 次の段が始まらないまま黙っている時も、知らせる
    expect(silenceOf(run('running', [step('a')]), sign(), [], late)).not.toBeNull();
  });
  test('段が1つだけ黙っている時も、その段の長さが分かる', () => {
    const a = step('a', { state: 'running' });
    const quiet = talk({ heard: AT });
    expect(mutedFor(a, quiet, after(59))).toBeNull();
    expect(mutedFor(a, quiet, after(60))).toBe(60_000);
    expect(mutedFor(a, talk({ heard: AT, marks: tool('in_progress') }), after(119))).toBeNull();
    for (const [s, t] of [
      [a, talk()],
      [a, undefined],
      [a, talk({ heard: AT, asking: true })],
      [{ ...a, watch: true as const }, quiet],
      [step('a', { state: 'completed' }), quiet],
    ] as const)
      expect(mutedFor(s, t, after(999))).toBeNull();
    expect(lookOf('running', a, quiet, true)).toBe('mute');
    expect(lookOf('running', a, talk({ asking: true }), true)).toBe('asking');
    expect(lookOf('running', step('a'), quiet, true)).toBe('pending');
  });
  test('様子を聞いた答えを添える。最後の知らせより前に聞いた答えは使わない', () => {
    const at = new Date(after(90)).toISOString();
    const said = (o: FlowSign): string | undefined => silenceOf(going, o, [], after(100))?.answer;
    expect(said(sign({ asked: { at, state: 'running' } }))).toContain('「実行中」');
    expect(said(sign({ asked: { at, state: null } }))).toContain('受け取れませんでした');
    const old = new Date(after(-1)).toISOString();
    expect(said(sign({ asked: { at: old, state: 'running' } }))).toBe('');
  });
});

describe('図の並び', () => {
  prop.prop([
    fc.uniqueArray(
      fc.record({
        id: fc.string({ minLength: 1, maxLength: 3 }),
        side: fc.option(
          fc.record({ id: fc.constantFrom('p', 'q'), lane: fc.integer({ min: 0, max: 3 }) }),
          { nil: undefined },
        ),
      }),
      { selector: (s) => s.id, maxLength: 12 },
    ),
  ])('どの段も1回だけ出て、同じ列の段だけが同じ列に入る', (made) => {
    const steps = made.map(({ id, side }) => step(id, side === undefined ? {} : { side }));
    const rows = flowRows(steps);
    const shown = rows.flatMap((r) => ('step' in r ? [r.step] : r.lanes.flat()));
    expect(shown.map((s) => s.id).toSorted()).toEqual(steps.map((s) => s.id).toSorted());
    for (const r of rows) {
      if ('step' in r) continue;
      for (const lane of r.lanes)
        for (const s of lane) expect(s.side).toEqual({ id: r.side, lane: lane[0]?.side?.lane });
    }
  });
  test('入れ子の計画から、並べて進む段、繰り返す段、待つ段が分かる', () => {
    const tree = {
      type: 'sequence',
      children: [
        leaf('a'),
        {
          nodeId: 'both',
          type: 'parallel',
          branches: [
            { type: 'sequence', steps: [leaf('b'), leaf('c')] },
            { nodeId: 'in', type: 'parallel', branches: [leaf('d'), leaf('e')] },
          ],
        },
        { nodeId: 'loop', type: 'repeat', steps: [leaf('w', 'watch')] },
      ],
    };
    // 1つにまとめた木でも、一覧でも読める
    expect(leavesOf(tree)).toEqual(leavesOf([tree]));
    expect(leavesOf(tree)).toEqual([
      step('a'),
      step('b', both(0)),
      step('c', both(0)),
      step('d', both(1)),
      step('e', both(1)),
      step('w', { loop: true, watch: true }),
    ]);
  });
});

describe('段の時刻', () => {
  const started = { workflowId: 'wf_1', nodeTree: [{ nodeId: 'a', type: 'step' }] };
  test('始まりは最初の知らせ、終わりは終わりの知らせの時刻。同じ知らせが続いても変えない', () => {
    const one = note(startOf(started), 'node_start');
    const at = one.steps[0]?.at;
    expect(at).toBeDefined();
    const marked = { ...one, steps: one.steps.map((s) => ({ ...s, at: AT })) };
    expect(note(marked, 'node_start').steps[0]).toMatchObject({ at: AT });
    const over = note(marked, 'node_complete');
    expect(over.steps[0]).toMatchObject({ at: AT, state: 'completed' });
    expect(over.steps[0]?.ended).toBeDefined();
    const kept = { ...over, steps: over.steps.map((s) => ({ ...s, ended: AT })) };
    expect(note(kept, 'node_complete').steps[0]?.ended).toBe(AT);
  });
  test('終わった段がまた始まったら、2回目として時刻を付け直す', () => {
    const done = {
      ...startOf(started),
      steps: [step('a', { state: 'completed', at: AT, ended: AT })],
    };
    const [again] = note(done, 'node_start').steps;
    expect(again).toMatchObject({ round: 2, state: 'running' });
    expect(again?.at).not.toBe(AT);
    expect(again).not.toHaveProperty('ended');
  });
  test('様子を聞いて終わりが分かった段には、終わりの時刻を付けない', () => {
    const going = { ...startOf(started), steps: [step('a', { state: 'running', at: AT })] };
    const root = {
      type: 'sequence',
      children: [{ nodeId: 'a', type: 'step', status: 'completed' }],
    };
    const [known] = readState(going, { status: 'running', root }).steps;
    expect(known).toMatchObject({ state: 'completed', at: AT });
    expect(known).not.toHaveProperty('ended');
    // 知らないうちにやり直していたら、前の回の時刻は使わない
    const over = { ...going, steps: [step('a', { state: 'completed', at: AT, ended: AT })] };
    const back = { type: 'sequence', children: [{ nodeId: 'a', type: 'step', status: 'running' }] };
    expect(readState(over, { status: 'running', root: back }).steps[0]).not.toHaveProperty('at');
  });
  test('始まりの知らせを取りこぼした段には、始まりの時刻を作らない', () => {
    const [lost] = note(startOf(started), 'node_complete').steps;
    expect(lost).toMatchObject({ state: 'completed' });
    expect(lost).not.toHaveProperty('at');
  });
  test('様子を聞いた答えは、読み取れなければ、分からないことにする', () => {
    let told = 0;
    const flows = new Flows({
      admit: () => [],
      refuse: () => undefined,
      onChange: () => undefined,
      onAsked: () => told++,
    });
    flows.take('run_start', { ...started, parentSessionId: 's' }, 's');
    for (const [answer, state] of [
      [{ state: { status: 'running' } }, 'running'],
      [{ state: { status: 'おわり' } }, null],
      [null, null],
    ] as const) {
      flows.sync(answer);
      expect(flows.asked?.state).toBe(state);
    }
    expect(told).toBe(3);
    expect(flows.run?.state).toBe('running');
  });
  test('続きから始まったら、止まっていた段も動いていることにする', () => {
    const paused = note(note(startOf(started), 'node_start'), 'node_paused');
    expect(paused.steps[0]?.state).toBe('paused');
    expect(fold(paused, 'run_start', started).steps[0]?.state).toBe('running');
  });
});
