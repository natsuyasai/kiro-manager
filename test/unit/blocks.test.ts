import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  again,
  isFullPath,
  managerRule,
  readManager,
  readReport,
  reportRule,
} from '../../src/server/kiro/blocks.ts';
import type { Known } from '../../src/server/kiro/blocks.ts';
import { plain } from './arbitraries.ts';

const F = '```';
const wrap = (name: string, body: unknown): string =>
  `${F}${name}\n${typeof body === 'string' ? body : JSON.stringify(body)}\n${F}`;
const known: Known = { places: ['backend'], open: ['t1'], closed: ['t2'] };
const report = { v: 1, key: 'k', status: 'done', summary: '終わり' };
const start = {
  type: 'start',
  place: 'backend',
  kind: 'work',
  title: '題',
  goal: 'すること',
  done: '条件',
};
const manager = (...actions: unknown[]): string => wrap('manager', { v: 1, key: 'k', actions });

const flowOf = (more: object): unknown => {
  const r = readManager(manager({ ...start, ...more }), 'k', known);
  return r.ok && r.actions[0]?.type === 'start' ? r.actions[0].flow : null;
};

describe('報告の枠', () => {
  prop.prop([plain, plain, fc.constantFrom('done', 'blocked')])(
    '本文に何が書いてあっても、最後の枠を読む',
    (body, summary, status) => {
      const r = readReport(
        `${body}\n${wrap('report', { v: 1, key: 'k', status, summary })}\n`,
        'k',
      );
      expect(r).toEqual({
        ok: true,
        body: body.trim(),
        report: { status, summary, question: '', options: [] },
      });
    },
  );
  prop.prop([plain, fc.string()])('合言葉が違えば読まない', (summary, key) => {
    fc.pre(key !== 'k');
    const r = readReport(wrap('report', { v: 1, key, status: 'done', summary }), 'k');
    expect(r).toMatchObject({ ok: false, why: '合言葉が違う' });
  });
  prop.prop([fc.string()])('どんな文でも、落ちずに答える', (s) => {
    expect(readReport(s, 'k').ok).toBe(false);
    expect(readReport(wrap('report', s), 'k').ok).toBe(false);
  });
  test('サンプルを写した後の、本当の枠を読む', () => {
    const r = readReport(`${reportRule('古い')}\n${wrap('report', report)}`, 'k');
    expect(r).toMatchObject({ ok: true, report: { summary: '終わり' } });
  });
  test('Windowsの改行でも読む', () => {
    expect(readReport(wrap('report', report).replaceAll('\n', '\r\n'), 'k').ok).toBe(true);
  });
  test.each([
    ['', '枠がない', []],
    ['文字化け\uFFFD', '文字化けしている', []],
    [wrap('report', '{"v":1,'), 'JSONが壊れている', []],
    [wrap('report', '[1]'), '合言葉が違う', []],
    [wrap('report', 'null'), '合言葉が違う', []],
    [wrap('report', { ...report, v: 2 }), '項目が足りない', ['v']],
    [wrap('report', { ...report, status: 'ok' }), '項目が足りない', ['status']],
    [wrap('report', { ...report, summary: ' ' }), '項目が足りない', ['summary']],
    [wrap('report', { ...report, status: 'question' }), '項目が足りない', ['question']],
  ])('%j は読まずに理由を返す', (text, why, miss) => {
    expect(readReport(text, 'k')).toEqual({ ok: false, why, miss });
  });
  test('質問と選択肢。空の選択肢は捨て、6つまで', () => {
    const options = ['a', '', 3, 'b', 'c', 'd', 'e', 'f', 'g'];
    const r = readReport(
      wrap('report', { ...report, status: 'question', question: 'どれ？', options }),
      'k',
    );
    expect(r).toMatchObject({
      report: { status: 'question', question: 'どれ？', options: ['a', 'b', 'c', 'd', 'e', 'f'] },
    });
  });
});

describe('メインセッションの枠', () => {
  test('4種類の頼みを読む', () => {
    const others = [
      { type: 'send', task: 't1', text: '答え' },
      { type: 'ask_user', question: 'どちら？', options: ['a'] },
      { type: 'finish', summary: '済み' },
    ];
    const first = { ...start, continue: 't2' };
    const r = readManager(`本文\n${manager(first, ...others)}`, 'k', known);
    expect(r).toEqual({
      ok: true,
      body: '本文',
      actions: [{ ...start, after: 't2', flow: false }, ...others],
    });
  });
  test.each([
    ['work', 'work'],
    ['agree', 'agree'],
    ['research', 'research'],
    ['ほか', 'work'],
    [undefined, 'work'],
  ])('種類 %s は %s', (kind, expected) => {
    expect(readManager(manager({ ...start, kind }), 'k', known)).toMatchObject({
      actions: [{ kind: expected, after: null, flow: false }],
    });
  });
  test('ワークフローは、頼まれた作業だけで使う。共通仕様を決める作業では使わない', () => {
    expect(flowOf({ workflow: true })).toBe(true);
    expect(flowOf({ workflow: 'true' })).toBe(false);
    expect(flowOf({ workflow: true, kind: 'agree' })).toBe(false);
  });
  test.each([
    [{ ...start, place: '知らない名前' }, 'actions[0].place'],
    [{ ...start, place: '' }, 'actions[0].place'],
    [{ ...start, title: '' }, 'actions[0].title'],
    [{ ...start, goal: 3 }, 'actions[0].goal'],
    [{ ...start, done: null }, 'actions[0].done'],
    [{ ...start, continue: 't1' }, 'actions[0].continue'],
    [{ type: 'send', task: 't9', text: 'x' }, 'actions[0].task'],
    [{ type: 'send', task: 't2', text: 'x' }, 'actions[0].task'],
    [{ type: 'send', task: 't1' }, 'actions[0].text'],
    [{ type: 'ask_user' }, 'actions[0].question'],
    [{ type: 'finish' }, 'actions[0].summary'],
    [{ type: 'delete' }, 'actions[0].type'],
    ['文', 'actions[0].type'],
  ])('%j は、黙って捨てずに誤りとして返す', (action, miss) => {
    expect(readManager(manager(action), 'k', known)).toEqual({
      ok: false,
      why: '項目が足りない',
      miss: [miss],
    });
  });
  test('頼みがなくても読む。一覧がなければ誤り', () => {
    expect(readManager(manager(), 'k', known)).toMatchObject({ ok: true, actions: [] });
    const none = readManager(wrap('manager', { v: 3, key: 'k' }), 'k', known);
    expect(none).toEqual({ ok: false, why: '項目が足りない', miss: ['v', 'actions'] });
    expect(readManager(wrap('manager', { v: 3, key: 'k', actions: [] }), 'k', known)).toMatchObject(
      {
        ok: false,
        miss: ['v'],
      },
    );
  });
  test('1回に受け取るのは10件まで。題名は120文字まで', () => {
    const many = Array.from({ length: 12 }, () => ({ type: 'finish', summary: 'x' }));
    const r = readManager(manager(...many), 'k', known);
    expect(r.ok && r.actions.length).toBe(10);
    const long = readManager(manager({ ...start, title: 'あ'.repeat(200) }), 'k', known);
    expect(long).toMatchObject({ actions: [{ title: 'あ'.repeat(120) }] });
  });
  test('サンプルの枠は、書き方どおりに読める', () => {
    const sample = managerRule('k')
      .replace('ワークスペースの名前か、C:/から始まるフォルダ', 'C:/work/api')
      .replace('作業の番号（t1など）', 't1');
    expect(readManager(sample, 'k', known)).toMatchObject({ ok: true });
  });
});

test.each([
  ['C:\\work\\api', true],
  ['c:/work/資料', true],
  ['/home/a', true],
  ['\\\\server\\share', true],
  ['work/api', false],
  ['./api', false],
  ['C:api', false],
  ['backend', false],
  ['', false],
])('省略のない場所: %s は %s', (p, expected) => {
  expect(isFullPath(p)).toBe(expected);
});

test('聞き直しの文に、理由と足りない項目を書く', () => {
  const rule = '（書き方）';
  expect(again({ ok: false, why: '枠がない', miss: [] }, rule)).toContain('理由: 枠がない。');
  const text = again({ ok: false, why: '項目が足りない', miss: ['v', 'key'] }, rule);
  expect(text).toContain('項目が足りない（"v"、"key" がない');
  expect(text.endsWith(rule)).toBe(true);
});
