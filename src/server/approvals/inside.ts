// ファイルが、フォルダの中にあるかどうか。リンクは、たどった先で見る。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldPath, WIN } from '../common/proc.ts';

/** 先のない近道（リンク）でも、そこにあるとみなす */
function linkExists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** 名前だけで見て、dirか、その中か。まだないフォルダにも使える */
export const isUnder = (dir: string, full: string): boolean =>
  foldPath(full) === foldPath(dir) || foldPath(full).startsWith(foldPath(dir + path.sep));

/** rootの中なら、rootからの場所。外か、分からない時はnull */
export function inside(root: string, file: string): string | null {
  try {
    const plain = /^file:/i.test(file) ? fileURLToPath(file) : file;
    let at = path.resolve(root, plain);
    // 別名の流し込み（ADS）は中とみなさない
    if (WIN && at.slice(2).includes(':')) return null;
    const rest: string[] = [];
    while (!fs.existsSync(at)) {
      // 行き先のないリンクも中とみなさない
      if (linkExists(at)) return null;
      rest.unshift(path.basename(at));
      const up = path.dirname(at);
      // Windowsの、ないドライブ（X:\ など）。上がなく、いつまでも見つからない
      if (up === at) return null;
      at = up;
    }
    const real = path.join(fs.realpathSync.native(at), ...rest);
    const top = fs.realpathSync.native(root);
    if (!foldPath(real).startsWith(foldPath(top + path.sep))) return null;
    return path.relative(top, real).split(path.sep).join('/');
  } catch {
    return null;
  }
}
