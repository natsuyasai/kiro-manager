import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Watch } from '../../src/server/changes/watch.ts';
import { bench, write } from './bench.ts';
import type { Bench } from './bench.ts';

const run = (id: string, command: string): Record<string, unknown> => ({
  toolCallId: id,
  kind: 'execute',
  rawInput: { command },
});
const origins = (b: Bench): Record<string, string> =>
  Object.fromEntries(b.keep.scan().map((f) => [f.file, f.origin]));

/** 作業の会話が1つ、同じフォルダで動いている */
function start(
  b: Bench,
  at = b.root,
): { watch: Watch; alive: { on: boolean }; back: { on: boolean } } {
  const watch = new Watch();
  const alive = { on: true };
  const back = { on: false };
  watch.join(
    'a',
    { dir: at, cwd: at },
    () => alive.on,
    () => back.on,
  );
  watch.follow('area', b.keep, b.root, () => []);
  return { watch, alive, back };
}

// 急がない見比べは、前の見比べにかかった時間だけ、間を空ける。ここでは時計を止めて、毎回見比べさせる
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('コマンドの始まりと終わりで、ツール以外の変更を見分ける', () => {
  test('許可したコマンドの前と後の変更は、人の分。動いている間の変更は、見分けない', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1', 'c.txt': '1' });
    const { watch } = start(b);
    write(b.root, 'a.txt', '人の変更');
    watch.started('a', run('t1', 'node make.js'), () => 'in_progress');
    write(b.root, 'b.txt', 'コマンドか人の変更');
    watch.ended('a', run('t1', 'node make.js'));
    write(b.root, 'c.txt', '人の変更');
    watch.settle('area');
    expect(origins(b)).toEqual({ 'a.txt': 'outside', 'b.txt': 'unknown', 'c.txt': 'outside' });
  });

  test('見比べ始める前の変更（準備のコマンドなど）は、今までどおりに扱う', () => {
    const b = bench({ 'a.txt': '1' });
    write(b.root, 'a.txt', '準備のコマンドの変更');
    const { watch } = start(b);
    watch.settle('area');
    expect(origins(b)).toEqual({ 'a.txt': 'unknown' });
  });

  test('失敗して終わりの知らせがないコマンドは、ツールの知らせた状態で、終わったと分かる', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    const { watch } = start(b);
    let state = 'in_progress';
    watch.started('a', run('t1', 'node make.js'), () => state);
    write(b.root, 'a.txt', 'コマンドの変更');
    state = 'failed';
    // 読むだけの操作の終わりで気づく。ここまでは、コマンドの分かもしれない
    watch.ended('a', { toolCallId: 't2', kind: 'read' });
    write(b.root, 'b.txt', '人の変更');
    watch.settle('area');
    expect(origins(b)).toEqual({ 'a.txt': 'unknown', 'b.txt': 'outside' });
  });

  test('許可を求めずに動いたコマンドは、前の操作の終わりからを、コマンドの分かもしれないとする', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1', 'c.txt': '1' });
    const { watch } = start(b);
    write(b.root, 'a.txt', '人の変更');
    watch.ended('a', { toolCallId: 't1', kind: 'read' });
    write(b.root, 'b.txt', 'コマンドか人の変更');
    watch.ended('a', run('t2', 'node make.js'));
    // 何も変えないと分かるコマンドは、数えない
    write(b.root, 'c.txt', '人の変更');
    watch.ended('a', run('t3', 'ls'));
    watch.settle('area');
    expect(origins(b)).toEqual({ 'a.txt': 'outside', 'b.txt': 'unknown', 'c.txt': 'outside' });
  });

  test('裏で動くコマンドがある間と、終わった会話のコマンド', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1', 'c.txt': '1' });
    const { watch, alive, back } = start(b);
    back.on = true;
    watch.ended('a', { toolCallId: 't1', kind: 'read' });
    write(b.root, 'a.txt', '裏のコマンドか人の変更');
    watch.ended('a', { toolCallId: 't2', kind: 'read' });
    back.on = false;
    watch.started('a', run('t3', 'node make.js'), () => 'in_progress');
    write(b.root, 'b.txt', 'コマンドか人の変更');
    // 会話ごと終わった。終わりの知らせは届かない
    alive.on = false;
    watch.ended('a', { toolCallId: 't4', kind: 'read' });
    write(b.root, 'c.txt', '人の変更');
    watch.settle('area');
    expect(origins(b)).toEqual({ 'a.txt': 'unknown', 'b.txt': 'unknown', 'c.txt': 'outside' });
  });

  test('外側のフォルダで動く、ほかの会話のコマンドも数える。関係のないフォルダのコマンドは数えない', () => {
    const b = bench({ 'a.txt': '1', 'b.txt': '1' });
    const { watch } = start(b);
    watch.join(
      'main',
      { dir: path.dirname(b.root), cwd: path.dirname(b.root) },
      () => true,
      () => false,
    );
    const other = path.join(path.dirname(b.root), 'ほか');
    fs.mkdirSync(other);
    watch.join(
      'x',
      { dir: other, cwd: other },
      () => true,
      () => false,
    );
    watch.started('x', run('t0', 'node make.js'), () => 'in_progress');
    write(b.root, 'a.txt', '人の変更');
    watch.started('main', run('t1', 'node make.js'), () => 'in_progress');
    write(b.root, 'b.txt', 'コマンドか人の変更');
    watch.ended('main', run('t1', 'node make.js'));
    watch.settle('area');
    expect(origins(b)).toEqual({ 'a.txt': 'outside', 'b.txt': 'unknown' });
  });
});
