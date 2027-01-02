// 作業を始める場所を調べる。使わせない場所を断り、利用者に見せる注意をまとめる。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { foldName } from '../../shared/names.ts';
import { TOOL_IDS, TOOLS } from '../../shared/tools.ts';
import type { GitPlace, Look } from '../../shared/types.ts';
import { splitZero, tryGit } from '../changes/git.ts';
import { asJson, dig, isText, parseJson } from '../common/json.ts';
import { survey } from '../changes/keep.ts';
import { foldPath, WIN } from '../common/proc.ts';

type Flavor = Pick<typeof path.win32, 'relative' | 'isAbsolute' | 'parse' | 'sep' | 'resolve'>;

export interface Grounds {
  home: string;
  /** Windowsやプログラムのフォルダ */
  system: readonly string[];
  /** このアプリの記録と、作業用コピーの保存先 */
  own: readonly string[];
  /** 既定のフォルダ */
  root: string;
  /** 今あるプロジェクト。ワークスペースを調べる時は、使うプロジェクト自身も入る */
  projects: readonly Neighbor[];
  /** 今あるワークスペース */
  places: readonly Neighbor[];
}

/** 重なりを調べる相手のプロジェクト */
export interface Neighbor {
  name: string;
  dir: string;
}

/**
 * フォルダの場所を、同じ場所かどうか比べられる形にする。大文字と小文字を区別しないWindowsでは、名前と同じ比べ方。
 * 区別するPCでは、大文字と小文字だけが違うフォルダは、別のフォルダ
 */
export const foldDir = (dir: string): string => (WIN ? foldName(dir) : dir);

/** whereがtopと同じか、その中にある */
export function within(top: string, where: string, p: Flavor = path): boolean {
  if (top === '') return false;
  const rel = p.relative(p.resolve(top), p.resolve(where));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}

const SECRET = new Set(['.git', '.ssh', '.aws', '.gnupg', '.kiro', '.claude']);

/** 初めから書いたパスにしてもらう文。書き方は、PCの種類で違う */
export const fullPath = (p: Flavor = path): string =>
  `${p.sep === '/' ? '/' : 'C:\\'} から始まるパスを入力してください。`;

/** 書き方だけで分かる、使えない理由。ネットワークの先に触る前に確かめる */
export function badPath(dir: string, p: Flavor = path): string | null {
  if (dir === '') return 'フォルダのパスを入力してください。';
  if (/^[\\/]{2}/.test(dir))
    return 'ネットワーク上のフォルダは使えません。このPCの中のフォルダを指定してください。';
  return p.isAbsolute(dir) ? null : fullPath(p);
}

const isSystem = (at: string, g: Grounds, p: Flavor): boolean =>
  g.system.some((s) => within(s, at, p));
const system = (p: Flavor): string =>
  `${p.sep === '/' ? 'システム' : 'Windowsやプログラム'}のフォルダは使えません。別のフォルダを指定してください。`;
const OWN = 'このアプリが記録や作業用コピーに使うフォルダです。別のフォルダを指定してください。';
const ROOT =
  '既定のフォルダと同じか、それを含むフォルダは使えません。別のフォルダを指定してください。';

const secretIn = (at: string): string | null => {
  const secret = at.split(/[\\/]/).find((part) => SECRET.has(part.toLowerCase()));
  return secret === undefined
    ? null
    : `${secret} の中は使えません。別のフォルダを指定してください。`;
};

/** ワークスペースにもプロジェクトにも使えない理由 */
function commonRefusal(dir: string, g: Grounds, p: Flavor): string | null {
  const bad = badPath(dir, p);
  if (bad !== null) return bad;
  const at = p.resolve(dir);
  if (at === p.parse(at).root)
    return `${p.sep === '/' ? 'いちばん上のフォルダ（/）' : 'ドライブ全体'}は使えません。その中のフォルダを指定してください。`;
  if (isSystem(at, g, p)) return system(p);
  if (within(at, g.home, p)) {
    return 'ユーザーフォルダ全体は使えません。その中のフォルダを指定してください。';
  }
  const secret = secretIn(at);
  if (secret !== null) return secret;
  return g.own.some((o) => within(o, at, p) || within(at, o, p)) ? OWN : null;
}

/** ワークスペースに使えない理由。使えるならnull。dirはリンクをたどった後の場所 */
export function refusal(dir: string, g: Grounds, p: Flavor = path): string | null {
  const no = commonRefusal(dir, g, p);
  if (no !== null) return no;
  if (within(dir, g.root, p)) return ROOT;
  // 中にプロジェクトのフォルダがあると、そのプロジェクトの分まで変えたり、バックアップしたりする
  const held = g.projects.find((x) => within(dir, x.dir, p) && !within(x.dir, dir, p));
  return held === undefined
    ? null
    : `プロジェクト「${held.name}」のフォルダを含んでいるため、使えません。別のフォルダを指定してください。`;
}

/** プロジェクトのフォルダに使えない理由。g.projectsは、一覧にあるほかのプロジェクト */
export function projectRefusal(dir: string, g: Grounds, p: Flavor = path): string | null {
  return (
    commonRefusal(dir, g, p) ?? (within(dir, g.root, p) ? ROOT : null) ?? apartRefusal(dir, g, p)
  );
}

/**
 * ほかのプロジェクトやワークスペースと重なっていて、プロジェクトのフォルダに使えない理由。
 * 既定のフォルダは起動の時にも指定できるので、その中に作る時にも確かめる
 */
export function apartRefusal(
  dir: string,
  { projects, places }: Pick<Grounds, 'projects' | 'places'>,
  p: Flavor = path,
): string | null {
  return (
    overlap(dir, projects, p) ??
    // ワークスペースの作業が、このプロジェクトの成果物まで変えたり、バックアップしたりする
    insidePlace(
      dir,
      places.filter((x) => !within(dir, x.dir, p)),
      p,
    )
  );
}

/** ワークスペースの中にある理由 */
function insidePlace(dir: string, places: readonly Neighbor[], p: Flavor): string | null {
  const around = places.find((x) => within(x.dir, dir, p));
  return around === undefined
    ? null
    : `ワークスペース「${around.name}」のフォルダの中です。別のフォルダを指定してください。`;
}

/** 作業用コピーの保存先にできない理由。dirはリンクをたどった後の場所 */
export function storeRefusal(
  dir: string,
  { projects, places }: Pick<Grounds, 'projects' | 'places'>,
  p: Flavor = path,
): string | null {
  const no = overlap(dir, projects, p) ?? insidePlace(dir, places, p);
  if (no !== null) return no;
  const held = places.find((x) => within(dir, x.dir, p));
  return held === undefined
    ? null
    : `ワークスペース「${held.name}」のフォルダを含んでいます。別のフォルダを指定してください。`;
}

/** ほかのプロジェクトのフォルダと重なっている理由 */
export function overlap(
  dir: string,
  projects: readonly Neighbor[],
  p: Flavor = path,
): string | null {
  for (const x of projects) {
    const [inner, outer] = [within(x.dir, dir, p), within(dir, x.dir, p)];
    if (inner && outer)
      return `プロジェクト「${x.name}」が使っているフォルダです。別のフォルダを指定してください。`;
    if (inner || outer)
      return `プロジェクト「${x.name}」のフォルダ${inner ? 'の中です' : 'を含んでいます'}。別のフォルダを指定してください。`;
  }
  return null;
}

/** 既定のフォルダにできない理由。ドライブ全体やユーザーフォルダでもよい。中に、新しいフォルダを作るだけなので */
export function rootRefusal(dir: string, g: Grounds, p: Flavor = path): string | null {
  const bad = badPath(dir, p);
  if (bad !== null) return bad;
  const at = p.resolve(dir);
  if (isSystem(at, g, p)) return system(p);
  const secret = secretIn(at);
  if (secret !== null) return secret;
  if (g.own.some((o) => within(o, at, p))) return OWN;
  const around = g.projects.find((x) => within(x.dir, at, p));
  return around === undefined
    ? insidePlace(at, g.places, p)
    : `プロジェクト「${around.name}」のフォルダの中です。別のフォルダを指定してください。`;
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

/** まだないフォルダも含めて、上のほうのリンクをたどった場所 */
export function realAhead(dir: string): string {
  const real = realDir(dir);
  if (real !== null) return real;
  const up = path.dirname(dir);
  return up === dir ? dir : path.join(realAhead(up), path.basename(dir));
}

/** エクスプローラーの「パスのコピー」は、前後に「"」を付ける */
export const plainPath = (typed: string): string => typed.trim().replace(/^"(.*)"$/, '$1');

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

/** このフォルダか上のフォルダに、Gitの管理フォルダがあるか */
function insideRepo(dir: string): boolean {
  for (let at = dir; ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return true;
    if (path.dirname(at) === at) return false;
  }
}

/** Gitがリポジトリを読むのを断った時の、利用者に見せる理由。err は、Gitの知らせ */
export function gitRefusal(err: string): string {
  const head = 'Gitがこのフォルダのリポジトリを読めません。';
  const tail =
    'Gitのないフォルダとして扱うと、リポジトリのファイルを直接変えることになるため、使えません。';
  if (/dubious ownership/i.test(err)) {
    const allow = /git config --global --add safe\.directory [^\r\n]+/.exec(err)?.[0].trim();
    const how =
      allow === undefined
        ? 'Gitの設定 safe.directory で、このフォルダを許可してから、'
        : `このフォルダをGitで使ってよい時は、コマンド「${allow}」で許可してから、`;
    return `${head}フォルダの所有者が、今のユーザーと違います。${tail}${how}もう一度選んでください。`;
  }
  const said = err.trim().replaceAll(/\s+/g, ' ').slice(0, 200);
  return `${head}${tail}${said === '' ? '' : `Gitの知らせ: ${said}`}`;
}

/** Gitの写しで作業できる場所なら、その情報。できなければ、その理由（Gitの外なら空）。noは、追加を断る理由 */
export async function lookGit(
  dir: string,
): Promise<{ git: GitPlace | null; why: string; no?: string }> {
  const top = await tryGit(dir, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) {
    // リポジトリの中なのにGitが断った時は、黙ってGitなしにしない。元のファイルを直接変えることになる
    const err = top.err.toString();
    if (!/not a git repository/i.test(err) && insideRepo(dir))
      return { git: null, why: '', no: gitRefusal(err) };
    return { git: null, why: '' };
  }
  const real = realDir(path.resolve(top.out.toString().trim()));
  if (real === null) return { git: null, why: '' };
  if ((await tryGit(dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).code !== 0) {
    return { git: null, why: 'Gitのコミットが1つもないため、Gitなしのフォルダとして扱います。' };
  }
  const sub = path.relative(real, dir).split(path.sep).join('/');
  if (sub !== '') {
    const args = ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', `${sub}/`];
    const listed = await tryGit(real, ['--literal-pathspecs', ...args]);
    if (splitZero(listed.out.toString()).length === 0) {
      return {
        git: null,
        why: 'Gitで管理していないフォルダのため、Gitなしのフォルダとして扱います。',
      };
    }
  }
  const now = await tryGit(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const branch = now.out.toString().trim();
  return { git: { top: real, sub, base: branch === '' ? 'main' : branch }, why: '' };
}

/** フォルダの置かれ方についての注意 */
export function pathNotes(asked: string, dir: string): string[] {
  const notes: string[] = [];
  if (foldPath(path.resolve(asked)) !== foldPath(dir))
    notes.push(`リンク先、または正式なパスは ${dir} です。`);
  if (/onedrive/i.test(dir)) notes.push('OneDriveの中です。同期と重なると遅くなることがあります。');
  return notes;
}

/** フォルダのClaude Codeの設定に、道具の許可とは別に、いつも動くコマンドがあるか */
function runsAlone(dir: string): boolean {
  return ['settings.json', 'settings.local.json'].some((f) => {
    try {
      const all = Object.keys(
        asJson(parseJson(fs.readFileSync(path.join(dir, '.claude', f), 'utf8'))),
      );
      return all.some((k) => /^(apiKeyHelper|aws\w+|gcp\w+|otelHeadersHelper)$/.test(k));
    } catch {
      return false;
    }
  });
}

/** フォルダのClaude Codeの設定に、hooksがある */
function claudeHooks(dir: string): boolean {
  return ['settings.json', 'settings.local.json'].some((f) => {
    try {
      const all = asJson(parseJson(fs.readFileSync(path.join(dir, '.claude', f), 'utf8')));
      return Object.keys(asJson(all['hooks'])).length > 0;
    } catch {
      return false;
    }
  });
}

/** フォルダに、どれかのツールの設定フォルダがある */
export const hasToolFolder = (dir: string): boolean =>
  TOOL_IDS.some((id) => fs.existsSync(path.join(dir, TOOLS[id].folder)));

/** ツールが起動した時に読み込むもの */
export function toolNotes(dir: string): string[] {
  const has = (...f: string[]): boolean => fs.existsSync(path.join(dir, ...f));
  const { kiro, claude } = TOOLS;
  const held = TOOL_IDS.map((id) => TOOLS[id]).filter((t) => has(t.folder));
  const notes = held.map((t) => `${t.folder} があります。${t.name}が読み込みます。`);
  if (held.length === 0)
    notes.push(
      `ツールの設定フォルダ（${TOOL_IDS.map((id) => TOOLS[id].folder).join('、')}）はありません。`,
    );
  if (has(kiro.folder, 'hooks'))
    notes.push(
      `${kiro.folder} にhooksがあります。設定でhooksがオンの間は、${kiro.name}が確認なしで実行します。`,
    );
  if (claudeHooks(dir))
    notes.push(
      `${claude.folder} の設定にhooksがあります。設定でhooksがオンの間は、${claude.name}が確認なしで実行します。`,
    );
  if (runsAlone(dir))
    notes.push(
      `${claude.folder} の設定に、確認なしで実行されるコマンドがあります。${claude.name}で進める時は、内容を先に確かめてください。`,
    );
  return notes;
}

async function notesOf(asked: string, dir: string, git: GitPlace | null): Promise<string[]> {
  const notes = pathNotes(asked, dir);
  if (git !== null) {
    if (git.sub !== '') {
      notes.push(
        `リポジトリ ${git.top} の一部です。リポジトリ全体の作業用コピーを作り、${git.sub} で開始します。`,
      );
    }
    const dirty = await tryGit(git.top, ['status', '--porcelain=v1', '-z', '--untracked-files=no']);
    const n = splitZero(dirty.out.toString()).length;
    if (n > 0) notes.push(`コミットしていない変更が${n}件あります。作業用コピーには入りません。`);
    if (fs.existsSync(path.join(git.top, '.gitmodules'))) {
      notes.push('サブモジュールの中身は、作業用コピーに入りません。');
    }
  }
  // Gitに入れていないファイルは、作業用コピーを作る時に写す（addWorktree）。残るのは、入れてあるファイルの変更だけ
  for (const { folder } of TOOL_IDS.map((id) => TOOLS[id])) {
    if (git === null || !fs.existsSync(path.join(dir, folder))) continue;
    const args = [
      '--literal-pathspecs',
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=no',
      '--',
      folder,
    ];
    if (splitZero((await tryGit(dir, args)).out.toString()).length > 0)
      notes.push(
        `${folder} のファイルに、コミットしていない変更があります。作業用コピーでは、コミット済みの内容を使います。変更を使う時は、先にコミットしてください。`,
      );
  }
  return [...notes, ...toolNotes(dir)];
}

/** 場所を調べる。断る時は理由の文を返す */
export async function look(asked: string, g: Grounds): Promise<Look | string> {
  const plain = plainPath(asked);
  // ネットワークの場所は、触る前に断る
  const bad = badPath(plain);
  if (bad !== null) return bad;
  const dir = realDir(plain);
  if (dir === null) return 'フォルダが見つかりません。パスを確認してください。';
  const no = refusal(dir, g);
  if (no !== null) return no;
  const { git, why, no: unread } = await lookGit(dir);
  if (unread !== undefined) return unread;
  const notes = await notesOf(plain, dir, git);
  if (why !== '') notes.unshift(why);
  const size = git === null ? survey(dir) : null;
  if (size !== null && size.nested.length > 0) {
    const names = size.nested.slice(0, 5).join('、');
    notes.push(`中に別のリポジトリがあります（${names}）。そのGitの履歴はバックアップしません。`);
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
