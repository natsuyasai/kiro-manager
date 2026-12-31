// 変更前の内容の保管の、起きにくいけれど失敗すると困る場合。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { Keep, LIMITS as REAL, survey } from '../../src/server/changes/keep.ts';
import { bench, edit, LIMITS, write } from './bench.ts';

describe('途中で道具が落ちても、記録だけで続けられる', () => {
  test('どの段階で開き直しても、同じ答えになる', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    const reopen = (): Keep => {
      b.keep = b.reopen();
      return b.keep;
    };
    reopen().guard('新.txt');
    write(b.root, '新.txt', 'Kiroより先に人が作った');
    // 確かめた時には、まだなかった。その記録が残っている
    expect(reopen().guard('新.txt')).toMatchObject({
      care: expect.stringContaining('以外で変更された'),
    });
    fs.rmSync(path.join(b.root, '新.txt'));
    write(b.root, 'b.txt', '人');
    b.keep.hold('b.txt');
    expect(reopen().guard('b.txt')).toEqual({ ok: true });
    write(b.root, 'a.txt', '2');
    b.keep.edited('a.txt');
    expect(reopen().guard('a.txt')).toEqual({ ok: true });
    write(b.root, 'b.txt', 'Kiro');
    b.keep.edited('b.txt');
    b.keep.scan();
    expect(
      reopen()
        .list()
        .map((f) => [f.file, f.origin]),
    ).toEqual([
      ['a.txt', 'kiro'],
      ['b.txt', 'kiro'],
    ]);
    b.keep.undo(['a.txt', 'b.txt'], false);
    expect(fs.readFileSync(path.join(b.root, 'b.txt'), 'utf8')).toBe('人');
    expect(
      reopen()
        .list()
        .map((f) => f.undone),
    ).toEqual([true, true]);
    b.keep.redo(['a.txt']);
    expect(
      reopen()
        .list()
        .map((f) => f.undone),
    ).toEqual([false, true]);
  });
  test('書き戻しに失敗しても、じゃまなファイルを壊さない', () => {
    const b = bench({ 'd/a.txt': '1' });
    edit(b, 'd/a.txt', '2');
    b.keep.scan();
    fs.rmSync(path.join(b.root, 'd'), { recursive: true });
    write(b.root, 'd', 'じゃま');
    expect(b.keep.undo(['d/a.txt'], true).failed).toHaveLength(1);
    expect(fs.readFileSync(path.join(b.root, 'd'), 'utf8')).toBe('じゃま');
  });
  test('消えたフォルダも、作り直して戻す', () => {
    const b = bench({ '深い/場所/a.txt': '1' });
    fs.rmSync(path.join(b.root, '深い'), { recursive: true });
    expect(b.keep.scan().map((f) => f.file)).toEqual(['深い/場所/a.txt']);
    expect(b.keep.undo(['深い/場所/a.txt'], false).done).toHaveLength(1);
    expect(fs.readFileSync(path.join(b.root, '深い/場所/a.txt'), 'utf8')).toBe('1');
    // もう一度入れると、また消える
    expect(b.keep.redo(['深い/場所/a.txt']).done).toHaveLength(1);
    expect(fs.existsSync(path.join(b.root, '深い/場所/a.txt'))).toBe(false);
  });
  test('保管した大きさは、同じ中身を2度数えない', () => {
    const b = bench({ 'a.txt': '123', 'b.txt': '123', 'c.txt': '45' });
    expect(b.keep.bytes).toBe(5);
    edit(b, 'a.txt', '6789');
    b.keep.scan();
    expect(b.reopen().bytes).toBe(9);
  });
});

test.each(['..', '.', 'x/..', 'x/./y', '/x', 'x//y'])(
  '記録が壊れて %j を指していても、外のファイルに触らない',
  (dir) => {
    const b = bench({ 'a.txt': '1', 'x/y/z': '' });
    edit(b, 'a.txt', '2');
    b.keep.scan();
    const book = path.join(b.store, 'keep.json');
    const bad = `${dir}/a.txt`;
    fs.writeFileSync(book, fs.readFileSync(book, 'utf8').replaceAll('"a.txt"', `"${bad}"`));
    const outside = path.join(b.root, '..', 'a.txt');
    fs.writeFileSync(outside, '2');
    expect(b.reopen().undo([bad], true).failed).toEqual([
      { file: bad, why: 'パスが正しくありません' },
    ]);
    expect(fs.readFileSync(outside, 'utf8')).toBe('2');
    expect(fs.readFileSync(path.join(b.root, 'a.txt'), 'utf8')).toBe('2');
  },
);

describe('ふつうではないファイル', () => {
  test('フォルダに変わったものは、戻せないものに挙げる', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    fs.rmSync(path.join(b.root, 'a.txt'));
    fs.mkdirSync(path.join(b.root, 'a.txt'));
    expect(b.keep.guard('a.txt')).toEqual({
      ok: false,
      care: '通常のファイルではないため、後で元に戻せません',
    });
    b.keep.edited('a.txt');
    expect(b.keep.scan()).toEqual([]);
    expect(b.keep.lost).toEqual(['a.txt']);
    expect(b.keep.undo(['a.txt'], true).done).toEqual([]);
  });
  test('調べることもできない場所は、理由を付けて聞く', () => {
    const b = bench({ 文: 'x' });
    expect(b.keep.guard('文/下')).toMatchObject({
      ok: false,
      care: expect.stringMatching(/^変更前の内容をバックアップできません（.+）$/),
    });
    b.keep.hold('文/下');
    expect(b.keep.lost).toEqual(['文/下']);
  });
  test('ちょうど上限の大きさなら、保管する', () => {
    const b = bench({ 'a.bin': Buffer.alloc(1000) });
    expect(b.keep.guard('a.bin')).toEqual({ ok: true });
    write(b.root, 'a.bin', Buffer.alloc(1000, 1));
    expect(b.keep.guard('a.bin')).toMatchObject({
      care: expect.stringContaining('以外で変更された'),
    });
    b.keep.hold('a.bin');
    expect(b.keep.lost).toEqual([]);
  });
  test('大きいファイルが消えたら、戻せないものに挙げる', () => {
    const b = bench({ '大.bin': Buffer.alloc(1001) });
    fs.rmSync(path.join(b.root, '大.bin'));
    expect(b.keep.scan()).toEqual([]);
    expect(b.keep.lost).toEqual(['大.bin']);
  });
  test('大きいファイルを、確かめずに編集されたら、戻せないものに挙げる', () => {
    const b = bench({ '大.bin': Buffer.alloc(1001) });
    b.keep.edited('大.bin');
    expect(b.keep.lost).toEqual(['大.bin']);
  });
  test('確かめずに作られた新しいファイルは、戻すと消える', () => {
    const b = bench({});
    write(b.root, 'a.txt', '1');
    b.keep.edited('a.txt');
    expect(b.keep.scan()).toMatchObject([{ file: 'a.txt', origin: 'kiro' }]);
    b.keep.undo(['a.txt'], false);
    expect(fs.existsSync(path.join(b.root, 'a.txt'))).toBe(false);
  });
  test('Kiroの後に別の変更が入ったら、誰の変更か分からないとする', () => {
    const b = bench({ 'a.txt': '1' });
    edit(b, 'a.txt', '2');
    write(b.root, 'a.txt', '3');
    expect(b.keep.scan()).toMatchObject([{ file: 'a.txt', origin: 'unknown' }]);
  });
  test('行の中の「Binary files」や、空の行、終わりの改行にだまされない', async () => {
    const b = bench({ 'a.txt': 'a\n\nb' });
    edit(b, 'a.txt', 'a\n\nb\nBinary files x differ');
    expect(b.keep.scan()).toMatchObject([{ add: 1, del: 0 }]);
    expect(await b.keep.patch('a.txt')).toContain('+Binary files x differ');
    edit(b, 'a.txt', 'a\n\nb\n');
    expect(b.keep.scan()).toMatchObject([{ add: 0, del: 0 }]);
  });
});

test('決めた上限と、ちょうどの大きさ', () => {
  const mb = 1024 * 1024;
  expect(REAL).toEqual({ files: 5000, bytes: 200 * mb, one: 20 * mb });
  const { root } = bench({ 'a.bin': Buffer.alloc(10), 'b.bin': Buffer.alloc(11) });
  expect(survey(root, { files: 9, bytes: 99, one: 10 })).toMatchObject({
    files: ['a.bin'],
    big: ['b.bin'],
  });
});

test('保管の途中で書けなくなったら、作りかけの保管を残さない', () => {
  const b = bench({ 'a.txt': '1', 'b.txt': '2' });
  const store = path.join(path.dirname(b.store), '途中');
  const write = fs.writeFileSync;
  let n = 0;
  const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation((...a: Parameters<typeof write>) => {
    if (String(a[0]).startsWith(store) && ++n === 2) throw new Error('ENOSPC');
    write(...a);
  });
  try {
    expect(() => Keep.take(b.root, store, LIMITS)).toThrow('ENOSPC');
  } finally {
    spy.mockRestore();
  }
  expect(fs.existsSync(store)).toBe(false);
});

describe('読めないファイルと、別に記録するフォルダ', () => {
  test('読めないファイルがあっても残りは保管し、そのファイルだけは確認する', () => {
    const read = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: string, o: undefined) => {
      if (p.endsWith('locked.txt')) throw new Error('EBUSY');
      return read(p, o);
    }) as typeof fs.readFileSync);
    const b = bench({ 'locked.txt': '使用中', 'a.txt': '1' });
    spy.mockRestore();
    expect(b.keep.guard('a.txt')).toEqual({ ok: true });
    expect(b.keep.guard('locked.txt')).toMatchObject({
      ok: false,
      care: expect.stringContaining('元に戻せません'),
    });
    expect(b.keep.scan()).toEqual([]);
    expect(b.keep.lost).toEqual([]);
    write(b.root, 'locked.txt', '変わった');
    b.keep.scan();
    expect(b.keep.lost).toEqual(['locked.txt']);
  });

  test('外したフォルダの変更は混ぜない。Kiroが許可を得て直接書いた分は残す', () => {
    const b = bench({ 'a.txt': '1', '資料/b.txt': '1', '資料2/c.txt': '1' });
    write(b.root, '資料/b.txt', '別の作業');
    write(b.root, '資料2/c.txt', '2');
    edit(b, '資料/d.txt', 'Kiro');
    const names = b.keep.scan(['資料']).map((f) => f.file);
    expect(names).toEqual(['資料/d.txt', '資料2/c.txt']);
    expect(survey(b.root, REAL, ['資料']).files.toSorted()).toEqual(['a.txt', '資料2/c.txt']);
  });

  test('保管した時に外したフォルダは、後で外す指定がなくなっても、変更にも戻す対象にもしない', () => {
    const b = bench({ 'a.txt': '1', '資料/b.txt': '人のファイル' }, undefined, ['資料']);
    write(b.root, 'a.txt', '2');
    // 開き直しても、記録から続けられる
    const keep = b.reopen();
    expect(keep.peek()).toEqual(['a.txt']);
    expect(keep.scan().map((f) => f.file)).toEqual(['a.txt']);
    expect(keep.undo(['a.txt', '資料/b.txt'], true)).toMatchObject({
      done: ['a.txt'],
      changed: [],
    });
    expect(fs.readFileSync(path.join(b.root, '資料/b.txt'), 'utf8')).toBe('人のファイル');
  });

  test('上書きして戻した人の変更を再適用した後も、聞くまで上書きしない', () => {
    const b = bench({ 'a.txt': '1' });
    // コマンドが変えたファイル。編集機能は通っていない
    write(b.root, 'a.txt', 'コマンド');
    b.keep.scan();
    write(b.root, 'a.txt', '人が直した');
    expect(b.keep.undo(['a.txt'], false).changed).toEqual(['a.txt']);
    expect(b.keep.undo(['a.txt'], true).done).toEqual(['a.txt']);
    expect(b.keep.redo(['a.txt']).done).toEqual(['a.txt']);
    expect(fs.readFileSync(path.join(b.root, 'a.txt'), 'utf8')).toBe('人が直した');
    expect(b.reopen().undo(['a.txt'], false)).toEqual({ done: [], changed: ['a.txt'], failed: [] });
    expect(fs.readFileSync(path.join(b.root, 'a.txt'), 'utf8')).toBe('人が直した');
  });
  test('作業がもう一度動き出す前に控えた、人の変更は、次の検査の後も、聞くまで上書きしない', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    write(b.root, 'a.txt', 'コマンド');
    b.keep.scan();
    write(b.root, 'a.txt', '人が直した');
    write(b.root, 'b.txt', '人が直した');
    b.keep.noteLater();
    expect(b.keep.scan().map((f) => f.file)).toEqual(['a.txt', 'b.txt']);
    expect(b.keep.undo(['a.txt', 'b.txt'], false).changed).toEqual(['a.txt', 'b.txt']);
    // Kiroがその後に書き直したものは、聞かずに戻せる
    write(b.root, 'b.txt', 'コマンドがもう一度');
    b.keep.scan();
    expect(b.keep.undo(['b.txt'], false).done).toEqual(['b.txt']);
  });
  test('見るだけの調べ方は、記録を変えない。その後も、人が変えたファイルは聞くまで上書きしない', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    edit(b, 'a.txt', 'Kiro');
    expect(b.keep.scan().map((f) => f.file)).toEqual(['a.txt']);
    write(b.root, 'a.txt', '人が直した');
    write(b.root, 'b.txt', '人が直した');
    const record = fs.readFileSync(path.join(b.store, 'keep.json'), 'utf8');
    const kept = fs.readdirSync(path.join(b.store, 'files')).toSorted();
    expect(b.keep.peek()).toEqual(['a.txt', 'b.txt']);
    expect(fs.readFileSync(path.join(b.store, 'keep.json'), 'utf8')).toBe(record);
    expect(fs.readdirSync(path.join(b.store, 'files')).toSorted()).toEqual(kept);
    expect(b.keep.undo(['a.txt'], false)).toEqual({ done: [], changed: ['a.txt'], failed: [] });
    expect(fs.readFileSync(path.join(b.root, 'a.txt'), 'utf8')).toBe('人が直した');
  });
});
