import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { effortLocked, FOLLOW, NO_PICK } from '../../src/shared/models.ts';
import { partLabel } from '../../src/shared/usage.ts';
import { tabAfter } from '../../src/ui/common/Tabs.tsx';

describe('見出しを、キーで移る', () => {
  const places = fc
    .integer({ min: 1, max: 9 })
    .chain((count) => fc.tuple(fc.integer({ min: 0, max: count - 1 }), fc.constant(count)));
  prop.prop([places])('右と左は、互いに戻せて、端では反対の端へ回る', ([at, count]) => {
    const right = tabAfter('ArrowRight', at, count) ?? -1;
    expect(right).toBe((at + 1) % count);
    expect(tabAfter('ArrowLeft', right, count)).toBe(at);
  });
  prop.prop([places])('HomeとEndは、どこからでも両端へ移る', ([at, count]) => {
    expect(tabAfter('Home', at, count)).toBe(0);
    expect(tabAfter('End', at, count)).toBe(count - 1);
  });
  test('ほかのキーでは移らない', () => {
    expect(tabAfter('Enter', 0, 3)).toBeNull();
  });
});

describe('エフォートを選べない理由', () => {
  const b = { id: 'b', name: 'B', about: '', rate: null, standard: '', levels: ['low', 'high'] };
  const c = { ...b, id: 'c', levels: [] };
  const standard = { model: 'b', effort: 'low' };
  test('一覧がなければ、読み込むよう伝える', () => {
    expect(effortLocked(NO_PICK, standard, null)).toContain('読み込む');
  });
  test('既定のモデルにエフォートがある時だけ、先にモデルを選ぶよう伝える', () => {
    expect(effortLocked(NO_PICK, standard, [b, c])).toContain('先にモデルを選びます');
    expect(effortLocked(NO_PICK, { model: 'c', effort: '' }, [b, c])).toBe('');
    expect(effortLocked(NO_PICK, { model: FOLLOW, effort: '' }, [b, c])).toBe('');
    expect(effortLocked({ model: 'b', effort: '' }, standard, [b, c])).toBe('');
  });
});

test('初めに読む文書には、そのツールが読むものだけを添える', () => {
  expect(partLabel('files', 'kiro')).toContain('.kiro/steering');
  expect(partLabel('files', 'claude')).toContain('CLAUDE.md');
  expect(partLabel('files', 'claude')).not.toContain('kiro');
});
