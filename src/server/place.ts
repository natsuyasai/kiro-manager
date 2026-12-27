// 作業を始める場所を調べる。使わせない場所を断り、利用者に見せる注意をまとめる。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GitPlace, Look } from '../shared/types.ts';
import { splitZero, tryGit } from './git.ts';
import { asJson, dig, isText, parseJson } from './json.ts';
import { survey } from './keep.ts';
import { foldPath, WIN } from './proc.ts';

type Flavor = Pick<typeof path.win32, 'relative' | 'isAbsolute' | 'parse' | 'sep' | 'resolve'>;

export interface Grounds {
  home: string;
  /** Windowsやプログラムのフォルダ */
  system: readonly string[];
  /** この道具の記録と、作業用の写しの置き場所 */
  own: readonly string[];
  /** プロジェクトの置き場所 */
  root: string;
  /** 今のプロジェクトのフォルダ */
  project: string;
}

/** whereがtopと同じか、その中にある */
export function within(top: string, where: string, p: Flavor = path): boolean {
  if (top === '') return false;
  const rel = p.relative(p.resolve(top), p.resolve(where));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}

const SECRET = new Set(['.git', '.ssh', '.aws', '.gnupg', '.kiro']);

/** 使えない理由。使えるならnull。dirはリンクをたどった後の場所 */
export function refusal(dir: string, g: Grounds, p: Flavor = path): string | null {
  if (/^[\\/]{2}/.test(dir))
    return 'ネットワークの場所は使えません。PCの中のフォルダを選んでください。';
  if (!p.isAbsolute(dir)) return 'C:\\から始まる、省略のない場所を書いてください。';
  const at = p.resolve(dir);
  if (at === p.parse(at).root)
    return 'ドライブの直下は使えません。その中のフォルダを選んでください。';
  if (g.system.some((s) => within(s, at, p))) {
    return 'Windowsやプログラムのフォルダは使えません。';
  }
  if (within(at, g.home, p)) {
    return 'ユーザーフォルダ全体は使えません。その中のフォルダを選んでください。';
  }
  const secret = at.split(/[\\/]/).find((part) => SECRET.has(part.toLowerCase()));
  if (secret !== undefined) return `${secret} の中は使えません。`;
  if (g.own.some((o) => within(o, at, p) || within(at, o, p))) {
    return 'この道具が記録や作業用の写しに使うフォルダです。';
  }
  if (within(g.project, at, p)) return null;
  if (within(g.root, at, p) || within(at, g.root, p)) {
    return 'プロジェクトの置き場所と重なっています。別のフォルダを選んでください。';
  }
  return null;
}

export function systemDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!WIN) return ['/bin', '/boot', '/dev', '/etc', '/lib', '/proc', '/sbin', '/sys', '/usr'];
  const names = ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData'];
  const known = names.map((n) => env[n] ?? '').filter((d) => d !== '');
  return ['C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', ...known];
}

export const homeDir = (): string => os.homedir();

/** リンクをたどった本当の場所。なければnull */
export function realDir(dir: string): string | null {
  try {
    const real = fs.realpathSync.native(dir);
    return fs.statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

interface Commands {
  prepare: string;
  test: string;
}

/** フォルダにあるファイルから、準備とテストのコマンドの案を作る。利用者が確かめてから使う */
export function suggestCommands(dir: string): Commands {
  const has = (f: string): boolean => fs.existsSync(path.join(dir, f));
  const read = (f: string): string => {
    try {
      return fs.readFileSync(path.join(dir, f), 'utf8');
    } catch {
      return '';
    }
  };
  if (has('package.json')) {
    const script = dig(asJson(parseJson(read('package.json'))), 'scripts', 'test');
    const real = isText(script) && !script.includes('no test specified');
    const tools: readonly [string, string, string][] = [
      ['pnpm-lock.yaml', 'pnpm', 'pnpm install --frozen-lockfile'],
      ['yarn.lock', 'yarn', 'yarn install --frozen-lockfile'],
      ['package-lock.json', 'npm', 'npm ci'],
    ];
    const [, tool, prepare] = tools.find(([lock]) => has(lock)) ?? ['', 'npm', ''];
    return { prepare, test: real ? `${tool} test` : '' };
  }
  if (has('Cargo.toml')) return { prepare: '', test: 'cargo test' };
  if (has('go.mod')) return { prepare: '', test: 'go test ./...' };
  return { prepare: '', test: '' };
}

/** Gitの写しで作業できる場所なら、その情報。できなければ、その理由（Gitの外なら空） */
export async function lookGit(dir: string): Promise<{ git: GitPlace | null; why: string }> {
  const top = await tryGit(dir, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) return { git: null, why: '' };
  const real = realDir(path.resolve(top.out.toString().trim()));
  if (real === null) return { git: null, why: '' };
  if ((await tryGit(dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).code !== 0) {
    return { git: null, why: 'Gitのコミットが1つもないため、Gitなしと同じ扱いにします。' };
  }
  const sub = path.relative(real, dir).split(path.sep).join('/');
  if (sub !== '') {
    const args = ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', `${sub}/`];
    const listed = await tryGit(real, ['--literal-pathspecs', ...args]);
    if (splitZero(listed.out.toString()).length === 0) {
      return { git: null, why: 'Gitに入っていないフォルダのため、Gitなしと同じ扱いにします。' };
    }
  }
  const now = await tryGit(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const branch = now.out.toString().trim();
  return { git: { top: real, sub, base: branch === '' ? 'main' : branch }, why: '' };
}

async function notesOf(asked: string, dir: string, git: GitPlace | null): Promise<string[]> {
  const notes: string[] = [];
  const has = (...f: string[]): boolean => fs.existsSync(path.join(dir, ...f));
  if (foldPath(path.resolve(asked)) !== foldPath(dir))
    notes.push(`リンクの行き先、または正式な名前は ${dir} です。`);
  if (/onedrive/i.test(dir)) notes.push('OneDriveの中です。同期と重なると遅くなることがあります。');
  if (git !== null) {
    if (git.sub !== '') {
      notes.push(`リポジトリ ${git.top} の一部です。全体の写しを作り、${git.sub} で始めます。`);
    }
    const dirty = await tryGit(git.top, ['status', '--porcelain=v1', '-z', '--untracked-files=no']);
    const n = splitZero(dirty.out.toString()).length;
    if (n > 0) notes.push(`コミットしていない変更が${n}件あります。写しには入りません。`);
    if (fs.existsSync(path.join(git.top, '.gitmodules'))) {
      notes.push('サブモジュールの中身は、写しに入りません。');
    }
  }
  notes.push(has('.kiro') ? '.kiroがあります。Kiroが読みます。' : '.kiroはありません。');
  if (has('.kiro', 'hooks')) {
    notes.push('.kiroにhooksがあります。設定で使う間は、Kiroが確認なしで動かします。');
  }
  return notes;
}

/** 場所を調べる。断る時は理由の文を返す */
export async function look(asked: string, g: Grounds): Promise<Look | string> {
  const plain = asked.trim();
  if (plain === '') return '場所を書いてください。';
  // ネットワークの場所は、触る前に断る
  if (/^[\\/]{2}/.test(plain)) return refusal(plain, g) ?? '';
  if (!path.isAbsolute(plain)) return refusal(plain, g) ?? '';
  const dir = realDir(plain);
  if (dir === null) return 'フォルダが見つかりません。場所を確かめてください。';
  const no = refusal(dir, g);
  if (no !== null) return no;
  const { git, why } = await lookGit(dir);
  const notes = await notesOf(plain, dir, git);
  if (why !== '') notes.unshift(why);
  const size = git === null ? survey(dir) : null;
  if (size !== null && size.nested.length > 0) {
    const names = size.nested.slice(0, 5).join('、');
    notes.push(`中に別のリポジトリがあります（${names}）。そこのGitの記録は保管しません。`);
  }
  const { prepare, test } = suggestCommands(dir);
  return {
    dir,
    name: path.basename(dir),
    git,
    size:
      size === null
        ? null
        : {
            files: size.files.length,
            bytes: size.bytes,
            tooLarge: size.tooLarge,
            big: size.big.slice(0, 20),
          },
    notes,
    prepare: git === null ? '' : prepare,
    test,
  };
}
