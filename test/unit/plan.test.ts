// 計画の決まり。承諾と読む文を広げすぎないことと、手順の状態の見せ方。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  countText,
  isGoing,
  isGoOn,
  isYes,
  STEP_LABEL,
  stepMark,
  stepsOver,
  turnsFor,
} from '../../src/shared/plan.ts';
import type { StepMark } from '../../src/shared/plan.ts';
import { STATE_LABEL } from '../../src/shared/states.ts';
import type { LeadStep, TaskState } from '../../src/shared/types.ts';

const YES = ['はい', 'OK', 'ｏｋ', 'はい。', ' この計画で進めてください！ ', '承認します'];
const STEP: Omit<LeadStep, 'task'> = {
  id: 's1',
  place: 'l1',
  look: null,
  kind: 'work',
  title: '',
  what: '',
};
const GO_ON = ['再開', '続けてください。', '続きから再開'];

describe('計画への返事', () => {
  test.each(YES)('承諾と読む: %j', (text) => {
    expect(isYes(text)).toBe(true);
    expect(isGoOn(text)).toBe(false);
  });
  test.each(GO_ON)('再開と読む: %j', (text) => {
    expect(isGoOn(text)).toBe(true);
    expect(isYes(text)).toBe(false);
  });
  test.each([
    '',
    'いいです',
    'いいえ',
    'はい、でも画面は後で',
    'はい？',
    '進めないで',
    '承認しません',
    'まだ進めて',
    'okではない',
    '「はい」',
    'はい\nはい',
  ])('承諾とは読まない: %j', (text) => {
    expect(isYes(text) || isGoOn(text)).toBe(false);
  });
  prop.prop([
    fc.constantFrom(...YES, ...GO_ON),
    fc.string({ minLength: 1, maxLength: 12, unit: 'grapheme' }),
    fc.boolean(),
  ])('何か1語でも足してあれば、アプリは決めずにメインセッションへ渡す', (word, more, front) => {
    fc.pre(/[\p{L}\p{N}？?]/u.test(more));
    const text = front ? `${more} ${word}` : `${word} ${more}`;
    expect(isYes(text) || isGoOn(text)).toBe(false);
  });
});

const states = Object.keys(STATE_LABEL) as TaskState[];
const step = { task: 't1' };
const mark = (
  state: TaskState,
  o: Partial<Parameters<typeof stepMark>[1][number]> = {},
): StepMark => stepMark(step, [{ id: 't1', state, checking: false, led: true, ...o }]);

describe('手順の状態', () => {
  test('始めていない手順は、開始前', () => {
    expect(stepMark({ task: null }, [])).toBe('wait');
    // 計画と一緒に止めた分と、途中で止まった分は、別のもの
    expect(mark('stopped', { paused: true })).toBe('rest');
    expect(mark('stopped')).toBe('you');
    expect(stepMark(step, [])).toBe('wait');
    expect(mark('queued')).toBe('wait');
  });
  test('任せた作業は、メインセッションの番と、利用者の番を分けて見せる', () => {
    expect(mark('question')).toBe('main');
    expect(mark('question', { led: false })).toBe('you');
    expect(mark('running', { asking: true })).toBe('you');
    // ワークフローの計画と、止まった作業は、任せていても利用者が決める
    expect(mark('plan')).toBe('you');
    expect(mark('stopped')).toBe('you');
    expect(mark('check', { checking: true })).toBe('run');
    expect(mark('check', { next: '続き' })).toBe('wait');
    expect([mark('ready'), mark('done'), mark('dropped')]).toEqual(['merge', 'done', 'off']);
  });
  test('どの状態にも、画面に出す言葉がある', () => {
    for (const s of states) expect(STEP_LABEL[mark(s)]).not.toBe('');
    expect(new Set(Object.values(STEP_LABEL)).size).toBe(Object.keys(STEP_LABEL).length);
  });
  prop.prop([fc.array(fc.constantFrom(...states))])(
    '終わった数は、手順の数を超えず、待っている手順を含めない',
    (all) => {
      const tasks = all.map((state, i) => ({ id: `t${i}`, state, checking: false }));
      const plan = { steps: tasks.map((t) => ({ ...STEP, task: t.id })) };
      const over = all.filter((s) => s === 'done' || s === 'ready' || s === 'dropped').length;
      expect(stepsOver(plan, tasks)).toEqual({ all: all.length, over });
      expect(countText({ all: all.length, over })).toBe(`${all.length}件中${over}件が終わりました`);
    },
  );
  test('進めている間の計画', () => {
    expect(isGoing({ state: 'active' }) && isGoing({ state: 'paused' })).toBe(true);
    for (const state of ['proposed', 'done', 'over'] as const)
      expect(isGoing({ state })).toBe(false);
  });
  prop.prop([fc.nat(30)])('続けて動ける回数には、いつも上限があり、手順が多いほど増える', (n) => {
    expect(turnsFor(n)).toBeGreaterThan(0);
    expect(turnsFor(n + 1)).toBeGreaterThan(turnsFor(n));
    expect(Number.isFinite(turnsFor(n))).toBe(true);
  });
});
