// コンテキスト使用量の見せ方。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { Agent, Session } from '../../src/server/kiro/acp.ts';
import { chatNote, filledText, FULL } from '../../src/shared/usage.ts';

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
