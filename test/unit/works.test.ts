import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { STATE_LABEL } from '../../src/shared/states.ts';
import type { Plan, TaskState, TaskView, Turn, View } from '../../src/shared/types.ts';
import {
  detailed,
  factsOf,
  grouped,
  progressOf,
  sought,
  worksOf,
} from '../../src/ui/common/works.ts';
import type { Work } from '../../src/ui/common/works.ts';
import { check, place, plainPlace, project, task, turn, view } from '../support/fixtures.tsx';

const STATES = Object.keys(STATE_LABEL) as TaskState[];
const jobs = [
  { id: 'k1', title: '配送日を足す' },
  { id: 'k2', title: '在庫を調べる', over: '2026-01-02T00:00:00Z' },
  { id: 'k3', title: 'こんにちは' },
  { id: 'k4', title: 'READMEを直す', direct: true },
];
const p = project({ jobs });
const shape = (tasks: TaskView[], o: Partial<View> = {}): View =>
  view({ projects: [p], tasks, places: [place(), plainPlace()], ...o });
const step = (id: string, of: string | null): Plan['steps'][number] => ({
  id,
  place: 'l1',
  look: null,
  kind: 'work',
  title: id,
  what: '',
  task: of,
});
const plan = (o: Partial<Plan> = {}): Plan => ({
  id: 'n1',
  project: 'j1',
  job: 'k1',
  goal: '配送日を足す',
  steps: [step('s1', 'a'), step('s2', 'b'), step('s3', null)],
  state: 'active',
  adds: null,
  pause: null,
  used: 0,
  max: 10,
  since: '2026-01-01T00:00:00Z',
  at: '2026-01-01T00:00:00Z',
  ...o,
});
const names = (all: readonly Work[]): string[] => all.map((w) => w.title);

describe('右の一覧に並べるもの', () => {
  const some = fc.array(
    fc.record({
      state: fc.constantFrom(...STATES),
      checking: fc.boolean(),
      asking: fc.boolean(),
      job: fc.constantFrom('k1', 'k2', 'k3', 'k4', '昔', undefined),
    }),
    { maxLength: 10 },
  );
  prop.prop([some])('中止していない作業は、必ず1回だけ、どれか1つのまとまりに出る', (list) => {
    const tasks = list.map(({ job, ...t }, i) =>
      task({ ...t, id: `t${i}`, ...(job === undefined ? {} : { job }) }),
    );
    const works = worksOf(shape(tasks), p);
    const groups = grouped(works);
    const all = Object.values(groups).flat();
    expect(all).toHaveLength(works.length);
    expect(all.flatMap((w) => w.tasks.map((t) => t.id)).toSorted()).toEqual(
      tasks
        .filter((t) => t.state !== 'dropped')
        .map((t) => t.id)
        .toSorted(),
    );
    // 許可を待つ作業を、終わったものに混ぜない
    for (const w of [...groups.done, ...groups.merge])
      if (w.job === undefined) expect(w.tasks.some((t) => t.asking)).toBe(false);
  });
  test('会話だけの依頼は出さず、作業がなくても、完了を報告した依頼は出す', () => {
    expect(names(worksOf(shape([]), p))).toEqual(['在庫を調べる']);
    expect(detailed(shape([]), p, 'k2')).toBe(true);
    expect(detailed(shape([]), p, 'k3')).toBe(false);
  });
  test('作業をすべて中止した依頼は、完了に見せない', () => {
    const off = task({ id: 'a', job: 'k1', state: 'dropped' });
    expect(names(worksOf(shape([off]), p))).toEqual(['在庫を調べる']);
  });
  test('メインセッションを通さない作業と、依頼の記録がない作業は、1つで1件にする', () => {
    const tasks = [
      task({ id: 'a', job: 'k4', title: '直接' }),
      task({ id: 'b', job: '昔', title: '古い', state: 'done' }),
      task({ id: 'c', title: '止まった', state: 'stopped' }),
      task({ id: 'd', title: 'マージ', state: 'ready' }),
      task({ id: 'e', title: '待つ', state: 'queued' }),
    ];
    const { you, run, merge, done } = grouped(worksOf(shape(tasks), p));
    expect([you, run, merge, done].map(names)).toEqual([
      ['止まった'],
      ['直接', '待つ'],
      ['マージ'],
      ['古い', '在庫を調べる'],
    ]);
  });
  test('依頼ごとに、待っている確認を持つ。作業の確認は、作業の行に任せる', () => {
    const base: Partial<Turn> = { job: 'k1', task: null };
    const turns = [
      turn({ ...base, id: 'q' }),
      turn({ ...base, id: 'f', kind: 'finish', calm: true }),
      turn({ ...base, id: 'm', task: 'a', calm: true }),
      turn({ ...base, id: 'w', task: 'a' }),
      turn({ ...base, id: 'x', job: 'k2' }),
    ];
    const [first] = worksOf(shape([task({ id: 'a', job: 'k1' })], { turns }), p);
    expect(first?.turns.map((t) => t.id)).toEqual(['q', 'f']);
    expect(first?.state).toBe('you');
  });
  test('終わったものは、新しい順に並べる', () => {
    const tasks = [
      task({ id: 'a', title: '古い', state: 'done', since: '2026-01-01T00:00:00Z' }),
      task({ id: 'b', title: '新しい', state: 'done', since: '2026-01-03T00:00:00Z' }),
    ];
    expect(names(grouped(worksOf(shape(tasks), p)).done)).toEqual([
      '新しい',
      '在庫を調べる',
      '古い',
    ]);
  });
});

describe('進み具合', () => {
  test('数は、計画の手順からだけ出す。計画がなければ、数を作らない', () => {
    const tasks = [
      task({ id: 'a', job: 'k1', state: 'done' }),
      task({ id: 'b', job: 'k1', state: 'running' }),
    ];
    const planned = shape(tasks, { plans: [plan()] });
    const [first] = worksOf(planned, p);
    expect(first === undefined ? null : progressOf(first, planned)).toEqual({ all: 3, over: 1 });
    const bare = shape(tasks);
    const [other] = worksOf(bare, p);
    expect(other === undefined ? undefined : progressOf(other, bare)).toBeNull();
  });
  test('変わったファイルとテストを短く書く。元に戻した分は数えない', () => {
    const made = check();
    const undone = check({ files: made.files.map((f) => ({ ...f, undone: true })), test: null });
    expect(factsOf([task({ check: made })])).toBe('変更 1ファイル・テスト合格');
    expect(factsOf([task({ check: undone }), task()])).toBe('');
    const bad = check({ test: { ok: false, out: '', cmd: '', ms: 1 } });
    expect(factsOf([task({ check: made }), task({ check: bad })])).toBe(
      '変更 2ファイル・テスト不合格',
    );
  });
});

describe('一覧の検索', () => {
  test('依頼の題名、作業の題名、ワークスペースの名前から探す', () => {
    const v = shape([
      task({ id: 'a', job: 'k1', title: '項目' }),
      task({ id: 'b', title: '議事録', place: 'l2' }),
    ]);
    const found = (word: string): string[] => names(sought(worksOf(v, p), word, v));
    expect(found('配送日')).toEqual(['配送日を足す']);
    expect(found(' 項目 ')).toEqual(['配送日を足す']);
    expect(found('BACKEND')).toEqual(['配送日を足す']);
    expect(found('打ち合わせ')).toEqual(['議事録']);
    expect(found('ない言葉')).toEqual([]);
  });
});
