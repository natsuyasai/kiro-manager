// 変更前の内容の保管を試すための、使い捨てのフォルダ。
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll } from 'vitest';
import { Keep } from '../../src/server/changes/keep.ts';
import { tempDir } from '../support/places.ts';
import type { Limits } from '../../src/server/changes/keep.ts';

const TMP = tempDir('kmk 日本-');
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});
export const LIMITS: Limits = { files: 100, bytes: 100_000, one: 1000 };

export function write(root: string, file: string, body: Buffer | string): void {
  const p = path.join(root, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
}
/** フォルダの中のファイルの全部。空のフォルダは数えない */
export function snapshot(root: string): Record<string, string> {
  const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' });
  const out: Record<string, string> = {};
  for (const f of files.toSorted()) {
    const p = path.join(root, f);
    if (fs.lstatSync(p).isFile())
      out[f.replaceAll(path.sep, '/')] = fs.readFileSync(p).toString('hex');
  }
  return out;
}
export interface Bench {
  root: string;
  /** 保管と記録の場所 */
  store: string;
  keep: Keep;
  reopen: () => Keep;
}
export function bench(
  tree: Record<string, Buffer | string>,
  limits: Limits = LIMITS,
  skip: readonly string[] = [],
): Bench {
  const home = path.join(TMP, randomBytes(5).toString('hex'));
  const root = path.join(home, 'root');
  fs.mkdirSync(root, { recursive: true });
  for (const [f, body] of Object.entries(tree)) write(root, f, body);
  const store = path.join(home, 'keep');
  return {
    root,
    store,
    keep: Keep.take(root, store, limits, skip),
    reopen: () => Keep.open(root, store, limits),
  };
}
/** Kiroの編集機能がするのと同じ順。許可の前に確かめ、書き、終わりを知らせる */
export function edit(b: Bench, file: string, body: Buffer | string | null): void {
  if (!b.keep.guard(file).ok) b.keep.hold(file);
  if (body === null) fs.rmSync(path.join(b.root, file));
  else write(b.root, file, body);
  b.keep.edited(file);
}
