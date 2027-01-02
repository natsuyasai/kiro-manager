import fs from 'node:fs';
import path from 'node:path';
import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { missing, survey } from '../../src/server/changes/keep.ts';
import type { Limits } from '../../src/server/changes/keep.ts';
import { bench, edit, LIMITS, snapshot, write } from './bench.ts';
import { content, fileName, relPath } from './arbitraries.ts';

type Tree = Record<string, Buffer>;

/** 片方がもう片方の途中のフォルダになる名前の組は、ファイルとして置けない */
const tree: fc.Arbitrary<Tree> = fc.dictionary(relPath, content, { maxKeys: 6 }).filter((t) => {
  const names = Object.keys(t);
  return !names.some((a) => names.some((b) => b.startsWith(`${a}/`)));
});

describe('始める前に戻せる', () => {
  prop.prop([tree, tree, fc.array(fc.nat(5)), fc.boolean()], { numRuns: 60 })(
    'どう変えても、全部を戻すと元と同じになり、もう一度入れると変えた後と同じになる',
    (before, after, removed, viaTool) => {
      const b = bench(before);
      const start = snapshot(b.root);
      const names = Object.keys(before);
      for (const i of removed) {
        const f = names[i];
        if (f !== undefined && fs.existsSync(path.join(b.root, f))) fs.rmSync(path.join(b.root, f));
      }
      for (const [f, body] of Object.entries(after)) {
        // ファイルがフォルダに変わった時は、戻せないものに挙げる。keep-edge.test.ts で調べる
        const clash = [...names, ...Object.keys(snapshot(b.root))].some(
          (g) => g.startsWith(`${f}/`) || f.startsWith(`${g}/`),
        );
        if (clash) continue;
        const taken = fs.lstatSync(path.join(b.root, f), { throwIfNoEntry: false });
        if (taken?.isDirectory() === true) continue;
        if (viaTool) edit(b, f, body);
        else write(b.root, f, body);
      }
      const end = snapshot(b.root);
      // 途中で道具を開き直しても、記録から続けられる
      const keep = b.reopen();
      const files = keep.scan().map((f) => f.file);
      const changed = new Set([...Object.keys(start), ...Object.keys(end)]);
      const different = [...changed].filter((f) => start[f] !== end[f]).toSorted();
      if (!viaTool) {
        expect(files).toEqual(different);
        expect(keep.undo(files, false)).toEqual({ done: files, changed: [], failed: [] });
        expect(snapshot(b.root)).toEqual(start);
      } else {
        // 許可した時点の中身へ戻る。人が先に変えた分は、人の変更として残る
        expect(keep.undo(files, false).failed).toEqual([]);
      }
      expect(keep.redo(files)).toEqual({ done: files, changed: [], failed: [] });
      expect(snapshot(b.root)).toEqual(end);
    },
  );

  prop.prop([tree, relPath, content, content], { numRuns: 60 })(
    '調べた後に誰かが変えたファイルは、聞くまで上書きしない',
    (before, file, mine, theirs) => {
      fc.pre(!mine.equals(theirs));
      fc.pre(
        !Object.keys(before).some((g) => g.startsWith(`${file}/`) || file.startsWith(`${g}/`)),
      );
      fc.pre(before[file]?.equals(mine) !== true);
      const b = bench(before);
      edit(b, file, mine);
      expect(b.keep.scan().map((f) => f.file)).toContain(file);
      write(b.root, file, theirs);
      expect(b.keep.undo([file], false)).toEqual({ done: [], changed: [file], failed: [] });
      expect(fs.readFileSync(path.join(b.root, file))).toEqual(theirs);
      // 上書きしてよいと答えても、相手の変更は保管してある
      expect(b.keep.undo([file], true).done).toEqual([file]);
      expect(b.keep.redo([file]).done).toEqual([file]);
      expect(fs.readFileSync(path.join(b.root, file))).toEqual(theirs);
    },
  );

  test('フォルダには何も置かない', () => {
    const b = bench({ 'a.txt': '1' });
    edit(b, 'a.txt', '2');
    b.keep.scan();
    expect(fs.readdirSync(b.root)).toEqual(['a.txt']);
  });
});

describe('編集の前の確かめ', () => {
  test('保管したままのファイルと、新しいファイルは通す', () => {
    const b = bench({ 'a.txt': '1' });
    expect(b.keep.guard('a.txt')).toEqual({ ok: true });
    expect(b.keep.guard('新しい/b.txt')).toEqual({ ok: true });
    edit(b, 'a.txt', '2');
    expect(b.keep.guard('a.txt')).toEqual({ ok: true });
  });
  test('編集機能以外で変更されたら聞く。許可すると、その中身へ戻せる', () => {
    const b = bench({ 'a.txt': '1' });
    write(b.root, 'a.txt', '人の変更');
    expect(b.keep.guard('a.txt')).toMatchObject({
      ok: false,
      care: expect.stringContaining('以外で変更された'),
    });
    // 断られたら、次も聞く
    expect(b.keep.guard('a.txt').ok).toBe(false);
    b.keep.hold('a.txt');
    write(b.root, 'a.txt', 'Kiroの変更');
    b.keep.edited('a.txt');
    expect(b.keep.scan()).toMatchObject([{ file: 'a.txt', origin: 'kiro' }]);
    b.keep.undo(['a.txt'], false);
    expect(fs.readFileSync(path.join(b.root, 'a.txt'), 'utf8')).toBe('人の変更');
  });
  test('始めた後に別の方法で作られたファイルも聞く', () => {
    const b = bench({});
    write(b.root, 'b.txt', 'x');
    expect(b.keep.guard('b.txt')).toMatchObject({
      ok: false,
      care: expect.stringContaining('作られた'),
    });
  });
  test('注意つきで許可しても、Kiroの変更だけなら始める前へ戻せる', () => {
    const b = bench({ 'a.txt': '1' });
    edit(b, 'a.txt', '2');
    b.keep.hold('a.txt');
    fs.rmSync(path.join(b.root, 'a.txt'));
    b.keep.scan();
    b.keep.undo(['a.txt'], false);
    expect(fs.readFileSync(path.join(b.root, 'a.txt'), 'utf8')).toBe('1');
  });
  test('大きいファイルは保管できないと伝え、変わったら戻せないものに挙げる', () => {
    const b = bench({ '大.bin': Buffer.alloc(1001), 'a.txt': '1' });
    expect(b.keep.guard('大.bin')).toMatchObject({
      ok: false,
      care: expect.stringContaining('大きい'),
    });
    expect(b.keep.scan()).toEqual([]);
    expect(b.keep.lost).toEqual([]);
    write(b.root, '大.bin', '小さくなった');
    // 小さくなっても「新しいファイル」と取り違えない。取り違えると、戻す時に消してしまう
    expect(b.keep.scan()).toEqual([]);
    expect(b.keep.lost).toEqual(['大.bin']);
    b.keep.edited('大.bin');
    expect(b.keep.scan()).toEqual([]);
    expect(b.keep.undo(['大.bin'], true).failed).toHaveLength(1);
    expect(fs.existsSync(path.join(b.root, '大.bin'))).toBe(true);
  });
  test('大きいファイルの編集を許可したら、戻せないものに挙げる', () => {
    const b = bench({ '大.bin': Buffer.alloc(1001) });
    b.keep.hold('大.bin');
    expect(b.keep.lost).toEqual(['大.bin']);
  });
  test('リンクは通さない', () => {
    const b = bench({ 'a.txt': '1' });
    fs.symlinkSync('/etc/hostname', path.join(b.root, 'link'));
    expect(b.keep.guard('link').ok).toBe(false);
    b.keep.hold('link');
    expect(b.keep.lost).toEqual(['link']);
    expect(b.keep.scan()).toEqual([]);
  });
});

describe('戻す時の守り', () => {
  test('記録のないファイルは戻さない', () => {
    const b = bench({ 'a.txt': '1' });
    const why = '戻せる変更がありません';
    expect(b.keep.undo(['a.txt', '../x'], true).failed).toEqual([
      { file: 'a.txt', why },
      { file: '../x', why },
    ]);
    expect(b.keep.redo(['a.txt']).failed).toEqual([
      { file: 'a.txt', why: '元に戻した記録がありません' },
    ]);
    expect(fs.readFileSync(path.join(b.root, 'a.txt'), 'utf8')).toBe('1');
  });
  test('途中のフォルダがリンクに変わっていたら、外を書き換えない', () => {
    const b = bench({ 'd/a.txt': '1' });
    edit(b, 'd/a.txt', '2');
    b.keep.scan();
    const out = path.join(b.root, '..', 'out');
    fs.renameSync(path.join(b.root, 'd'), out);
    fs.symlinkSync(out, path.join(b.root, 'd'));
    expect(b.keep.undo(['d/a.txt'], false)).toMatchObject({
      done: [],
      failed: [{ file: 'd/a.txt', why: '途中がフォルダではありません' }],
    });
    expect(fs.readFileSync(path.join(out, 'a.txt'), 'utf8')).toBe('2');
  });
  test('戻した後に変わっていたら、もう一度入れない', () => {
    const b = bench({ 'a.txt': '1' });
    edit(b, 'a.txt', '2');
    b.keep.scan();
    b.keep.undo(['a.txt'], false);
    expect(b.keep.list()).toMatchObject([{ file: 'a.txt', undone: true }]);
    write(b.root, 'a.txt', '3');
    expect(b.keep.redo(['a.txt'])).toEqual({ done: [], changed: ['a.txt'], failed: [] });
    // 再確認すと、新しい変更として出る
    expect(b.keep.scan()).toMatchObject([{ file: 'a.txt', origin: 'unknown', undone: false }]);
  });
});

describe('見せた後の変更', () => {
  test('調べた中身の印は、同じ中身なら同じで、変わるか戻すと変わる', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    edit(b, 'a.txt', '2');
    b.keep.scan();
    const shown = b.keep.digest();
    b.keep.scan();
    expect(b.reopen().digest()).toBe(shown);
    write(b.root, 'b.txt', '2');
    // 調べ直すまでは、見せた時のまま
    expect(b.keep.digest()).toBe(shown);
    b.keep.scan();
    const later = b.keep.digest();
    expect(later).not.toBe(shown);
    write(b.root, 'b.txt', '3');
    b.keep.scan();
    expect(b.keep.digest()).not.toBe(later);
    b.keep.undo(['a.txt'], false);
    expect(b.keep.digest()).not.toBe(later);
  });
});

describe('大きいフォルダ', () => {
  const small: Limits = { files: 2, bytes: 100_000, one: 1000 };
  const files = { 'a.txt': '1', 'b.txt': '1', 'c.txt': '1' };
  test('編集の直前に保管して、そのファイルだけを戻せる', () => {
    const b = bench(files, small);
    expect(b.keep.mode).toBe('edits');
    expect(b.keep.bytes).toBe(0);
    edit(b, 'a.txt', '2');
    write(b.root, 'b.txt', 'コマンドの変更');
    expect(b.keep.scan()).toMatchObject([{ file: 'a.txt', origin: 'kiro' }]);
    b.keep.undo(['a.txt'], false);
    expect(fs.readFileSync(path.join(b.root, 'a.txt'), 'utf8')).toBe('1');
  });
  test('確かめずに編集されたファイルは、戻せないものに挙げる', () => {
    const b = bench(files, small);
    write(b.root, 'a.txt', '2');
    b.keep.edited('a.txt');
    b.keep.edited('a.txt');
    expect(b.keep.lost).toEqual(['a.txt']);
    expect(b.keep.scan()).toEqual([]);
  });
});

describe('差分と行数', () => {
  test('変えた行、新しいファイル、消したファイル', async () => {
    const b = bench({ 'a.txt': '1\n2\n3\n', 'c.txt': 'x\n' });
    edit(b, 'a.txt', '1\n二\n3\n');
    edit(b, 'b.txt', '新\n');
    edit(b, 'c.txt', null);
    expect(b.keep.scan()).toEqual([
      { file: 'a.txt', add: 1, del: 1, origin: 'kiro', undone: false },
      { file: 'b.txt', add: 1, del: 0, origin: 'kiro', undone: false },
      { file: 'c.txt', add: 0, del: 1, origin: 'kiro', undone: false },
    ]);
    expect(await b.keep.patch('a.txt')).toBe('@@ -1,3 +1,3 @@\n 1\n-2\n+二\n 3\n');
    expect(await b.keep.patch('b.txt')).toBe('@@ -0,0 +1 @@\n+新\n');
    expect(await b.keep.patch('c.txt')).toBe('@@ -1 +0,0 @@\n-x\n');
    expect(await b.keep.patch('ない')).toBe('このファイルに変更はありません。');
    expect(b.keep.contentAfter('a.txt')?.toString()).toBe('1\n二\n3\n');
    expect(b.keep.contentAfter('c.txt')).toBeNull();
    b.keep.undo(['a.txt'], false);
    expect(await b.keep.patch('a.txt')).toContain('+二');
  });
  test('文字でないファイルと、空のファイル', async () => {
    const b = bench({});
    edit(b, 'a.bin', Buffer.from([0, 1, 2]));
    edit(b, '空', '');
    expect(b.keep.scan()).toMatchObject([
      { file: 'a.bin', add: null, del: null },
      { file: '空', add: 0, del: 0 },
    ]);
    expect(await b.keep.patch('a.bin')).toBe('文字のファイルではないため表示しません。');
    expect(await b.keep.patch('空')).toBe('空のファイルです。');
  });
  prop.prop([fc.array(fileName), fc.array(fileName)])(
    '足した行と消した行の数はつじつまが合う',
    (a, b) => {
      expect(a.length - missing(a, b)).toBe(b.length - missing(b, a));
      expect(missing(a, a)).toBe(0);
      expect(missing(a, [])).toBe(a.length);
      expect(missing([...a, ...a], a)).toBe(a.length);
      expect(missing(a, [...a, ...a])).toBe(0);
    },
  );
});

describe('フォルダを数える', () => {
  test('作り直せるもの、リンク、大きいもの、別のリポジトリ', () => {
    const b = bench({
      'a.txt': '12',
      'node_modules/x.js': 'x',
      'sub/.venv/x': 'x',
      'venv/x': 'x',
      '__pycache__/x': 'x',
      'other/c.txt': '',
      '.git/config': 'x',
      'sub/.git/config': 'x',
      'sub/b.txt': '345',
      '大.bin': Buffer.alloc(1001),
    });
    fs.symlinkSync(b.root, path.join(b.root, 'loop'));
    expect(survey(b.root, LIMITS)).toEqual({
      files: ['a.txt', 'other/c.txt', 'sub/b.txt'],
      bytes: 5,
      tooLarge: false,
      big: ['大.bin'],
      nested: ['sub'],
    });
  });
  test('数か大きさのどちらかを超えたら、大きすぎるとする', () => {
    const { root } = bench({ 'a.txt': '12', 'b.txt': '34' });
    expect(survey(root, { files: 2, bytes: 4, one: 10 }).tooLarge).toBe(false);
    expect(survey(root, { files: 1, bytes: 4, one: 10 }).tooLarge).toBe(true);
    expect(survey(root, { files: 2, bytes: 3, one: 10 }).tooLarge).toBe(true);
    expect(survey(path.join(root, 'ない'), LIMITS).files).toEqual([]);
  });
});

const text = (b: { root: string }, f: string): string =>
  fs.readFileSync(path.join(b.root, f), 'utf8');

describe('作業の間に、ツール以外が変えたファイル', () => {
  test('コマンドが動いていない時に変わったファイルは、聞くまで上書きしない', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    // 利用者が変えた後に、コマンドが始まる
    write(b.root, 'a.txt', '人の変更');
    b.keep.watch(false);
    write(b.root, 'b.txt', 'コマンドの変更');
    write(b.root, 'c.txt', 'コマンドが作った');
    b.keep.watch(true);
    b.keep.watch(false);
    expect(b.keep.scan()).toMatchObject([
      { file: 'a.txt', origin: 'outside' },
      { file: 'b.txt', origin: 'unknown' },
      { file: 'c.txt', origin: 'unknown' },
    ]);
    const all = ['a.txt', 'b.txt', 'c.txt'];
    expect(b.keep.undo(all, false)).toEqual({
      done: ['b.txt', 'c.txt'],
      changed: ['a.txt'],
      failed: [],
    });
    expect(text(b, 'a.txt')).toBe('人の変更');
    // 上書きしてよいと答えても、人の変更は保管してある
    expect(b.keep.undo(['a.txt'], true).done).toEqual(['a.txt']);
    expect(text(b, 'a.txt')).toBe('1');
    expect(b.keep.redo(['a.txt']).done).toEqual(['a.txt']);
    expect(text(b, 'a.txt')).toBe('人の変更');
    expect(b.keep.undo(['a.txt'], false).changed).toEqual(['a.txt']);
  });

  test('人が変えた後に、コマンドが同じファイルを変えても、聞く。記録を開き直しても同じ', () => {
    const b = bench({ 'a.txt': '1' });
    write(b.root, 'a.txt', '人の変更');
    b.keep.watch(false);
    write(b.root, 'a.txt', '人の変更とコマンドの変更');
    b.keep.watch(true);
    const keep = b.reopen();
    expect(keep.scan()).toMatchObject([{ file: 'a.txt', origin: 'outside' }]);
    expect(keep.undo(['a.txt'], false).changed).toEqual(['a.txt']);
  });

  test('最後のコマンドの後に変わったファイルも、聞く', () => {
    const b = bench({ 'a.txt': '1' });
    b.keep.watch(false);
    write(b.root, 'b.txt', 'コマンドが作った');
    b.keep.watch(true);
    write(b.root, 'a.txt', '人の変更');
    b.keep.watch(false);
    expect(b.keep.scan()).toMatchObject([
      { file: 'a.txt', origin: 'outside' },
      { file: 'b.txt', origin: 'unknown' },
    ]);
  });

  test('編集機能が書いたファイルと、人が消したファイルは、聞かない', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    // 書いた知らせより先に、次のコマンドが始まっても、編集機能の分と分かる
    write(b.root, 'a.txt', 'Kiroの変更');
    b.keep.watch(false);
    b.keep.edited('a.txt');
    fs.rmSync(path.join(b.root, 'b.txt'));
    b.keep.watch(false);
    expect(b.keep.scan()).toMatchObject([
      { file: 'a.txt', origin: 'kiro' },
      { file: 'b.txt', origin: 'unknown' },
    ]);
    expect(b.keep.undo(['a.txt', 'b.txt'], false).done).toEqual(['a.txt', 'b.txt']);
  });

  test('人が変えたファイルの編集を許可したら、その後は編集機能の分として戻せる', () => {
    const b = bench({ 'a.txt': '1' });
    write(b.root, 'a.txt', '人の変更');
    b.keep.watch(false);
    edit(b, 'a.txt', 'Kiroの変更');
    b.keep.watch(false);
    expect(b.keep.scan()).toMatchObject([{ file: 'a.txt', origin: 'kiro' }]);
    expect(b.keep.undo(['a.txt'], false).done).toEqual(['a.txt']);
    expect(text(b, 'a.txt')).toBe('人の変更');
  });

  test('大きさと時刻が同じままでも、最後の検査は中身で比べる', () => {
    const b = bench({ 'a.txt': '1' });
    const at = new Date(2026, 0, 1);
    fs.utimesSync(path.join(b.root, 'a.txt'), at, at);
    b.keep.watch(false);
    write(b.root, 'a.txt', '2');
    fs.utimesSync(path.join(b.root, 'a.txt'), at, at);
    b.keep.watch(false);
    expect(b.keep.scan()).toMatchObject([{ file: 'a.txt', origin: 'unknown' }]);
  });
});
