import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { currentRow, moveBy, rowsOf, spoken } from '../../src/shared/tree.ts';
import type { Row, TreeInput } from '../../src/shared/tree.ts';
import { needsUser, STATE_LABEL } from '../../src/shared/states.ts';
import type { TaskState, TreePlace, TreeTask } from '../../src/shared/types.ts';

const STATES = Object.keys(STATE_LABEL).filter((s) => s !== 'dropped') as TaskState[];

/** プロジェクトの中で開け閉めできる行の番号 */
const spaces = (p: string): string[] => [
  `${p}l0`,
  `${p}l1`,
  `${p}/gone`,
  `${p}/new/新0`,
  `${p}/new/新1`,
];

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
      for (let n = 0; n < p.waits; n++) turns.push({ project: id, task: null, label: '質問' });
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
        if (needsUser(one)) turns.push({ project: id, task: one.id, label: STATE_LABEL[t.state] });
        for (let a = 0; a < t.asking; a++)
          turns.push({ project: id, task: one.id, label: '許可待ち' });
      });
      for (let n = 0; n < p.places; n++)
        places.push({ id: `${id}l${n}`, project: id, name: `場${n}`, dir: '' });
      return { id, name: `企画${i}`, main: p.main };
    });
    const project = `j${o.open % projects.length}`;
    const mine = tasks.filter((t) => t.project === project);
    const ids = projects.flatMap((p) => [p.id, ...spaces(p.id).flatMap((k) => [k, `${k}/done`])]);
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
      for (const k of spaces(p.id)) all.set(k, true).set(`${k}/done`, true);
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
    { id: 'j1', name: '店', main: 'idle', jobs: [{ id: 'k1', title: '配送日の依頼' }] },
    { id: 'j2', name: '別', main: 'running' },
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
const by = (rows: readonly Row[], id: string): Row | undefined => rows.find((r) => r.id === id);

describe('ツリーの見え方', () => {
  test('プロジェクトの下に、メインセッション、ワークスペース、追加の行が並ぶ', () => {
    expect(one({}).map(brief)).toEqual([
      '店|none||true',
      'メインセッション|none||null',
      'web|none||null',
      'api|none||null',
      'ワークスペースを追加|none||null',
      '別|run||false',
    ]);
    expect(by(one({}), 'l1')?.place).toBe('C:\\web');
    expect(rowsOf(input1({ projects: [], places: [], project: '' }))).toEqual([]);
  });
  test('作業は、新しいものを上に、完了したものは下にたたむ', () => {
    const tasks = [task('a', 'done'), task('b', 'running'), task('c', 'done'), task('d', 'check')];
    expect(one({ tasks }).slice(2, 7).map(brief)).toEqual([
      'web|none||true',
      'd|none|確認待ち|null',
      'b|run|実行中|null',
      '完了した作業|done|2|false',
      'api|none||null',
    ]);
    // 選んでいる作業が中にあれば、開いておく
    expect(titles(one({ tasks, picked: 'a' })).slice(5, 8)).toEqual(['完了した作業', 'c', 'a']);
    // 完了していても、待ちがあるか検査中なら、たたまない
    const turns = [{ project: 'j1', task: 'a', label: '確認待ち' }];
    const more = [task('a', 'done'), task('c', 'done', { checking: true })];
    expect(titles(one({ tasks: more, turns }))).not.toContain('完了した作業');
  });
  test('許可前のフォルダは上に、外したワークスペースの作業は下にまとめる', () => {
    const tasks = [
      task('古い', 'done', { placeId: 'l9' }),
      task('案', 'proposed', { placeId: null, place: 'infra' }),
      task('案2', 'proposed', { placeId: null, place: '' }),
    ];
    expect(one({ tasks }).slice(2, 9).map(brief)).toEqual([
      'infra|none|許可前|true',
      '案|none|開始待ち|null',
      '新しいフォルダ|none|許可前|true',
      '案2|none|開始待ち|null',
      'web|none||null',
      'api|none||null',
      '以前のワークスペース|none||true',
    ]);
  });
  test('プロジェクトのフォルダの作業は、その名前の下に並ぶ', () => {
    const tasks = [task('手順書', 'running', { placeId: 'home-j1' })];
    const rows = one({ tasks });
    expect(rows.map((r) => r.title)).toContain('プロジェクトのフォルダ');
    expect(rows.map((r) => r.title)).not.toContain('以前のワークスペース');
  });
  test('長い状態は、1行に収まる言葉にする', () => {
    const states = ['question', 'unread', 'agree', 'proposed'] as const;
    const tasks = states.map((s) => task(s, s));
    expect(
      one({ tasks })
        .slice(3, 7)
        .map((r) => r.text),
    ).toEqual(['開始待ち', '承認待ち', '報告なし', '回答待ち']);
  });
  test('読み上げは、閉じた行では件数、開いた行ではその行だけの状態', () => {
    const tasks = [task('a', 'done'), task('b', 'running')];
    const turns = [{ project: 'j1', task: null, label: '質問' }];
    expect(one({ tasks, turns }).map(spoken)).toEqual([
      '',
      '要確認',
      '',
      '実行中',
      '1件',
      '',
      '',
      '実行中',
    ]);
    const shut = new Map([['l1', false]]);
    expect(one({ tasks, toggled: shut }).map(brief)[2]).toBe('web|run||false');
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
  });
  test('1つの作業に2つの待ちがあれば、数を添える。調べている間は検査中', () => {
    const wait = { project: 'j1', task: 'a', label: '許可待ち' };
    const tasks = [task('b', 'check', { checking: true }), task('a', 'running')];
    expect(
      one({ tasks, turns: [wait, wait] })
        .map(brief)
        .slice(3, 5),
    ).toEqual(['a|you|許可待ち 2|null', 'b|run|検査中|null']);
  });
  test('検索は、依頼の題名、ワークスペース、作業から探し、関係のない行を出さない', () => {
    const tasks = [
      task('項目を足す', 'done'),
      task('見出し', 'running', { job: 'x', placeId: 'l2' }),
    ];
    expect(titles(one({ tasks, find: '配送日' }))).toEqual([
      '店',
      'メインセッション',
      'web',
      '完了した作業',
      '項目を足す',
    ]);
    expect(titles(one({ tasks, find: 'API' }))).toEqual([
      '店',
      'メインセッション',
      'api',
      '見出し',
    ]);
    expect(one({ tasks, find: 'どこにもない' })).toEqual([]);
  });
  test('開いているものの行を指す。閉じた中なら、いちばん近い上の行', () => {
    const tasks = [task('z', 'running', { placeId: 'l2' }), task('a', 'done')];
    const at = (more: Partial<TreeInput>): string => {
      const o = input1({ tasks, ...more });
      return currentRow(rowsOf(o), o);
    };
    expect(at({})).toBe('j1/main');
    expect(at({ picked: 'l2' })).toBe('l2');
    expect(at({ picked: 'a' })).toBe('a');
    expect(at({ picked: 'a', toggled: new Map([['l1/done', false]]) })).toBe('l1/done');
    expect(at({ picked: 'a', toggled: new Map([['l1', false]]) })).toBe('l1');
    expect(at({ picked: 'z', toggled: new Map([['l1', false]]) })).toBe('z');
    expect(at({ picked: 'a', toggled: new Map([['j1', false]]) })).toBe('j1');
  });
  test('同じ頭文字は、今の行の次から順に回る', () => {
    const tasks = [task('xc', 'running'), task('b', 'running'), task('xb', 'running')];
    const rows = one({ tasks });
    expect(moveBy(rows, 'xb', 'x')).toEqual({ focus: 'xc' });
    expect(moveBy(rows, 'xc', 'x')).toEqual({ focus: 'xb' });
    expect(moveBy(rows, 'j1', 'q')).toBeNull();
  });
  test.each([
    ['ArrowRight', 'j1', { focus: 'j1/main' }],
    ['ArrowRight', 'l1', { focus: 't' }],
    ['ArrowRight', 't', null],
    ['ArrowRight', 'j2', { toggle: 'j2' }],
    ['ArrowLeft', 't', { focus: 'l1' }],
    ['ArrowLeft', 'l1', { toggle: 'l1' }],
    ['ArrowLeft', 'j1/main', { focus: 'j1' }],
    ['ArrowLeft', 'j2', null],
    ['ArrowUp', 'j1', null],
    ['ArrowUp', 't', { focus: 'l1' }],
    ['ArrowDown', 'l1', { focus: 't' }],
    ['ArrowDown', 'j2', null],
    ['別', 'j1', { focus: 'j2' }],
    ['F6', 'j1', null],
    ['Shift', 'j1', null],
    ['Home', 't', { focus: 'j1' }],
    ['End', 't', { focus: 'j2' }],
    ['T', 'j1', { focus: 't' }],
    ['店', 'j1', { focus: 'j1' }],
    [' ', 'j1', null],
    ['Tab', 'j1', null],
    ['ArrowDown', 'ない', null],
  ])('%s を %s で押す', (key, from, move) => {
    const rows = one({ tasks: [task('t', 'running')] });
    expect(moveBy(rows, from, key)).toEqual(move);
  });
});
