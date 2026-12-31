// ワークフローの見張り。知らせの順番や形が思ったとおりでなくても、終わったと取り違えない。
import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { flowTool, judge } from '../../src/server/approvals/policy.ts';
import { readReport, reportRule } from '../../src/server/agents/blocks.ts';
import { flowHandover } from '../../src/server/agents/flow-prompts.ts';
import { Flows, fold, leavesOf, readState, startOf } from '../../src/server/agents/kiro/flows.ts';
import { flowActive, flowDone, flowEnded, flowSteps, LEAD_TITLE } from '../../src/shared/states.ts';
import type { FlowRun, PlanStep } from '../../src/shared/types.ts';

const OWNER = 's1';
const step = (nodeId: string, more: object = {}): object => ({
  nodeId,
  type: 'step',
  agentName: 'wf-coder',
  ...more,
});
const started = {
  workflowId: 'wf_1',
  workflowName: '名前',
  parentSessionId: OWNER,
  nodeTree: [step('read'), step('edit')],
};
const plan: PlanStep[] = [
  { id: 'read', title: '読む', what: 'x', changes: false },
  { id: 'edit', title: '直す', what: 'x', changes: true },
];

/** 承認の回数だけ受け入れる見張り */
function watch(approvals = 1): { flows: Flows; refused: string[]; seen: FlowRun[] } {
  const refused: string[] = [];
  const seen: FlowRun[] = [];
  let left = approvals;
  const flows = new Flows({
    admit: () => (left-- > 0 ? plan : null),
    refuse: (id) => refused.push(id),
    onChange: (run) => seen.push(run),
  });
  return { flows, refused, seen };
}

const states = (flows: Flows): string[] => (flows.run?.steps ?? []).map((s) => s.state);

describe('計画の段', () => {
  test('入れ子の計画を、上から順の一覧にする', () => {
    const tree = [
      step('a'),
      {
        nodeId: 'both',
        type: 'parallel',
        branches: [step('b'), { id: 'c', type: 'step', agent: 'x' }],
      },
      {
        nodeId: 'loop',
        type: 'repeat',
        steps: [{ nodeId: 'w', type: 'watch' }, step('b', { status: 'running' })],
      },
      { nodeId: 'seq', type: 'sequence', children: [step('d', { status: '知らない' })] },
      { type: 'step' },
      null,
    ];
    expect(leavesOf(tree).map((s) => [s.id, s.state, s.agent])).toEqual([
      ['a', 'pending', 'wf-coder'],
      ['b', 'running', 'wf-coder'],
      ['c', 'pending', 'x'],
      ['w', 'pending', ''],
      ['d', 'pending', 'wf-coder'],
    ]);
  });
  test('終わりのない入れ子でも止まる', () => {
    const loop: { type: string; children: unknown[] } = { type: 'sequence', children: [] };
    loop.children.push(loop);
    expect(leavesOf([loop])).toEqual([]);
  });
});

describe('始まりの見張り', () => {
  test('承認した1つだけを受け入れ、2つ目は止める', () => {
    const { flows, refused, seen } = watch();
    flows.take('run_start', started, OWNER);
    expect(flows.run).toMatchObject({ id: 'wf_1', name: '名前', state: 'running' });
    expect(flows.run?.steps.map((s) => [s.title, s.extra])).toEqual([
      ['読む', false],
      ['直す', false],
    ]);
    flows.take('run_complete', { workflowId: 'wf_1', status: 'completed' }, OWNER);
    flows.take('run_start', { ...started, workflowId: 'wf_2' }, OWNER);
    expect(refused).toEqual(['wf_2']);
    expect(flows.refusals).toBe(1);
    flows.take('node_start', { workflowId: 'wf_2', nodeId: 'x', type: 'step' }, OWNER);
    expect(flows.run).toMatchObject({ id: 'wf_1', state: 'completed' });
    expect(seen.map((r) => r.state)).toEqual(['running', 'completed']);
  });
  test('動いている間は、承認が残っていても2つ目を止める', () => {
    const { flows, refused } = watch(2);
    flows.take('run_start', started, OWNER);
    flows.take('run_start', { ...started, workflowId: 'wf_2' }, OWNER);
    expect(refused).toEqual(['wf_2']);
  });
  test('段の中から始めたものは止めるが、作業の会話の誤りとは数えない', () => {
    const { flows, refused } = watch();
    flows.take('run_start', { ...started, parentSessionId: '段' }, OWNER);
    expect(refused).toEqual(['wf_1']);
    expect(flows.refusals).toBe(0);
    expect(flows.run).toBeNull();
  });
  test('番号のない知らせと、始まりのない知らせは使わない', () => {
    const { flows, refused, seen } = watch();
    flows.take('run_start', { ...started, workflowId: 3 }, OWNER);
    flows.take('run_complete', { workflowId: 'wf_9', status: 'completed' }, OWNER);
    expect([refused, seen, flows.run]).toEqual([[], [], null]);
  });
  test('計画にない段には、印を付ける', () => {
    const { flows } = watch();
    flows.take('run_start', { ...started, nodeTree: [step('read'), step('more')] }, OWNER);
    expect(flows.run?.steps.map((s) => s.extra)).toEqual([false, true]);
    expect(flows.run?.steps.some((s) => s.lead === true)).toBe(false);
  });
});

const about = (nodeId: string): { workflowId: string; nodeId: string; type: string } => ({
  workflowId: 'wf_1',
  nodeId,
  type: 'step',
});
const looks = (flows: Flows): unknown[] =>
  (flows.run?.steps ?? []).map((s) => [s.title, s.state, s.lead ?? false, s.extra]);

// 本物のKiroは、始まりの知らせに、残りの段を並べる段を1つだけ入れ、計画の段は後から足す
describe('段取りの段と、後から足される段', () => {
  const arranging = { ...started, nodeTree: [step('arrange')] };
  const queued = {
    workflowId: 'wf_1',
    pendingSteps: [{ nodeId: 'both', type: 'parallel', branches: [step('read'), step('edit')] }],
  };
  test('始まりの知らせに計画の段がなければ、そこにある段は「段取り」で、計画にない段とはしない', () => {
    const { flows } = watch();
    flows.take('run_start', arranging, OWNER);
    flows.take('node_start', { ...about('arrange'), sessionId: 's2' }, OWNER);
    expect(looks(flows)).toEqual([[LEAD_TITLE, 'running', true, false]]);
    expect(flows.nameOf('s2')).toBe(LEAD_TITLE);
  });
  test('足された段は、始まるのを待たずに並ぶ。並べて進む形も分かる', () => {
    const { flows } = watch();
    flows.take('run_start', arranging, OWNER);
    flows.take('node_complete', { ...about('arrange'), status: 'completed' }, OWNER);
    flows.take('steps_queued', queued, OWNER);
    expect(looks(flows)).toEqual([
      [LEAD_TITLE, 'completed', true, false],
      ['読む', 'pending', false, false],
      ['直す', 'pending', false, false],
    ]);
    expect(flows.run?.steps.map((s) => s.side)).toEqual([
      undefined,
      { id: 'both', lane: 0 },
      { id: 'both', lane: 1 },
    ]);
    // 数えるのは、計画の段だけ
    expect(flows.run && [flowSteps(flows.run).length, flowDone(flows.run)]).toEqual([2, 0]);
  });
  test('足すものがない知らせと、知っている段をもう一度足す知らせでは、何も変えない', () => {
    const { flows, seen } = watch();
    flows.take('run_start', arranging, OWNER);
    flows.take('steps_queued', queued, OWNER);
    flows.take('node_start', about('read'), OWNER);
    const before = seen.length;
    flows.take('steps_queued', { workflowId: 'wf_1', pendingSteps: [] }, OWNER);
    flows.take('steps_queued', { workflowId: 'wf_1' }, OWNER);
    expect(seen).toHaveLength(before);
    flows.take('steps_queued', queued, OWNER);
    expect(states(flows)).toEqual(['pending', 'running', 'pending']);
  });
  test('計画の段が済んで終われば、段取りの段があっても、計画どおりとする', () => {
    const { flows } = watch();
    flows.take('run_start', arranging, OWNER);
    flows.take('node_complete', { ...about('arrange'), status: 'completed' }, OWNER);
    flows.take('steps_queued', queued, OWNER);
    for (const id of ['read', 'edit'])
      flows.take('node_complete', { ...about(id), status: 'completed' }, OWNER);
    flows.take('run_complete', { workflowId: 'wf_1', status: 'completed' }, OWNER);
    expect(flows.run?.state).toBe('completed');
    expect(flows.run?.steps.map((s) => s.extra)).toEqual([false, false, false]);
    expect(flowHandover({ approved: false, run: flows.run })).toContain(
      '済んだ段: 読む、直す。済んでいない段: なし',
    );
  });
  test('計画の段が1つも届かないまま終わったら、初めの段も、計画にない段とする', () => {
    const { flows } = watch();
    flows.take('run_start', arranging, OWNER);
    flows.take('node_complete', { ...about('arrange'), status: 'completed' }, OWNER);
    flows.take('run_complete', { workflowId: 'wf_1', status: 'completed' }, OWNER);
    expect(looks(flows)).toEqual([['arrange', 'completed', false, true]]);
  });
  test('後から届いた、計画にない段には、印を付ける', () => {
    const { flows } = watch();
    flows.take('run_start', arranging, OWNER);
    flows.take(
      'steps_queued',
      { workflowId: 'wf_1', pendingSteps: [step('read'), step('x')] },
      OWNER,
    );
    expect(flows.run?.steps.map((s) => [s.id, s.extra])).toEqual([
      ['arrange', false],
      ['read', false],
      ['x', true],
    ]);
  });
});

describe('進み方', () => {
  test('段ごとの状態と、段のセッションの名前を覚える', () => {
    const { flows } = watch();
    const about = { workflowId: 'wf_1', nodeId: 'read', type: 'step' };
    flows.take('run_start', started, OWNER);
    flows.take('node_start', { ...about, sessionId: 's2' }, OWNER);
    expect(flows.nameOf('s2')).toBe('読む');
    expect(flows.nameOf('s3')).toBe('');
    expect(states(flows)).toEqual(['running', 'pending']);
    flows.take('node_paused', { ...about, kind: 'retry-wait' }, OWNER);
    expect(states(flows)).toEqual(['running', 'pending']);
    flows.take('node_complete', { ...about, status: 'failed' }, OWNER);
    expect(states(flows)).toEqual(['failed', 'pending']);
    flows.take('node_complete', about, OWNER);
    expect(states(flows)).toEqual(['completed', 'pending']);
  });

  // 止まった時も、終わりと同じ名前の知らせが届く
  test('止まっただけの時は、終わったとみなさない。続ければ質問は消える', () => {
    const { flows } = watch();
    const attention = [{ kind: 'question', nodeId: 'edit', sessionId: 's3' }];
    flows.take('run_start', started, OWNER);
    const note = { workflowId: 'wf_1', message: '青？', callerSessionId: 's3' };
    flows.take('notify', { ...note, severity: 'info' }, OWNER);
    expect(flows.run?.question).toBe('');
    flows.take('notify', { ...note, severity: 'warning' }, OWNER);
    flows.take('paused', { workflowId: 'wf_1', pauseReason: 'Step', attention }, OWNER);
    flows.take('run_complete', { workflowId: 'wf_1', status: 'paused' }, OWNER);
    expect(flows.run).toMatchObject({
      state: 'paused',
      question: '青？',
      asker: 's3',
      ended: '',
    });
    expect(flows.active).toBe(true);
    flows.take('run_start', started, OWNER);
    expect(flows.run).toMatchObject({ state: 'running', question: '', asker: '' });
  });

  test('理由だけで止まった時は、その理由を質問の代わりにする', () => {
    const run = fold(startOf(started), 'paused', { pauseReason: '上限' });
    expect(run).toMatchObject({ state: 'paused', question: '上限', asker: '' });
  });

  test('質問した段は、止まった知らせからも、段からの伝言からも分かる', () => {
    const attention = [{ kind: 'permission' }, { kind: 'question', sessionId: 's3' }];
    expect(fold(startOf(started), 'paused', { attention }).asker).toBe('s3');
    const told = fold(startOf(started), 'notify', {
      severity: 'warning',
      message: '青？',
      callerSessionId: 's4',
    });
    expect(fold(told, 'paused', { attention: [] })).toMatchObject({
      asker: 's4',
      question: '青？',
    });
  });

  test('段を束ねるだけのものは、段に数えない。後から足した段は数える', () => {
    const run = startOf(started);
    expect(fold(run, 'node_start', { nodeId: 'both', type: 'parallel' })).toBe(run);
    expect(fold(run, 'node_start', { type: 'step' })).toBe(run);
    const added = fold(run, 'node_start', { nodeId: 'more', type: 'step', agentName: 'x' });
    expect(added.steps.at(-1)).toMatchObject({ id: 'more', agent: 'x', state: 'running' });
    const known = fold(run, 'node_complete', { nodeId: 'edit' });
    expect(known.steps.at(-1)).toMatchObject({ agent: 'wf-coder', state: 'completed' });
  });

  test('続きから始まる時に段が増えていれば、済んだ段の状態を残して足す', () => {
    const done = fold(startOf(started), 'node_complete', { nodeId: 'read' });
    const again = fold(done, 'run_start', { nodeTree: [step('read'), step('new'), step('edit')] });
    expect(again.steps.map((s) => [s.id, s.state])).toEqual([
      ['read', 'completed'],
      ['new', 'pending'],
      ['edit', 'pending'],
    ]);
  });

  test('様子を聞いて止まっていると分かったら、その理由を質問にする。段の一覧はなくならない', () => {
    const run = readState(startOf(started), { status: 'paused', pauseReason: '上限' });
    expect(run).toMatchObject({ state: 'paused', question: '上限' });
    expect(run.steps).toHaveLength(2);
    const asked = { ...startOf(started), question: '青？' };
    expect(readState(asked, { status: 'paused', pauseReason: '上限' }).question).toBe('青？');
  });

  test('終わりの状態が書いていないか、知らない言葉なら、まだ終わりにしない', () => {
    for (const params of [{}, { status: 'おわり' }, { status: 3 }]) {
      expect(fold(startOf(started), 'run_complete', params).state).toBe('running');
    }
  });

  test('終わりの知らせの中の様子で、取りこぼした段を直す', () => {
    const root = {
      type: 'sequence',
      children: [step('read', { status: 'completed' }), step('edit', { status: 'skipped' })],
    };
    const run = fold(startOf(started), 'run_complete', {
      status: 'completed',
      finalState: { status: 'running', root },
    });
    expect(run.state).toBe('completed');
    expect(run.ended).not.toBe('');
    expect(flowDone(run)).toBe(2);
  });

  test('様子を聞いた答えで、終わったことが分かる。終わった後の答えは使わない', () => {
    const { flows } = watch();
    flows.sync({ state: { status: 'completed' } });
    expect(flows.run).toBeNull();
    flows.take('run_start', started, OWNER);
    flows.sync('読めない答え');
    expect(flows.active).toBe(true);
    flows.sync({ state: { status: 'failed' } });
    expect(flows.run?.state).toBe('failed');
    flows.sync({ state: { status: 'completed' } });
    expect(flows.run?.state).toBe('failed');
  });

  test('Kiroを止めたら、動いていたものは停止にする', () => {
    const { flows } = watch();
    flows.close();
    expect(flows.run).toBeNull();
    flows.take('run_start', started, OWNER);
    flows.close();
    expect(flows.run?.state).toBe('aborted');
  });

  const note = fc.record({
    kind: fc.constantFrom(
      'run_start',
      'node_start',
      'node_complete',
      'node_paused',
      'paused',
      'notify',
      'loop_iteration',
      'run_complete',
    ),
    status: fc.constantFrom('running', 'paused', 'completed', 'failed', 'aborted', '知らない'),
    nodeId: fc.constantFrom('read', 'edit', 'ほか'),
    severity: fc.constantFrom('info', 'warning'),
  });
  prop.prop([fc.array(note, { maxLength: 30 })])(
    'どんな順で届いても、終わりは1回だけで、終わった後は変わらない',
    (notes) => {
      let run = startOf(started);
      for (const { kind, ...params } of notes) {
        const next = fold(run, kind, params);
        if (flowEnded(run.state)) expect(next).toBe(run);
        if (flowEnded(next.state) && !flowEnded(run.state)) expect(kind).toBe('run_complete');
        expect(flowActive(next)).toBe(next.ended === '');
        expect(new Set(next.steps.map((s) => s.id)).size).toBe(next.steps.length);
        run = next;
      }
    },
  );
  prop.prop([fc.anything()])('読めない様子が届いても壊れない', (state) => {
    expect(readState(startOf(started), state).id).toBe('wf_1');
  });
});

describe('計画の報告', () => {
  const F = '```';
  const wrap = (steps: unknown): string =>
    `${F}report\n${JSON.stringify({ v: 1, key: 'k', status: 'plan', summary: '2段', steps })}\n${F}`;
  const good = [{ id: 'read', title: '読む', what: 'x', changes: false }];

  test('ワークフローを使う作業だけが、計画を出せる', () => {
    expect(readReport(wrap(good), 'k', true)).toMatchObject({
      ok: true,
      report: { status: 'plan', plan: good },
    });
    expect(readReport(wrap(good), 'k')).toMatchObject({ ok: false, miss: ['status'] });
    expect(reportRule('k')).not.toContain('"plan"');
    expect(reportRule('k', true)).toContain('"plan"');
  });
  test('変更するかが書いていない段は、変更するとみなす', () => {
    const r = readReport(wrap([{ id: 'a', title: 'b', what: 'c' }]), 'k', true);
    expect(r).toMatchObject({ report: { plan: [{ changes: true }] } });
  });
  test.each([
    ['段がない', []],
    ['一覧でない', 'read'],
    ['名前のない段がある', [...good, { id: 'x', what: 'x' }]],
    ['同じ番号の段がある', [...good, ...good]],
    ['多すぎる', Array.from({ length: 51 }, (_, i) => ({ ...good[0], id: `s${i}` }))],
  ])('%s計画は、読めないものとして聞き直す', (_, steps) => {
    expect(readReport(wrap(steps), 'k', true)).toMatchObject({ ok: false, miss: ['steps'] });
  });
  test('前のワークフローがなければ、引き継ぐ文もない', () => {
    expect(flowHandover({ approved: false, run: null })).toBe('');
    expect(flowHandover({ approved: false, run: startOf(started) })).toContain('済んだ段: なし');
  });
});

describe('ワークフローの道具', () => {
  test.each([
    [{ title: 'Run Workflow' }, 'run'],
    [{ title: 'run_workflow' }, 'run'],
    [{ title: 'x', _meta: { kiro: { toolId: 'update_workflow' } } }, 'update'],
    [{ title: 'node run_workflow.js' }, null],
    [{ title: 'Send Message' }, null],
  ])('%j', (tool, want) => {
    expect(flowTool(tool)).toBe(want);
  });
  test('自動承認がオンでも、始めることと計画の変更は確認する', () => {
    for (const title of ['run_workflow', 'update_workflow']) {
      const v = judge({ title, kind: 'other' }, { root: '/w', auto: true });
      expect(v).toMatchObject({ auto: null });
    }
  });
});
