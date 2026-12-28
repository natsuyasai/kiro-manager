import { test as prop } from '@fast-check/vitest';
import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { namesFor } from '../../src/server/sessions/handed.ts';
import { homeId, homePlace, isHome } from '../../src/shared/places.ts';

const name = fc.constantFrom('a.md', 'A.md', '2-a.md', '調査.md', 'x/a.md', 'y\\a.md', 'z/2-a.md');

describe('渡すファイルのコピーの名前', () => {
  prop.prop([fc.array(name, { maxLength: 8 })])(
    '数は変わらず、大文字と小文字を区別しなくても重ならず、フォルダの区切りは入らない',
    (files) => {
      const names = namesFor(files);
      expect(names).toHaveLength(files.length);
      expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(files.length);
      for (const n of names) expect(n).not.toMatch(/[\\/]/);
    },
  );
  test('重ならなければ、元の名前のまま渡す', () => {
    expect(namesFor(['資料/調査.md', 'a.md'])).toEqual(['調査.md', 'a.md']);
  });
});

describe('プロジェクトのフォルダという場所', () => {
  test('登録したワークスペースの番号とは混ざらない', () => {
    expect(['l1', 'j1', '', null].map(isHome)).toEqual([false, false, false, false]);
    expect(isHome(homeId('j1'))).toBe(true);
  });
  test('モデルは、メインセッションに選んだものを使う', () => {
    const pick = { model: 'm', effort: 'low' } as const;
    expect(homePlace({ id: 'j1', dir: '/x', pick })).toMatchObject({ dir: '/x', git: null, pick });
    expect(homePlace({ id: 'j1', dir: '/x' })).not.toHaveProperty('pick');
  });
});
