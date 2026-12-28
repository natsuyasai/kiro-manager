// コンテキスト使用量の見せ方。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { Agent, creditsIn, Session } from '../../src/server/kiro/acp.ts';
import {
  chatNote,
  creditText,
  filledText,
  follow,
  FULL,
  totalCredits,
} from '../../src/shared/usage.ts';

const usage = (usagePercentage: unknown): object => ({
  sessionUpdate: 'session_info_update',
  _meta: { kiro: { kind: 'context_usage', usagePercentage } },
});
const session = (): Session =>
  new Session(Object.create(Agent.prototype) as Agent, 's1', () => undefined);

describe('使用量の文', () => {
  prop.prop([fc.double({ min: 0, max: 200, noNaN: true })])(
    '切り替わる前に、切り替わる値を書かない。使っているのに0%とも書かない',
    (filled) => {
      const shown = filledText(filled);
      if (filled > 0) expect(shown).not.toBe('0%');
      if (filled < FULL) expect(Number.parseInt(shown, 10)).toBeLessThan(FULL);
      expect(chatNote({ id: 's', filled }, 'live', true).includes('次の応答から')).toBe(
        filled >= FULL,
      );
    },
  );
  test('まだ届いていない時と、少しだけ使った時', () => {
    expect([null, 0, 0.743, 42.6].map(filledText)).toEqual([
      'まだ届いていません',
      '0%',
      '1%未満',
      '42%',
    ]);
  });
});

describe('Kiroの知らせ', () => {
  prop.prop([fc.anything()])('数でないか、負の値なら、分からないままにする', (value) => {
    const s = session();
    s.update({ ...usage(value) });
    const good = typeof value === 'number' && Number.isFinite(value) && value >= 0;
    expect(s.filled).toBe(good ? value : null);
  });
  test('読み直された昔の知らせは、数えない', () => {
    const s = session();
    const old = { kiro: { kind: 'context_usage', usagePercentage: 50, replay: true } };
    s.update({ sessionUpdate: 'session_info_update', _meta: old });
    expect(s.filled).toBeNull();
  });
});

const credits = fc.double({ min: 0, max: 50, noNaN: true });

describe('クレジット', () => {
  prop.prop([fc.array(fc.tuple(fc.constantFrom('a', 'b', 'c'), credits), { minLength: 1 })])(
    'セッションが何度替わっても、合計は、使った分の合計と同じ',
    (turns) => {
      let chat: ReturnType<typeof follow> | undefined;
      let now = { id: '', used: 0 };
      let n = 0;
      let last = '';
      for (const [name, used] of turns) {
        if (name !== last) now = { id: `${name}${++n}`, used: 0 };
        last = name;
        now.used += used;
        const { id } = now;
        const at = { id, filled: null, credits: now.used, lately: used, compacted: 0 };
        // 同じ様子が2回届いても、足し直さない
        chat = follow(follow(chat, at), at);
      }
      const all = turns.reduce((sum, [, used]) => sum + used, 0);
      expect(chat?.credits).toBeCloseTo(all, 6);
      expect(totalCredits([chat, undefined])).toBeCloseTo(all, 6);
    },
  );
  test('新しいセッションで、まだ知らせが届いていなくても、前の合計を残す', () => {
    const old = { id: 'a', filled: 80, credits: 1.5, lately: 0.2 };
    const next = follow(old, { id: 'b', filled: null, credits: null, lately: 0, compacted: 0 });
    expect(next).toEqual({ id: 'b', filled: null, credits: 1.5, earlier: 1.5 });
    expect(totalCredits([{ id: 'a', filled: 1 }])).toBeNull();
  });
  prop.prop([fc.anything()])('知らない形なら、足さない', (value) => {
    expect(creditsIn({ promptTurnSummaries: value })).toBeNull();
    const other = [{ unit: 'credit', usage: 'x' }, { unit: 'token', usage: 5 }, null];
    expect(creditsIn({ promptTurnSummaries: other })).toBeNull();
  });
  test('同じ応答の知らせが2回届いても、1回だけ足す', () => {
    const s = session();
    const kiro = {
      kind: 'turn_completion',
      executionId: 'e1',
      promptTurnSummaries: [
        { unit: 'credit', usage: 0.03 },
        { unit: 'credit', usage: 0.02 },
      ],
    };
    for (const executionId of ['e1', 'e1', 'e2'])
      s.update({ sessionUpdate: 'session_info_update', _meta: { kiro: { ...kiro, executionId } } });
    expect([s.credits, s.lately].map((n) => n?.toFixed(2))).toEqual(['0.10', '0.05']);
  });
  test('少しだけ使った時に、0.00と書かない', () => {
    expect([0, 0.004, 0.061, 1.174].map(creditText)).toEqual(['0.00', '0.01未満', '0.06', '1.17']);
  });
});
