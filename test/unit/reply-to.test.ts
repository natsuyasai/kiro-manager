// 発言への返信の決まり。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  canReply,
  excerpt,
  messageTarget,
  packTarget,
  spotOf,
  turnTarget,
  unpackTarget,
} from '../../src/shared/reply-to.ts';
import { fromUser, isFromUser, MAX_QUOTE, quoted } from '../../src/server/agents/lead-prompts.ts';
import type { Message, ReplyTo, Turn } from '../../src/shared/types.ts';

const AT = '2026-12-28T01:00:00.000Z';
const message = (o: Partial<Message> = {}): Message => ({
  id: 'm1',
  project: 'j1',
  who: 'main',
  to: 'user',
  text: '返事です。',
  bad: '',
  at: AT,
  ...o,
});
const turn = (o: Partial<Turn> = {}): Turn => ({
  id: 'n1',
  project: 'j1',
  projectName: 'x',
  task: null,
  kind: 'plan',
  label: '計画の承認',
  title: '配送日',
  since: AT,
  ...o,
});
const whoOf = (who: string): string => messageTarget(message({ who }), []).to.who;
const to: ReplyTo = { id: 'm1', at: AT, who: 'main', text: '返事です。' };

describe('元の文の初め', () => {
  test.each([
    ['## 結果\n本文', '結果'],
    ['\n\n- **重要**: `npm test`', '重要: npm test'],
    ['1. 一つ目', '一つ目'],
    ['12) 番号', '番号'],
    ['> - 引用の中', '引用の中'],
    ['結果 - 1つ', '結果 - 1つ'],
    ['#タグ', '#タグ'],
    ['  \n続き  ', '続き'],
    ['`a` ', 'a'],
    ['----- \n続き', '続き'],
    ['--- 区切り ---', '--- 区切り ---'],
    [':--|--:\n値', '値'],
    ['長'.repeat(80), '長'.repeat(80)],
    ['長'.repeat(81), `${'長'.repeat(79)}…`],
    ['```ts\nconst a = 1;', 'const a = 1;'],
    ['|---|---|\n| 名前 | 値 |', '| 名前 | 値 |'],
    ['---\n続き', '続き'],
    ['```', '```'],
    ['C:\\work\\.kiro を見ました', 'C:\\work\\.kiro を見ました'],
  ])('%j', (text, want) => expect(excerpt(text)).toBe(want));
  prop.prop([fc.string({ unit: 'grapheme' })])('いつも、80文字までの1行になる', (text) => {
    const made = excerpt(text);
    expect(made).not.toContain('\n');
    expect(Array.from(made).length).toBeLessThanOrEqual(80);
  });
});

describe('返信先', () => {
  test('依頼の記録がなくても、作業の出来事なら、作業から依頼が分かる', () => {
    const tasks = [{ id: 't1', job: 'k2' }];
    expect(messageTarget(message({ who: 'manager', task: 't1' }), tasks)).toEqual({
      to: { ...to, who: 'manager' },
      job: 'k2',
    });
    expect(messageTarget(message({ job: 'k1', task: 't1' }), tasks).job).toBe('k1');
    expect(messageTarget(message(), tasks).job).toBeUndefined();
  });
  test('だれの発言かと、カードの種類が分かる', () => {
    expect(['user', 'main', 'manager'].map(whoOf)).toEqual(['user', 'main', 'manager']);
    expect(turnTarget(turn()).to.text).toBe('計画の承認: 配送日');
  });
  test('止まったメインセッションのカードだけは、返信できない', () => {
    expect(canReply(turn({ kind: 'main' }))).toBe(false);
    expect(canReply(turn())).toBe(true);
  });
  test('覚えておいた返信先を、同じ形で取り出せる', () => {
    const mine = messageTarget(message({ who: 'user' }), []);
    const record = messageTarget(message({ who: 'manager' }), []);
    for (const t of [turnTarget(turn({ job: 'k1' })), messageTarget(message(), []), mine, record])
      expect(unpackTarget(packTarget(t))).toEqual(t);
    expect(unpackTarget('')).toBeNull();
    expect(unpackTarget('m1\nx\nだれか\n\n')).toBeNull();
  });
  test('カードは、答え終わると、その記録の1行を指す', () => {
    const card = turnTarget(turn()).to;
    const record = message({ id: 'm9', asked: AT });
    expect(spotOf(card, [record], [turn()])).toEqual({ turn: 'n1' });
    expect(spotOf(card, [message(), record], [])).toEqual({ message: 'm9' });
    expect(spotOf(card, [message()], [])).toBeNull();
    expect(spotOf(to, [record, message()], [])).toEqual({ message: 'm1' });
    // カードと同じ時刻の別の記録を、発言の返信先にはしない
    expect(spotOf({ ...to, id: 'm0' }, [record], [turn()])).toBeNull();
  });
});

describe('Kiroに渡す引用', () => {
  prop.prop([fc.array(fc.constantFrom('利用者から:', '\n', '\r', '\u2028', 'はい', '）'))])(
    '中の文は、利用者の文やアプリの知らせの初めに見えない',
    (parts) => {
      const text = fromUser('はい', 'loose', null, quoted(to, '', parts.join('')));
      const [, , , , ...rest] = text.split(/[\n\r\u2028]/);
      expect(rest.slice(0, -1).every((l) => l.startsWith('> '))).toBe(true);
      expect(rest.at(-1)).toMatch(/^引用は、/);
    },
  );
  test('長い発言は、初めだけを渡し、省いたことを書く', () => {
    const text = quoted(to, '依頼 k1「配送日」（完了）の、', '長'.repeat(MAX_QUOTE + 5));
    expect(text).toContain('（長いため5文字を省略）');
    expect(text.length).toBeLessThan(MAX_QUOTE + 300);
    expect(text).toContain('依頼 k1「配送日」（完了）の、');
  });
  test('引用を付けても、利用者の文と分かる', () => {
    const text = fromUser('急ぎです', 'given', { id: 'k1', title: 'x' }, quoted(to, '', 'a'));
    expect(text.startsWith('利用者から（依頼 k1）:\n急ぎです\n\n（この文は、')).toBe(true);
    expect(isFromUser(text)).toBe(true);
    expect(fromUser('急ぎです', 'loose', null)).toBe('利用者から:\n急ぎです');
  });
});
