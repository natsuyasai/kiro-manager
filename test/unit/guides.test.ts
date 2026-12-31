// セッションへの指示の組み立て。書いた文が何であっても、アプリの決まりが欠けないこと。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { compose, lineChanges, pieces, tidy } from '../../src/shared/guides.ts';
import { mainParts, taskParts } from '../../src/server/agents/prompts.ts';

const place = { name: 'backend', test: 'npm test' };
const task = { title: '題名', goal: 'すること', done: '条件', kind: 'work' } as const;
const all = [
  mainParts({ name: '店' }, [], 2, true),
  mainParts({ name: '店' }, [], 2, false),
  ...(['worktree', 'plain', 'read'] as const).map((mode) =>
    taskParts({
      task,
      project: { name: '店' },
      place,
      mode,
      agreement: '',
      handed: null,
      windows: true,
    }),
  ),
];
const fixed = all.map((parts) => parts.flatMap((p) => ('slot' in p ? [] : [p.text])));
const text = fc.string({ unit: 'grapheme', maxLength: 60 });

const says = (mode: 'plain' | 'read', apart: readonly string[]): string => {
  const o = { task, project: { name: '店' }, place, mode, agreement: '', handed: null };
  return compose(taskParts({ ...o, apart, windows: false }), { base: '', extra: '' });
};

describe('ワークスペースと同じ名前のフォルダ', () => {
  test('プロジェクトのフォルダの作業には、作らないように先に伝える', () => {
    expect(says('plain', ['temp-1', 'temp-2'])).toContain(
      '「temp-1」「temp-2」という名前のフォルダ',
    );
    expect(says('plain', [])).not.toContain('という名前のフォルダ');
    expect(says('read', ['temp-1'])).not.toContain('という名前のフォルダ');
  });
  test('メインセッションには、ワークスペースの作業に任せるように伝える', () => {
    for (const lead of [true, false])
      expect(compose(mainParts({ name: '店' }, [], 2, lead), { base: '', extra: '' })).toContain(
        'placeをそのワークスペースにした作業に任せます',
      );
  });
});

describe('指示の組み立て', () => {
  prop.prop([text, text])('何を書いても、アプリの決まりはすべて残り、最後に来る', (base, extra) => {
    for (const [i, parts] of all.entries()) {
      const sent = compose(parts, { base, extra });
      for (const f of fixed[i] ?? []) expect(sent).toContain(f);
      expect(sent.endsWith(fixed[i]?.at(-1) ?? '')).toBe(true);
    }
  });
  prop.prop([text, text])('見せる部分を並べると、送る全文になる', (base, extra) => {
    for (const parts of all) {
      const shown = pieces(parts, { base, extra });
      expect(shown.map((p) => p.text).join('\n\n')).toBe(compose(parts, { base, extra }));
      const own = shown.filter((p) => p.slot !== null).map((p) => p.slot);
      const wrote = [base === '' ? null : 'base', extra === '' ? null : 'extra'];
      expect(own).toEqual(wrote.filter((s) => s !== null));
    }
  });
  test('空の欄は、見出しも送らない', () => {
    for (const parts of all) {
      const sent = compose(parts, { base: '', extra: '' });
      expect(sent).not.toContain('進め方');
      expect(sent).not.toContain('追加の指示');
      expect(sent).toContain('このアプリの決まり');
    }
  });
  prop.prop([text])('改行の形と、前後の空白をそろえる。二度そろえても同じ', (s) => {
    expect(tidy(tidy(s))).toBe(tidy(s));
    expect(tidy(` \r\n${s}\r\n `)).toBe(tidy(s));
    expect(tidy('a\r\nb')).toBe('a\nb');
  });
  test('変わった行だけを挙げる', () => {
    expect(lineChanges('a\nb\nc', 'a\nd\nc')).toEqual({ added: ['d'], gone: ['b'] });
    expect(lineChanges('a\n\nb', 'a\nb')).toEqual({ added: [], gone: [] });
  });
});
