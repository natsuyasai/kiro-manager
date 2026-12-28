// メインセッションが選んだファイルの写しを、作業に渡す。作業には、ほかのフォルダそのものは見せない。
import fs from 'node:fs';
import path from 'node:path';
import type { Project, Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import type { Parts } from '../parts.ts';
import { realDir, within } from '../projects/place.ts';

const MAX_BYTES = 5 * 1024 * 1024;
/** 秘密の情報が入ることの多いファイル。中身は見ずに、名前で断る */
const SECRET = /(^|[\\/])(\.env(\..+)?|\.npmrc|\.netrc|id_[a-z0-9]+|[^\\/]+\.(pem|key|pfx|p12))$/i;
const INSIDE = /(^|[\\/])(\.git|\.ssh|\.aws|\.gnupg)([\\/]|$)/i;

/** 渡すファイル。nameは、写しに付ける名前 */
export interface Handed {
  from: string;
  name: string;
}

/** 同じ名前が2つあれば、番号を付けて分ける */
export function namesFor(files: readonly string[]): string[] {
  const used = new Set<string>();
  return files.map((file) => {
    const base = file.split(/[\\/]/).at(-1) ?? file;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${n}-${base}`;
    used.add(name.toLowerCase());
    return name;
  });
}

export class HandedFiles {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  dirOf(task: string): string {
    return path.join(this.#core.options.data, 'handed', task);
  }

  /** 渡せるファイルを確かめる。1つでも渡せなければ、理由の文を返す */
  check(p: Project, files: readonly string[]): Handed[] | string {
    const roots = [p.dir, ...this.#parts.main.readable(p)].map((d) => realDir(d) ?? d);
    const found: string[] = [];
    for (const file of new Set(files)) {
      const no = (why: string): string => `渡すファイル ${file} は、${why}`;
      const asked = path.resolve(p.dir, file);
      if (!roots.some((r) => within(r, asked)) && !within(p.dir, asked))
        return no('使ってよいフォルダの外にあります。');
      let from: string;
      try {
        from = fs.realpathSync.native(asked);
      } catch {
        return no('見つかりません。');
      }
      // リンクをたどった先が外なら、外のファイルとして断る
      if (!roots.some((r) => within(r, from))) return no('使ってよいフォルダの外にあります。');
      if ([asked, from].some((f) => SECRET.test(f) || INSIDE.test(f)))
        return no('秘密の情報が入ることの多いファイルなので、渡せません。');
      const st = fs.statSync(from);
      if (!st.isFile()) return no('ファイルではありません。1つずつ書いてください。');
      if (st.size > MAX_BYTES) return no('大きすぎます。5MBまでです。');
      found.push(from);
    }
    const names = namesFor(found);
    return found.map((from, i) => ({ from, name: names[i] ?? '' }));
  }

  /** 今の内容の写しを作る。後で元のファイルが変わっても、写しは変わらない */
  give(t: Task, files: readonly Handed[]): void {
    if (files.length === 0) return;
    const dir = this.dirOf(t.id);
    fs.mkdirSync(dir, { recursive: true });
    for (const { from, name } of files) fs.copyFileSync(from, path.join(dir, name));
    const names = files.map((f) => f.name);
    this.#core.setTask(t, { handed: names });
    this.#core.log(
      t.project,
      'manager',
      'main',
      `作業「${t.title}」に、ファイルのコピーを渡しました: ${names.join('、')}`,
      { task: t.id, quiet: t.led === true },
    );
  }
}
