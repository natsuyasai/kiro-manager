// Gitの操作。プッシュ、本線へのマージ、ブランチの削除はどこにも書かない。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Area, ChangedFile, Commit, CopiedFile, GitPlace } from '../../shared/types.ts';
import { Bad } from '../common/errors.ts';
import { foldPath, run, WIN } from '../common/proc.ts';
import type { RunResult } from '../common/proc.ts';
import { shorten } from '../common/text.ts';

const NO_HOOK = ['-c', `core.hooksPath=${WIN ? 'NUL' : '/dev/null'}`];
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames'];
const MAX_COPY = 1_000_000;
/** このアプリが共通仕様の写しを置くフォルダ */
export const OWN_DIR = '.kiro-manager';

type Place = Pick<Area, 'dir' | 'base' | 'copied'>;

/** 失敗しても投げず、結果をそのまま返す */
export async function tryGit(cwd: string, args: string[]): Promise<RunResult> {
  const always = ['-c', 'core.quotePath=false', ...(WIN ? ['-c', 'core.longpaths=true'] : [])];
  return await run('git', [...always, ...args], {
    cwd,
    ms: 120_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  });
}

/** 失敗は、このアプリの誤りではない。Gitの理由を添えて、そのまま画面に出す */
export async function git(cwd: string, args: string[]): Promise<string> {
  const r = await tryGit(cwd, args);
  if (r.code !== 0) {
    const name = args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-c') ?? '';
    const why = r.err.toString().trim().slice(0, 400);
    throw new Bad(`Gitの操作に失敗しました（${name}）: ${why}`);
  }
  return r.out.toString();
}

export const splitZero = (text: string): string[] => text.split('\0').filter((x) => x !== '');
export const hashFile = (file: string): string =>
  createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** 本線のブランチがあるか */
export async function hasBranch(top: string, base: string): Promise<boolean> {
  if (base === '' || base.startsWith('-')) return false;
  const ref = `refs/heads/${base}^{commit}`;
  return (await tryGit(top, ['rev-parse', '--verify', '--quiet', ref])).code === 0;
}

export async function addWorktree(
  repo: GitPlace,
  dir: string,
  branch: string,
): Promise<{ base: string; copied: CopiedFile[] }> {
  const base = (await git(repo.top, ['rev-parse', `refs/heads/${repo.base}^{commit}`])).trim();
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await git(repo.top, [...NO_HOOK, 'worktree', 'add', '-b', branch, dir, base]);
  // Gitに入れていない、ツールの設定のファイルは写らないので写す。MCPの設定は写さない
  const copied: CopiedFile[] = [];
  const own = ['.kiro', '.claude', 'CLAUDE.md', 'CLAUDE.local.md'];
  const kept = [...own, ...(repo.sub === '' ? [] : own.map((f) => `${repo.sub}/${f}`))];
  const others = ['--literal-pathspecs', 'ls-files', '-o', '-z', '--', ...kept];
  for (const rel of splitZero(await git(repo.top, others))) {
    const from = path.join(repo.top, rel);
    const to = path.join(dir, rel);
    // .claude/worktrees は、ほかのセッションの作業用コピー
    if (/mcp\.json$|(^|\/)\.claude\/worktrees\//i.test(rel) || fs.existsSync(to)) continue;
    const st = fs.lstatSync(from);
    if (!st.isFile() || st.size > MAX_COPY) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    copied.push({ rel, hash: hashFile(to) });
  }
  return { base, copied };
}

/** このアプリが写したまま、変わっていないファイル */
function isUntouchedCopy(wt: Place, rel: string): boolean {
  const c = wt.copied.find((x) => x.rel === rel);
  try {
    return c !== undefined && hashFile(path.join(wt.dir, rel)) === c.hash;
  } catch {
    return false;
  }
}

interface StatusLine {
  code: string;
  file: string;
}

export async function status(wt: Place): Promise<StatusLine[]> {
  const args = ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'];
  return splitZero(await git(wt.dir, args))
    .map((x) => ({ code: x.slice(0, 2), file: x.slice(3) }))
    .filter((x) => !(x.code === '??' && isUntouchedCopy(wt, x.file)));
}

/** 写しの中の変更は、すべてこの作業のもの */
const madeByKiro = (file: string, add: number | null, del: number | null): ChangedFile => ({
  file,
  add,
  del,
  origin: 'kiro',
  undone: false,
});

const lineCount = (s: string | undefined): number | null =>
  s === undefined || s === '-' ? null : Number(s);

/** 「足した行・消した行・ファイル名」の一覧。文字のファイルでなければ行数はnull */
export function parseNumstat(text: string): ChangedFile[] {
  return splitZero(text).map((line) => {
    const [add, del, ...file] = line.split('\t');
    return madeByKiro(file.join('\t'), lineCount(add), lineCount(del));
  });
}

function countLines(file: string): number | null {
  try {
    const b = fs.readFileSync(file);
    if (b.includes(0)) return null;
    if (b.length === 0) return 0;
    const lines = b.toString().split('\n').length;
    return b.at(-1) === 10 ? lines - 1 : lines;
  } catch {
    return null;
  }
}

export interface Summary {
  files: ChangedFile[];
  dirty: string[];
  log: Commit[];
  head: string;
}

export async function summary(wt: Place): Promise<Summary> {
  const files = parseNumstat(await git(wt.dir, [...DIFF, '--numstat', '-z', wt.base]));
  const lines = await status(wt);
  for (const { code, file } of lines) {
    if (code === '??') files.push(madeByKiro(file, countLines(path.join(wt.dir, file)), 0));
  }
  const args = ['log', '--format=%h%x09%s', '-n', '30', `${wt.base}..HEAD`];
  const log = (await git(wt.dir, args))
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => {
      const [hash = '', ...subject] = l.split('\t');
      return { hash, subject: subject.join('\t') };
    });
  const head = (await git(wt.dir, ['rev-parse', 'HEAD'])).trim();
  return { files, dirty: lines.map((l) => l.file), log, head };
}

export async function patch(wt: Place, file: string): Promise<string> {
  const fresh = (await status(wt)).some((l) => l.code === '??' && l.file === file);
  if (fresh) {
    const b = fs.readFileSync(path.join(wt.dir, file));
    if (b.includes(0)) return '文字のファイルではないため表示しません。';
    if (b.length === 0) return '空のファイルです。';
    const lines = b.toString().replace(/\n$/, '').split('\n');
    return shorten(lines.map((l) => `+${l}`).join('\n'));
  }
  const text = await git(wt.dir, ['--literal-pathspecs', ...DIFF, wt.base, '--', file]);
  return text === '' ? 'このファイルに変更はありません。' : shorten(text);
}

export interface Removable {
  gone: boolean;
  dirty: string[];
  ignored: string[];
}

/** 消す前に、消えるものを全部挙げる。未コミットの変更が1つでもあれば消さない */
export async function removable(wt: Place): Promise<Removable> {
  if (!fs.existsSync(wt.dir)) return { gone: true, dirty: [], ignored: [] };
  const args = ['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z'];
  const ignored = splitZero(await git(wt.dir, args)).filter(
    (f) => !f.startsWith(OWN_DIR) && !isUntouchedCopy(wt, f),
  );
  return { gone: false, dirty: (await status(wt)).map((s) => s.file), ignored };
}

/** リポジトリに、このコミットかブランチがあるか */
export const hasCommit = async (top: string, rev: string): Promise<boolean> =>
  (await tryGit(top, ['cat-file', '-e', `${rev}^{commit}`])).code === 0;

/** 作業用コピーの今のコミット。元のリポジトリとつながっていなければnull */
export async function headOf(dir: string): Promise<string | null> {
  const r = await tryGit(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  return r.code === 0 ? r.out.toString().trim() : null;
}

/** リポジトリを動かした後に、作業用コピーとつなぎ直す。つながったかを返す */
export async function repairWorktrees(top: string, dirs: readonly string[]): Promise<boolean> {
  await tryGit(top, ['worktree', 'repair', ...dirs]);
  const common = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
  const at = async (dir: string): Promise<string> => {
    const r = await tryGit(dir, common);
    return r.code === 0 ? foldPath(path.resolve(r.out.toString().trim())) : '';
  };
  const want = await at(top);
  const all = await Promise.all(dirs.map(at));
  return want !== '' && all.every((x) => x === want);
}

/** ブランチが、元のブランチに入っているか */
export async function isMerged(top: string, branch: string, base: string): Promise<boolean> {
  const args = ['merge-base', '--is-ancestor', `refs/heads/${branch}`, `refs/heads/${base}`];
  return (await tryGit(top, args)).code === 0;
}

/** 作業用コピーの今のコミットのうち、どのブランチにも入っていない数 */
export async function looseCommits(wt: Place): Promise<number> {
  const args = ['rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes', '--tags'];
  return Number(await git(wt.dir, args));
}

/** フォルダを消した後に、リポジトリに残った作業用コピーの記録を消す。残れば理由を返す */
export async function forgetWorktree(top: string, dir: string): Promise<string> {
  const r = await tryGit(top, ['worktree', 'remove', '--force', '--force', dir]);
  if (r.code === 0) return '';
  const list = await tryGit(top, ['worktree', 'list', '--porcelain', '-z']);
  const at = path.resolve(dir);
  const known = splitZero(list.out.toString()).some(
    (l) => l.startsWith('worktree ') && path.resolve(l.slice('worktree '.length)) === at,
  );
  return known || list.code !== 0 ? r.err.toString().trim().slice(0, 300) : '';
}

export async function removeWorktree(repo: GitPlace, wt: Place): Promise<void> {
  const r = await removable(wt);
  if (r.gone) return;
  if (r.dirty.length > 0) throw new Bad('コミットしていない変更があるため、削除できません。');
  for (const { rel } of wt.copied) {
    if (!isUntouchedCopy(wt, rel)) continue;
    const tracked = await git(wt.dir, ['ls-files', '--', rel]);
    if (tracked.trim() === '') fs.unlinkSync(path.join(wt.dir, rel));
  }
  // --forceは使わない。ブランチは残る
  try {
    await git(repo.top, ['worktree', 'remove', wt.dir]);
  } catch (e) {
    // Windowsでは、終わったばかりのプログラムがフォルダをつかんでいて、最後に消せないことがある。
    // Gitが確かめ終えて登録を消した後なら、残りのフォルダだけを、少し待ちながら消す
    if (await isListed(repo, wt.dir)) throw e;
    await fs.promises.rm(wt.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

/** リポジトリに、作業用コピーとして登録されているか。分からなければ、登録されていることにする */
async function isListed(repo: GitPlace, dir: string): Promise<boolean> {
  const r = await tryGit(repo.top, ['worktree', 'list', '--porcelain', '-z']);
  if (r.code !== 0) return true;
  const same = foldPath(path.resolve(dir));
  return splitZero(r.out.toString()).some(
    (l) => l.startsWith('worktree ') && foldPath(path.resolve(l.slice(9))) === same,
  );
}
