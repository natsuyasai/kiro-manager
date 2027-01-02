// 検索の、言葉の合い方と、見せる文の切り出し方。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import type { Core } from '../../src/server/common/core.ts';
import { around, Finder, folded, matcher } from '../../src/server/find.ts';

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
  prop.prop([fc.integer({ min: 0, max: 60 })])(
    '見せきれない種類を、切り捨てずに伝える',
    (count) => {
      const rows: Record<string, object[]> = {
        project: [{ id: 'j1', name: '店' }],
        msg: Array.from({ length: count }, (_, i) => ({
          id: `m${i}`,
          project: 'j1',
          who: 'user',
          to: 'main',
          text: `配送日 ${i}`,
          at: '',
        })),
      };
      const all = (kind: string, want: (x: object) => boolean = () => true): object[] =>
        (rows[kind] ?? []).filter(want);
      const { items, cut } = new Finder({ store: { all } } as unknown as Core).find('配送日');
      expect(items.length < count).toBe(cut.length > 0);
      expect(cut).toEqual(items.length < count ? ['message'] : []);
    },
  );
});
