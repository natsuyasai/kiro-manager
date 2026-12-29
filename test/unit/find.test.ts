// 検索の、言葉の合い方と、見せる文の切り出し方。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import { around, folded, matcher } from '../../src/server/find.ts';

const word = fc
  .string({ minLength: 1, maxLength: 8, unit: 'grapheme' })
  .filter((s) => /\S/.test(s));

describe('検索', () => {
  it('全角と半角、大文字と小文字を区別せず、すべての言葉を含む時だけ合う', () => {
    const hit = matcher('ＡＰＩ 配送');
    expect(hit?.('注文apiに配送日を足す')).toBe(true);
    expect(hit?.('注文APIを直す')).toBe(false);
    expect(matcher('  ')).toBeNull();
  });
  prop.prop([word, fc.string({ unit: 'grapheme' }), fc.string({ unit: 'grapheme' })])(
    'その言葉を含む文には、必ず合う',
    (w, before, after) => {
      const plain = folded(w).trim();
      fc.pre(plain !== '' && !/\s/.test(plain));
      expect(matcher(plain)?.(`${before} ${plain} ${after}`)).toBe(true);
    },
  );
  prop.prop([fc.string({ maxLength: 400 }), word])('長い文は、決めた長さまでに切る', (text, w) => {
    expect(around(text, w).length).toBeLessThanOrEqual(122);
  });
  it('長い文では、合った所の前後を見せる', () => {
    const text = `${'あ'.repeat(300)}配送日${'い'.repeat(300)}`;
    expect(around(text, '配送日')).toContain('配送日');
  });
});
