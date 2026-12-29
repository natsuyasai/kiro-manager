import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { currentRow, moveBy, rowsOf, spoken } from '../../src/shared/tree.ts';
import type { Row, TreeInput } from '../../src/shared/tree.ts';
import { needsUser, STATE_LABEL } from '../../src/shared/states.ts';
import type { TaskState, TreePlace, TreeTask } from '../../src/shared/types.ts';

const STATES = Object.keys(STATE_LABEL).filter((s) => s !== 'dropped') as TaskState[];

/** このアプリが送る形に合わせて、作業と待ちの組を作る */
const input: fc.Arbitrary<TreeInput> = fc
  .record({
    projects: fc.array(
      fc.record({
        main: fc.constantFrom('idle', 'running', 'stopped'),
        places: fc.integer({ min: 0, max: 2 }),
        tasks: fc.array(
          fc.record({
            state: fc.constantFrom(...STATES),
            checking: fc.boolean(),
            asking: fc.integer({ min: 0, max: 2 }),
            // 2は外したワークスペース、nullはまだ許可していないフォルダ
            place: fc.constantFrom(0, 1, 2, null),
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
    const places: TreePlace[] = [];
    const turns: TreeInput['turns'][number][] = [];
    const projects = o.projects.map((p, i) => {
      const id = `j${i}`;
      for (let n = 0; n < p.waits; n++) turns.push({ project: id, task: null });
      p.tasks.forEach((t, n) => {
        const one = {
          id: `${id}t${n}`,
          project: id,
          title: `作業${n}`,
          state: t.state,
          checking: t.checking,
          since: '',
          place: t.place === null ? `新${n % 2}` : `場${t.place}`,
          placeId: t.place === null ? null : `${id}l${t.place}`,
        };
        tasks.push(one);
        if (needsUser(one)) turns.push({ project: id, task: one.id });
        for (let a = 0; a < t.asking; a++) turns.push({ project: id, task: one.id });
      });
      for (let n = 0; n < p.places; n++)
        places.push({ id: `${id}l${n}`, project: id, name: `場${n}`, dir: '' });
      return { id, name: `企画${i}`, main: p.main, fresh: 0 };
    });
    const project = `j${o.open % projects.length}`;
    const mine = tasks.filter((t) => t.project === project);
    const ids = projects.map((p) => p.id);
    return {
      projects,
      places,
      tasks,
      turns,
      project,
      picked: mine[o.pick % (mine.length + 1)]?.id ?? null,
      toggled: new Map(o.toggled.map(([n, open]) => [ids[n % ids.length] ?? '', open])),
    };
  });

const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', '作', 'x'];

describe('横のツリー', () => {
  prop.prop([input])('開け閉めにかかわらず、見えている待ちの数の合計は変わらない', (o) => {
    const sum = rowsOf(o).reduce((n, r) => n + r.count, 0);
    expect(sum).toBe(o.turns.length);
  });
  prop.prop([input])('印はプロジェクトの行だけに付き、言葉でも伝わる', (o) => {
    for (const r of rowsOf(o)) {
      expect(r.mark === 'you').toBe(r.count > 0);
      if (r.kind !== 'project') expect(r.mark).toBe('none');
      if (r.mark !== 'none') expect(spoken(r)).not.toBe('');
    }
  });
  prop.prop([input])('作業は、どう開いても行にならない', (o) => {
    const open = new Map(o.projects.map((p) => [p.id, true]));
    const rows = rowsOf({ ...o, toggled: open });
    expect(rows.filter((r) => o.tasks.some((t) => t.id === r.id))).toEqual([]);
    expect(rows).toHaveLength(o.projects.length * 3 + o.places.length);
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
    const id = currentRow(rows, o);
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
  place: 'web',
  placeId: 'l1',
  ...more,
});
const input1 = (more: Partial<TreeInput>): TreeInput => ({
  projects: [
    { id: 'j1', name: '店', main: 'idle', fresh: 0, jobs: [{ id: 'k1', title: '配送日の依頼' }] },
    { id: 'j2', name: '別', main: 'running', fresh: 0 },
  ],
  places: [
    { id: 'l1', project: 'j1', name: 'web', dir: 'C:\\web' },
    { id: 'l2', project: 'j1', name: 'api', dir: 'D:\\api' },
  ],
  tasks: [],
  turns: [],
  project: 'j1',
  picked: null,
  toggled: new Map(),
  ...more,
});
const one = (more: Partial<TreeInput>): Row[] => rowsOf(input1(more));
const brief = (r: Row): string => `${r.title}|${r.mark}|${r.text}|${String(r.open)}`;
const titles = (rows: readonly Row[]): string[] => rows.map((r) => r.title);
const top = (more: Partial<TreeInput>): Row => {
  const [row] = one(more);
  if (row === undefined) throw new Error('行がない');
  return row;
};

describe('ツリーの見え方', () => {
  test('プロジェクトの下に、メインセッション、ワークスペース、追加の行が並ぶ', () => {
    const tasks = [task('a', 'done'), task('b', 'proposed', { placeId: null, place: 'infra' })];
    expect(one({ tasks }).map(brief)).toEqual([
      '店|none||true',
      'メインセッション|none||null',
      'web|none||null',
      'api|none||null',
      'ワークスペースを追加|none||null',
      '別|run||false',
    ]);
    expect(one({}).find((r) => r.id === 'l1')?.place).toBe('C:\\web');
    expect(rowsOf(input1({ projects: [], places: [], project: '' }))).toEqual([]);
  });
  test('プロジェクトの行は、確認の数、実行中、新しい報告の順に、1つだけ伝える', () => {
    const wait = { project: 'j1', task: null };
    const told = { ...wait, calm: true as const };
    const tasks = [task('a', 'running')];
    const line = (more: Partial<TreeInput>): string[] => [brief(top(more)), spoken(top(more))];
    const all = [wait, { ...wait, task: 'a' }, told];
    expect(line({ tasks, turns: all })).toEqual(['店|you|2|true', '2件の確認が必要']);
    expect(line({ tasks, turns: [told] })).toEqual(['店|run||true', '実行中']);
    expect(line({ turns: [told] })).toEqual(['店|done|新しい報告|true', '新しい報告']);
    // 作業のマージ待ちは、新しい報告ではない
    expect(line({ turns: [{ ...told, task: 'a' }] })).toEqual(['店|none||true', '']);
    // 閉じても変わらない
    const shut = new Map([['j1', false]]);
    expect(brief(top({ tasks, turns: all, toggled: shut }))).toBe('店|you|2|false');
  });
  test('検査中と、メインセッションが確認している作業も、実行中に数える', () => {
    expect(top({ tasks: [task('a', 'check', { checking: true })] }).mark).toBe('run');
    expect(top({ tasks: [task('a', 'check', { led: true })] }).mark).toBe('run');
    expect(top({ tasks: [task('a', 'queued')] }).mark).toBe('none');
  });
  test('検索は、依頼と作業からも探し、あるプロジェクトに数を添える', () => {
    const tasks = [
      task('項目を足す', 'done'),
      task('列を足す', 'done'),
      task('見出し', 'running', { job: 'x', placeId: 'l2', place: 'api' }),
    ];
    const found = (find: string): string[] =>
      one({ tasks, find }).map((r) => [r.title, r.text].filter(Boolean).join(' '));
    // 1つの依頼の作業は、右の一覧と同じに、まとめて1件と数える
    expect(found('足す')).toEqual(['店 一致 1件', 'メインセッション']);
    expect(found('配送日')).toEqual(['店 一致 1件', 'メインセッション']);
    expect(found('API')).toEqual(['店 一致 1件', 'メインセッション', 'api']);
    expect(found('どこにもない')).toEqual([]);
    expect(spoken(top({ tasks, find: '見出し' }))).toBe('一致 1件、実行中');
    // まだ何も始まっていない、会話だけの依頼は、右の一覧にもない
    expect(one({ find: '配送日' })).toEqual([]);
    expect(
      titles(one({ find: '配送日', turns: [{ project: 'j1', task: null, job: 'k1' }] })),
    ).toEqual(['店', 'メインセッション']);
    // プロジェクトの名前に合えば、中のワークスペースもすべて出す
    expect(found('店')).toEqual(['店', 'メインセッション', 'web', 'api']);
  });
  test('開いているものの行を指す。作業なら、そのワークスペースの行', () => {
    const tasks = [
      task('z', 'running', { placeId: 'l2' }),
      task('n', 'proposed', { placeId: null }),
    ];
    const at = (more: Partial<TreeInput>): string => {
      const o = input1({ tasks, ...more });
      return currentRow(rowsOf(o), o);
    };
    expect(at({})).toBe('j1/main');
    expect(at({ picked: 'l2' })).toBe('l2');
    expect(at({ picked: 'z' })).toBe('l2');
    expect(at({ picked: 'n' })).toBe('j1/main');
    expect(at({ picked: 'z', toggled: new Map([['j1', false]]) })).toBe('j1');
    // 検索で見えなくなっていても、Tabで入れる行を残す
    expect(at({ picked: 'z', find: '別' })).toBe('j2');
  });
  test.each([
    ['ArrowRight', 'j1', { focus: 'j1/main' }],
    ['ArrowRight', 'l1', null],
    ['ArrowRight', 'j2', { toggle: 'j2' }],
    ['ArrowLeft', 'l1', { focus: 'j1' }],
    ['ArrowLeft', 'j1', { toggle: 'j1' }],
    ['ArrowLeft', 'j2', null],
    ['ArrowUp', 'j1', null],
    ['ArrowUp', 'l2', { focus: 'l1' }],
    ['ArrowDown', 'l1', { focus: 'l2' }],
    ['ArrowDown', 'j2', null],
    ['別', 'j1', { focus: 'j2' }],
    ['F6', 'j1', null],
    ['Shift', 'j1', null],
    ['Home', 'l2', { focus: 'j1' }],
    ['End', 'l1', { focus: 'j2' }],
    ['A', 'j1', { focus: 'l2' }],
    ['店', 'j1', { focus: 'j1' }],
    [' ', 'j1', null],
    ['Tab', 'j1', null],
    ['ArrowDown', 'ない', null],
  ])('%s を %s で押す', (key, from, move) => {
    expect(moveBy(one({}), from, key)).toEqual(move);
  });
});
