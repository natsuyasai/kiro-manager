// 相談のKiroが返した案の読み取り。1つでも決まりに合わなければ、全体を使わない
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { readAdvice } from '../../src/server/agents/advice-prompts.ts';
import { KIND_LIST, KINDS, RANGES } from '../../src/shared/range.ts';

const reply = (json: object): string =>
  `考え方です。\n\n\`\`\`advice\n${JSON.stringify({ v: 1, key: 'k', ...json })}\n\`\`\``;
const { range } = RANGES.work;
const read = (json: object) => readAdvice(reply(json), 'k');

describe('相談の案', () => {
  test('範囲とルールを読む', () => {
    const rules = [{ effect: 'allow', commands: ['make *'] }];
    expect(read({ range, rules })).toEqual({
      ok: true,
      body: '考え方です。',
      plan: {
        range,
        rules: [{ capability: 'shell', effect: 'allow', match: ['make *'], exclude: [] }],
      },
    });
  });
  test('聞き返した時は、案がない', () => {
    expect(read({ range: null })).toMatchObject({ ok: true, plan: null });
  });
  test.each([
    ['ルールの項目が多い', { range, rules: [{ effect: 'deny', commands: ['x'], sure: true }] }],
    ['知らない効果', { range, rules: [{ effect: 'always', commands: ['x'] }] }],
    ['コマンドがない', { range, rules: [{ effect: 'deny', commands: [] }] }],
    ['文でないコマンド', { range, rules: [{ effect: 'deny', commands: ['x', 1] }] }],
    ['何にでも合う許可', { range, rules: [{ effect: 'allow', commands: ['x', ' * '] }] }],
    ['どの名前にも合う許可', { range, rules: [{ effect: 'allow', commands: ['*sh -c *'] }] }],
    ['一覧でないルール', { range, rules: 'git *' }],
    ['範囲がない', { rules: [] }],
  ])('読まない: %s', (_name, json) => {
    expect(read(json).ok).toBe(false);
  });
  test('合言葉が違えば読まない', () => {
    expect(readAdvice(reply({ range, rules: [] }), 'other').ok).toBe(false);
  });
  prop.prop([fc.constantFrom(...KIND_LIST), fc.constantFrom('allow', 'ask', 'deny', 'yes', '')])(
    '選べない値が1つでもあれば読まない',
    (kind, effect) => {
      const can = KINDS[kind].can.some((c) => c === effect);
      expect(read({ range: { ...range, [kind]: effect }, rules: [] }).ok).toBe(can);
    },
  );
});
