import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { currentRow, moveBy, rowsOf, spoken } from '../../src/shared/tree.ts';
import type { Row, TreeInput } from '../../src/shared/tree.ts';
import { needsUser, STATE_LABEL } from '../../src/shared/states.ts';
import type { TaskState, TreeTask } from '../../src/shared/types.ts';

const STATES = Object.keys(STATE_LABEL).filter((s) => s !== 'dropped') as TaskState[];

/** このアプリが送る形に合わせて、作業と待ちの組を作る */
const input: fc.Arbitrary<TreeInput> = fc
  .record({
    projects: fc.array(
      fc.record({
        main: fc.constantFrom('idle', 'running', 'stopped'),
        jobs: fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined }),
        tasks: fc.array(
          fc.record({
            state: fc.constantFrom(...STATES),
            checking: fc.boolean(),
            asking: fc.integer({ min: 0, max: 2 }),
            job: fc.option(fc.integer({ min: 0, max: 4 }), { nil: undefined }),
          }),
          { maxLength: 6 },
        ),
        waits: fc.integer({ min: 0, max: 2 }),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    open: fc.nat(),
    pick: fc.nat(),
    toggled: fc.array(fc.tuple(fc.nat(), fc.boolean()), { maxLength: 8 }),
  })
  .map((o) => {
    const tasks: TreeTask[] = [];
    const turns: TreeInput['turns'][number][] = [];
    const projects = o.projects.map((p, i) => {
      const id = `j${i}`;
      for (let n = 0; n < p.waits; n++) turns.push({ project: id, task: null, label: '質問' });
      p.tasks.forEach((t, n) => {
        const one = {
          id: `${id}t${n}`,
          project: id,
          title: `作業${n}`,
          state: t.state,
          checking: t.checking,
          ...(t.job === undefined ? {} : { job: `k${t.job}` }),
          since: '',
          place: '',
        };
        tasks.push(one);
        if (needsUser(one)) turns.push({ project: id, task: one.id, label: STATE_LABEL[t.state] });
        for (let a = 0; a < t.asking; a++)
          turns.push({ project: id, task: one.id, label: '許可待ち' });
      });
      const jobs = Array.from({ length: p.jobs ?? 0 }, (_, n) => ({
        id: `k${n}`,
        title: `頼み${n}`,
      }));
      return { id, name: `企画${i}`, main: p.main, ...(p.jobs === undefined ? {} : { jobs }) };
    });
    const project = `j${o.open % projects.length}`;
    const mine = tasks.filter((t) => t.project === project);
    const ids = projects.flatMap((p) => [
      p.id,
      ...['k0', 'k1', 'k2', 'earlier'].map((k) => `${p.id}/${k}`),
    ]);
    return {
      projects,
      tasks,
      turns,
      project,
      task: mine[o.pick % (mine.length + 1)]?.id ?? null,
      toggled: new Map(o.toggled.map(([n, open]) => [ids[n % ids.length] ?? '', open])),
    };
  });

const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', '作', 'x'];

describe('横のツリー', () => {
  prop.prop([input])('どこを閉じても、見えている待ちの数の合計は変わらない', (o) => {
    const sum = rowsOf(o).reduce((n, r) => n + r.count, 0);
    expect(sum).toBe(o.turns.length);
  });
  prop.prop([input])('待ちを持つ行には必ず印が付き、ない行には付かない', (o) => {
    for (const r of rowsOf(o)) {
      expect(r.mark === 'you').toBe(r.count > 0);
      // 色と印だけでなく、言葉でも伝わる
      if (r.mark !== 'none') expect(spoken(r)).not.toBe('');
    }
  });
  prop.prop([input])('全部を開けば、どの作業も1回ずつ出る', (o) => {
    const all = new Map(rowsOf(o).map((r) => [r.id, true]));
    for (const p of o.projects) {
      all.set(p.id, true);
      for (const k of ['k0', 'k1', 'k2', 'earlier']) all.set(`${p.id}/${k}`, true);
    }
    const shown = rowsOf({ ...o, toggled: all }).flatMap((r) => r.task ?? []);
    expect(shown.toSorted()).toEqual(o.tasks.map((t) => t.id).toSorted());
  });
  prop.prop([input])('行の番号は重ならず、上の行は先にあり、何番目かが合う', (o) => {
    const rows = rowsOf(o);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    rows.forEach((r, i) => {
      const beside = rows.filter((x) => x.parent === r.parent);
      expect([beside[r.position - 1], beside.length]).toEqual([r, r.size]);
      const parent = rows.findIndex((x) => x.id === r.parent);
      expect(parent).toBeLessThan(i);
      expect(rows[parent]?.level ?? 0).toBe(r.level - 1);
      if (parent >= 0) expect(rows[parent]?.open).toBe(true);
    });
  });
  prop.prop([input])('開いている行が、いつも1つ見つかる', (o) => {
    const rows = rowsOf(o);
    const id = currentRow(rows, o.project, o.task);
    expect(rows.find((r) => r.id === id)?.project).toBe(o.project);
  });
  prop.prop([input, fc.array(fc.constantFrom(...KEYS), { maxLength: 30 })])(
    'どうキーを押しても、見えている行の上にいる',
    (o, keys) => {
      const toggled = new Map(o.toggled);
      let at = o.projects[0]?.id ?? '';
      for (const key of keys) {
        const rows = rowsOf({ ...o, toggled });
        const row = rows.find((r) => r.id === at);
        expect(row).toBeDefined();
        const move = moveBy(rows, at, key);
        if (move !== null && 'toggle' in move) {
          expect(move.toggle).toBe(at);
          expect(row?.open).not.toBeNull();
          toggled.set(at, row?.open !== true);
        } else if (move !== null) at = move.focus;
      }
    },
  );
  prop.prop([input])('下へ押し続けると、すべての行を1回ずつ通る', (o) => {
    const rows = rowsOf(o);
    const seen: string[] = [];
    for (let at: string | null = rows[0]?.id ?? null; at !== null;) {
      seen.push(at);
      const move = moveBy(rows, at, 'ArrowDown');
      at = move !== null && 'focus' in move ? move.focus : null;
    }
    expect(seen).toEqual(rows.map((r) => r.id));
  });
});

const task = (id: string, state: TaskState, more: Partial<TreeTask> = {}): TreeTask => ({
  id,
  project: 'j1',
  title: id,
  since: '',
  state,
  checking: false,
  job: 'k1',
  place: '',
  ...more,
});
const one = (more: Partial<TreeInput>): Row[] =>
  rowsOf({
    projects: [
      {
        id: 'j1',
        name: '店',
        main: 'idle',
        jobs: [
          { id: 'k0', title: '前' },
          { id: 'k1', title: '今' },
        ],
      },
      { id: 'j2', name: '別', main: 'running' },
    ],
    tasks: [],
    turns: [],
    project: 'j1',
    task: null,
    toggled: new Map(),
    ...more,
  });
const brief = (r: Row): string => `${r.title}|${r.mark}|${r.text}|${String(r.open)}`;

describe('ツリーの見え方', () => {
  test('長い状態は、1行に収まる言葉にする', () => {
    const tasks = (['proposed', 'agree', 'unread', 'question'] as const).map((s) => task(s, s));
    expect(
      one({ tasks })
        .slice(2, 6)
        .map((r) => r.text),
    ).toEqual(['開始待ち', '承認待ち', '報告なし', '回答待ち']);
  });
  test('読み上げは、閉じた行では件数、開いた行ではその行だけの状態', () => {
    const tasks = [task('a', 'done'), task('b', 'done', { job: 'k0' }), task('c', 'done')];
    const turns = [{ project: 'j1', task: null, label: '質問' }];
    expect(one({ tasks, turns, task: 'c' }).map(spoken)).toEqual([
      '要確認',
      '',
      '完了',
      '完了',
      '完了',
      '応答中',
    ]);
    const shut = new Map([['j1', false]]);
    expect(one({ tasks: [task('a', 'running')], toggled: shut }).map(spoken)[0]).toBe('実行中');
    const deep = new Map([['j1/k1', false]]);
    const busy = [task('a', 'running'), task('b', 'check')];
    expect(one({ tasks: busy, toggled: deep }).map(brief)[1]).toBe('今|run||false');
  });
  test('同じ頭文字は、今の行の次から順に回る', () => {
    const tasks = [task('ab', 'running'), task('b', 'running'), task('ac', 'running')];
    const rows = one({ tasks });
    expect(moveBy(rows, 'ab', 'a')).toEqual({ focus: 'ac' });
    expect(moveBy(rows, 'ac', 'a')).toEqual({ focus: 'ab' });
    expect(moveBy(rows, 'j1', 'c')).toBeNull();
  });
  test('ほかのプロジェクトの閉じた行は、今の場所にしない', () => {
    const o = { tasks: [task('a', 'running')], task: 'a', project: 'j1' };
    const other = [task('z', 'running', { project: 'j2', job: 'x' })];
    const rows = one({ ...o, tasks: [...o.tasks, ...other], toggled: new Map([['j1', false]]) });
    expect(currentRow(rows, 'j1', 'a')).toBe('j1');
  });
  test('新しい依頼が上。終わったものは閉じ、分からないものは最後', () => {
    const tasks = [task('a', 'done', { job: 'k0' }), task('b', 'running'), task('c', 'done')];
    const { job: _, ...old } = task('古い', 'check');
    expect(one({ tasks: [...tasks, old] }).map(brief)).toEqual([
      '店|none||true',
      '今|none||true',
      'b|run|実行中|null',
      'c|done||null',
      '前|done||false',
      '以前の作業|none||true',
      '古い|none|確認待ち|null',
      '別|run|応答中|null',
    ]);
  });
  test('開いている作業を含む依頼は、終わっていても開く', () => {
    const o = { tasks: [task('a', 'done')], task: 'a' };
    expect(one(o).map(brief)[1]).toBe('今|none||true');
    expect(one({ ...o, project: 'j2' }).map(brief)[0]).toBe('店|none||false');
    const open = new Map([['j1', true]]);
    expect(one({ ...o, project: 'j2', toggled: open }).map(brief)[1]).toBe('今|done||false');
  });
  test('閉じた行は、待ちの数か、動いている印を出す', () => {
    const shut = new Map([['j1', false]]);
    const tasks = [task('a', 'running'), task('b', 'check')];
    const turns = [
      { project: 'j1', task: null, label: '質問' },
      { project: 'j1', task: 'b', label: '確認待ち' },
    ];
    expect(one({ tasks, toggled: shut }).map(brief)[0]).toBe('店|run||false');
    const [row] = one({ tasks, turns, toggled: shut });
    expect(row).toMatchObject({ mark: 'you', text: '2', count: 2 });
    expect(row === undefined ? '' : spoken(row)).toBe('2件の確認が必要');
    expect(one({ tasks, turns }).map(brief)[0]).toBe('店|you|要確認|true');
  });
  test('1つの作業に2つの待ちがあれば、数を添える。調べている間は確認中', () => {
    const wait = { project: 'j1', task: 'a', label: '許可待ち' };
    const turns = [wait, wait];
    const tasks = [task('a', 'running'), task('b', 'check', { checking: true })];
    expect(one({ tasks, turns }).map(brief).slice(2, 4)).toEqual([
      'a|you|許可待ち 2|null',
      'b|run|検査中|null',
    ]);
    expect(one({ tasks }).slice(2, 4).map(spoken)).toEqual(['実行中', '検査中']);
  });
  test('閉じた中の作業を開いている時は、見えている上の行を指す', () => {
    const tasks = [task('a', 'running')];
    const rows = one({ tasks, task: 'a', toggled: new Map([['j1/k1', false]]) });
    expect(currentRow(rows, 'j1', 'a')).toBe('j1/k1');
    expect(currentRow(rows, 'j1', null)).toBe('j1');
    expect(currentRow([], 'j9', 'a')).toBe('j9');
  });
  test.each([
    ['ArrowRight', 'j1', { focus: 'j1/k1' }],
    ['ArrowRight', 'a', null],
    ['ArrowRight', 'j2', null],
    ['ArrowLeft', 'a', { focus: 'j1/k1' }],
    ['ArrowLeft', 'j1/k1', { toggle: 'j1/k1' }],
    ['ArrowLeft', 'j2', null],
    ['ArrowUp', 'j1', null],
    ['ArrowUp', 'a', { focus: 'j1/k1' }],
    ['ArrowDown', 'j1/k1', { focus: 'a' }],
    ['ArrowDown', 'j2', null],
    ['別', 'j1', { focus: 'j2' }],
    ['F6', 'j1', null],
    ['Shift', 'j1', null],
    ['Home', 'a', { focus: 'j1' }],
    ['End', 'a', { focus: 'j2' }],
    ['A', 'j1', { focus: 'a' }],
    ['店', 'a', { focus: 'j1' }],
    ['店', 'j1', { focus: 'j1' }],
    [' ', 'j1', null],
    ['Tab', 'j1', null],
    ['ArrowDown', 'ない', null],
  ])('%s を %s で押す', (key, from, move) => {
    const rows = one({ tasks: [task('a', 'running')] });
    expect(moveBy(rows, from, key)).toEqual(move);
  });
});
