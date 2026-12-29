// 画面で読むための、ファイルの今の中身。文字のファイルと画像だけを見せる。
import fs from 'node:fs';
import path from 'node:path';
import type { FileContent } from '../../shared/types.ts';
import { Bad } from '../common/errors.ts';
import { within } from '../projects/place.ts';
import { pictureType } from '../common/pictures.ts';

const MAX_PICTURE = 10 * 1024 * 1024;
const MAX_TEXT = 200_000;
const GONE = 'このファイルは、今はありません。移動したか、削除されています。';

/** 初めの部分だけを読む。大きなファイルでも、全部は読まない */
function head(file: string, max: number): Buffer {
  const fd = fs.openSync(file, 'r');
  try {
    const all = Buffer.alloc(max);
    return all.subarray(0, fs.readSync(fd, all, 0, max, 0));
  } finally {
    fs.closeSync(fd);
  }
}

/** rootの中のファイルだけを読む。リンクをたどった先が外なら読まない */
export function contentOf(root: string, file: string): FileContent {
  const at = path.resolve(root, file);
  let real: string;
  let top: string;
  try {
    [real, top] = [fs.realpathSync.native(at), fs.realpathSync.native(root)];
  } catch {
    throw new Bad(GONE);
  }
  if (!within(top, real)) throw new Bad('ワークスペースの外にあるファイルです。');
  const { size } = fs.statSync(real);
  if (!fs.statSync(real).isFile()) throw new Bad(GONE);
  const start = head(real, Math.min(size, MAX_TEXT));
  const type = pictureType(start);
  if (type !== undefined && size <= MAX_PICTURE)
    return { path: at, picture: `data:${type};base64,${fs.readFileSync(real).toString('base64')}` };
  if (start.includes(0)) return { path: at };
  return { path: at, text: start.toString(), ...(size > MAX_TEXT ? { cut: true } : {}) };
}
