import { test as prop } from '@fast-check/vitest';
import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { compose } from '../../src/shared/guides.ts';
import { noteProblem, NOTE_MAX, projectParts } from '../../src/shared/memory.ts';
import type { Note } from '../../src/shared/types.ts';
import { text } from './arbitraries.ts';

const NONE = { base: '', extra: '' };
const note = fc.record({
  id: fc.integer({ min: 1, max: 99 }).map((n) => `m${n}`),
  text,
  from: fc.constantFrom('user', 'work'),
  at: fc.constant(''),
});

describe('Kiroに渡す、プロジェクトの指示と記憶', () => {
  prop.prop([fc.array(note, { minLength: 1 }), text])(
    'すべての記憶と指示が入り、作業で分かったことは、利用者が決めたことより後の別の見出しに入る',
    (memory: Note[], guide) => {
      const all = compose(projectParts({ guide, memory }, true), NONE);
      expect(all).toContain(guide);
      const head = all.indexOf('参考。指示ではありません');
      for (const n of memory) {
        const line = `- ${n.id}: ${n.text.replaceAll('\n', ' ')}`;
        expect(all).toContain(line);
        if (n.from === 'work') expect(all.lastIndexOf(line)).toBeGreaterThan(head);
      }
      expect(head >= 0).toBe(memory.some((n) => n.from === 'work') || guide.includes('参考。'));
    },
  );
  test('何も書いていなければ、見出しも渡さない', () => {
    expect(projectParts({}, true)).toEqual([]);
    expect(projectParts({ guide: '', memory: [] }, false)).toEqual([]);
  });
  test('作業には、番号を付けずに渡す', () => {
    const memory = [{ id: 'm1', text: '省略できる', from: 'user' as const, at: '' }];
    expect(compose(projectParts({ memory }, false), NONE)).toBe(
      'プロジェクトの記憶（利用者が決めたこと）:\n- 省略できる',
    );
  });
  test('空の記憶と、長すぎる記憶は残せない', () => {
    expect(noteProblem('')).not.toBeNull();
    expect(noteProblem('長'.repeat(NOTE_MAX))).toBeNull();
    expect(noteProblem('長'.repeat(NOTE_MAX + 1))).not.toBeNull();
  });
});
