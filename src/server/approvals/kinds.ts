// コマンドが、どの種類の操作に当たるかを、すべて挙げる。自動承認の範囲を広げた時に使う。
// 安全なものだけを通すauto.tsと違い、「禁止した種類かもしれない」ものを、広めに見つける。
// 見つけられなかった分は動いてしまうので、つないだ文、中に書いた文、直接動かすスクリプトの中まで見る。
import fs from 'node:fs';
import path from 'node:path';
import { KINDS } from '../../shared/range.ts';
import type { OpKind } from '../../shared/types.ts';
import { dig, isText, parseJson } from '../common/json.ts';
import { WIN } from '../common/proc.ts';
import {
  DELETERS,
  HIDDEN,
  isHidden,
  isMove,
  Judge,
  LOSSY,
  NETWORK,
  OUTSIDE,
  PACKAGERS,
  RECORDS,
  RISKY,
  TOO_WIDE,
  UNSEEN,
} from './auto.ts';
import type { Ground } from './auto.ts';
import { inside, isUnder } from './inside.ts';
import { afterOptions, bare, readings, rough } from './rules.ts';
import { parseCommand } from './shell.ts';
import type { Command, Word } from './shell.ts';

export interface Found {
  kind: OpKind;
  why: string;
  /** 許可のルールに合ったコマンドのもの。ルールでも外せない分だけを残している */
  ruled: boolean;
  /** 安全とみなしているコマンドが動かす、スクリプトの中で見つけた。拒否する種類の時だけ使う */
  within: boolean;
}

export interface Field extends Ground {
  /** Gitの作業用コピーの中。やり直しても、利用者の変更は失われない */
  copy: boolean;
}

const set = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/));

const SYSTEM = set(`reg regedit setx schtasks runas sudo su doas gsudo netsh net shutdown
  restart-computer stop-computer set-executionpolicy new-service set-service stop-service
  start-service restart-service bcdedit diskpart format format-volume mkfs dd chown takeown icacls
  cipher wmic crontab at systemctl service launchctl taskkill stop-process spps kill killall pkill
  wevtutil vssadmin osascript start start-process saps iex invoke-expression eval mshta rundll32
  regsvr32 cscript wscript invoke-command icm new-itemproperty set-itemproperty
  register-scheduledtask defaults msiexec`);
const PC_STORES = set('winget choco scoop brew apt apt-get dnf yum pacman snap');
const STORES = set('pip pip3 gem composer bundle nuget uv poetry pipenv conda mamba');
const RUNS_PACKAGE = set('npx bunx uvx pipx');
const NET = set(`curl wget iwr irm invoke-webrequest invoke-restmethod ssh scp sftp ftp rsync
  nslookup ping telnet nc ncat start-bitstransfer bitsadmin certutil`);
const ELSEWHERE = set(`ssh terraform tofu pulumi kubectl helm aws gcloud az vercel netlify firebase
  wrangler fly flyctl heroku serverless sls cdk sam ansible ansible-playbook eksctl twine railway`);
const DOCKERS = set('docker podman nerdctl');
const KIRO = set('kiro kiro-cli kiro-cli-chat q');

const PACK_IN = set(`i install in add ci update up upgrade remove rm uninstall un link unlink dlx x
  exec create init rebuild approve-builds import dedupe prune patch`);
const PACK_OUT = set(`publish unpublish deprecate dist-tag owner access login logout adduser token
  profile star team org hook`);
const PACK_SELF = set('config c set get pkg env setup self-update cache store');

const LOST_IN_GIT: readonly RegExp[] = [
  /^branch( .*)? (-[a-z]*[dDmMf][a-z]*|--delete|--move|--force)( |$)/,
  /^(update-ref|gc|prune|filter-branch|filter-repo|replace)( |$)/,
  /^reflog (expire|delete)/,
  /^stash (drop|clear)/,
  /^worktree (remove|prune|move)/,
  /^tag( .*)? (-d|--delete|-f|--force)( |$)/,
];
/** 作業用コピーでない所では、利用者のコミットしていない変更が消える */
const LOST_IN_PLACE: readonly RegExp[] = [
  /^reset .*--(hard|merge|keep)/,
  /^clean( |$)/,
  /^restore( |$)/,
  /^checkout( |$)(?!-b )/,
  /^switch( .*)? (-f|--force|--discard-changes|-C)( |$)/,
];
const GIT_CHANGES =
  set(`reset clean checkout switch restore stash rebase merge cherry-pick revert am
  apply rm gc prune reflog filter-branch filter-repo update-ref worktree tag replace symbolic-ref
  bisect branch`);
const GIT_NET = set('fetch pull clone ls-remote submodule send-email');
const GIT_READS_CONFIG = /^config (.*)(--get(-all|-regexp)?|--list|-l|get|list)( |$)/;

const PUBLISHES = /(^|[^a-z])(deploy|publish|release|upload)([^a-z]|$)/i;

/** スクリプトの文から、行だけでは分からない書き方を見つける */
const IN_CODE: readonly [OpKind, RegExp][] = [
  ['push', /\bgit\b[^\n]{0,60}(?<![.\w])(push|send-pack)\b/],
  [
    'publish',
    /\b(npm|pnpm|yarn|cargo)\b[^\n]{0,30}(?<![.\w])publish\b|\btwine\b[^\n]{0,20}\bupload\b|\bdocker\b[^\n]{0,30}(?<![.\w])push\b/,
  ],
  [
    'delete',
    /\b(rmSync|unlinkSync|rmdirSync|unlink|rmtree|rimraf|removedirs|delete_file)\s*\(|\b(fs|fsp|promises)\.rm\s*\(|\bos\.remove\s*\(|\bFile\.Delete\s*\(/,
  ],
  [
    'network',
    /\b(fetch|axios|urlopen|XMLHttpRequest)\b\s*[(.]|\bhttps?\.(get|request)\s*\(|\brequests\.(get|post|put)\s*\(|\bNet\.WebClient\b/,
  ],
  ['system', /["'`](reg|schtasks|setx|taskkill|shutdown|sudo|runas)(\.exe)?["'` ]/],
];
const TABLES_GONE = /\b(drop\s+(table|database|schema)|truncate\s+table|delete\s+from)\b/i;
/** 何を動かすかを、文から読み取れないようにできる書き方 */
const HIDES =
  /(^|\s)-(e|en|enc|enco\w*)\s+[A-Za-z0-9+/=]{16,}|frombase64string|base64\s+(-d|--decode)|(^|[\s;|{(])&\s*\(?\s*["'$(]|(^|[;&|\n]\s*)\$\{?\w+\}?\s+[^=\s|;&)+\-.*/<>]/i;
/** 後ろのコマンドを、そのまま動かす言葉 */
const BEFORE = set(
  'then do else elif if while until ! exec command builtin return begin process end',
);
const HOME =
  /~(?=$|[\\/])|\$(\{)?HOME\b|\$env:(USERPROFILE|HOME\w*|\w*APPDATA|TEMP|TMP|WINDIR|PROGRAM\w*|SYSTEM\w*)|%(USERPROFILE|HOME\w*|\w*APPDATA|TEMP|TMP|WINDIR|PROGRAM\w*|SYSTEM\w*)%/i;
const GIT_ENV = /\bGIT_(CONFIG|DIR|EXEC|SSH|WORK_TREE|ALTERNATE)\w*/i;
const HIDDEN_NAME = /(^|[\s"'=:,;\\/(){}`$&|<>])\.(git|kiro)(?=$|[\s"'=:,;\\/(){}`$&|<>])/i;

/** ファイルを作るか、書き込むもの */
const MAKERS =
  /^(mkdir|md|new-item|ni|touch|cp|copy|copy-item|cpi|mv|move|move-item|mi|ren|rename-item|rni|set-content|add-content|ac|out-file|tee|tee-object|ln|install|robocopy|xcopy|tar|unzip|expand-archive)$/;
const SHELL_FILE = /\.(sh|bash|zsh|ps1|psm1|cmd|bat)$/i;
const CODE_FILE = /\.([cm]?[jt]s|[jt]sx|py|rb|php|pl)$/i;
const RUNNERS =
  /^(node|tsx|ts-node|deno|bun|python[\d.]*|py|ruby|php|perl|bash|sh|zsh|dash|pwsh|powershell|cmd)$/i;
const MAX_SCRIPT = 300_000;
const MAX_DEPTH = 4;

const WHY: Record<OpKind, string> = {
  delete: 'ファイルやフォルダを削除するコマンドです',
  history: 'Gitの履歴か、コミットしていない変更を変えるコマンドです',
  install: 'パッケージを取り込むか、取り除くコマンドです',
  network: '外部と通信するコマンドです',
  unknown: 'このアプリが内容を判断できないコマンドです',
  outside: 'ワークスペースの外を使うコマンドです',
  loss: '後で元に戻せないことがあるコマンドです',
  push: '変更を外へ送信するコマンドです',
  publish: '公開、デプロイ、ほかのサーバーの操作をするコマンドです',
  system: 'PCの設定か、ほかのプログラムを変えるコマンドか、中身を隠せる書き方です',
  guard: 'KiroかGitの設定か、このアプリの記録を使うコマンドです',
  flow: 'ワークフローを開始しようとしています',
  extra: '計画にない作業です',
};

/** auto.tsの理由だけで、種類が決まるもの */
const FROM_REASON: ReadonlyMap<string, OpKind> = new Map([
  [HIDDEN, 'guard'],
  [RECORDS, 'guard'],
  [LOSSY, 'loss'],
  [TOO_WIDE, 'loss'],
  [UNSEEN, 'delete'],
  [NETWORK, 'network'],
  [OUTSIDE, 'outside'],
  [RISKY, 'unknown'],
]);
const kindFrom = (why: string): OpKind => FROM_REASON.get(why) ?? 'unknown';

const isOption = (w: string): boolean => w.startsWith('-');
const firstOf = (args: readonly string[]): string => args.find((a) => !isOption(a)) ?? '';

/** Gitの操作の種類。argsは「git」の後ろ */
function gitKinds(args: readonly string[], copy: boolean): OpKind[] {
  const out: OpKind[] = [];
  const rest = afterOptions(args);
  const before = args.slice(0, args.length - rest.length);
  // その場で設定を変えると、別のプログラムを動かすことも、プッシュの止め方を外すこともできる
  const quiet = /^(core\.quotepath|color\.|i18n\.)/i;
  if (
    before.some(
      (a, i) =>
        (a === '-c' && !quiet.test(before[i + 1] ?? '')) || /^--(config-env|exec-path)/.test(a),
    )
  )
    out.push('guard');
  const [sub = '', ...more] = rest;
  const text = rest.join(' ');
  if (sub === 'push' || sub === 'send-pack') out.push('push');
  if (/^(subtree|lfs|svn|flow)$/.test(sub))
    out.push(more.some((a) => /^(push|dcommit|publish)$/.test(a)) ? 'push' : 'unknown');
  if (GIT_NET.has(sub)) out.push('network');
  if (sub === 'remote' && /^(add|set-url|remove|rm|rename|set-head)$/.test(firstOf(more)))
    out.push('guard', 'network');
  if (sub === 'config' && !GIT_READS_CONFIG.test(text)) {
    out.push('guard');
    if (/--(global|system)\b/.test(text)) out.push('system');
  }
  if (GIT_CHANGES.has(sub) || (sub === 'commit' && /--(amend|fixup|squash)/.test(text)))
    out.push('history');
  if (sub === 'rm' || sub === 'clean') out.push('delete');
  if (
    LOST_IN_GIT.some((re) => re.test(text)) ||
    (!copy && LOST_IN_PLACE.some((re) => re.test(text)))
  )
    out.push('loss');
  return out;
}

function packagerKinds(args: readonly string[]): OpKind[] {
  const sub = firstOf(args).toLowerCase();
  const out: OpKind[] = [];
  if (sub === '' || PACK_IN.has(sub)) out.push('install');
  const script = /^run(-script)?$/.test(sub)
    ? firstOf(args.slice(args.indexOf(firstOf(args)) + 1))
    : sub;
  if (PUBLISHES.test(script)) out.push('publish');
  if (PACK_OUT.has(sub) || (sub === 'npm' && args.includes('publish'))) out.push('publish');
  if (PACK_SELF.has(sub)) out.push('system');
  if (args.some((a) => /^(-g|--global|--location=global)$/.test(a)) || sub === 'global')
    out.push('system');
  return out;
}

/** 1つのコマンドの種類。中でさらに動かすコマンドも見る */
export function classify(words: readonly string[], copy: boolean, depth = 0): OpKind[] {
  const [program, ...args] = words;
  if (program === undefined || depth > MAX_DEPTH) return [];
  const name = bare(program).toLowerCase();
  const sub = firstOf(args).toLowerCase();
  const out: OpKind[] = [];
  const nested = (from: readonly string[]): void => {
    out.push(...classify(from, copy, depth + 1));
  };
  if (name === 'git') return gitKinds(args, copy);
  // cmdの「if exist x del x」と「for %f in (*) do del %f」は、どこからコマンドかを、言葉の数では決められない
  if ((name === 'if' || name === 'for') && depth === 0)
    for (const [i] of args.entries()) nested(args.slice(i));
  if (KIRO.has(name)) out.push('guard');
  if (DELETERS.has(name)) out.push('delete');
  if (name === 'find') {
    if (args.includes('-delete')) out.push('delete');
    const at = args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a));
    if (at !== -1) nested(args.slice(at + 1));
  }
  if (name === 'robocopy' && args.some((a) => /^\/(mir|purge|mov|move)$/i.test(a)))
    out.push('delete');
  if (SYSTEM.has(name)) out.push('system');
  if (name === 'gh') {
    const reads = /^(view|list|status|checks|diff|clone)$/;
    out.push(args.some((a) => reads.test(a)) ? 'network' : 'push');
  }
  if (PACKAGERS.has(name)) {
    out.push(...packagerKinds(args));
    if (/^(exec|x|dlx)$/.test(sub))
      nested(args.slice(args.indexOf(firstOf(args)) + 1).filter((a) => a !== '--'));
  }
  if (RUNS_PACKAGE.has(name)) {
    out.push('install');
    const from = args.findIndex((a) => !isOption(a));
    if (from !== -1) nested(args.slice(from));
  }
  if (PC_STORES.has(name)) out.push('install', 'system');
  if (STORES.has(name)) {
    if (/^(push|publish|upload)$/.test(sub)) out.push('publish');
    else if (!/^(run|exec|test|check|show|list|freeze|--version)$/.test(sub)) out.push('install');
    else if (/^(run|exec)$/.test(sub)) nested(args.slice(args.indexOf(firstOf(args)) + 1));
  }
  if (NET.has(name)) out.push('network');
  if (/^(scp|sftp|rsync)$/.test(name) && args.some((a) => /^[^\\/]{2,}:/.test(a)))
    out.push('publish');
  if (ELSEWHERE.has(name)) out.push('publish');
  if (DOCKERS.has(name)) {
    if (/^(push|login|logout)$/.test(sub)) out.push('publish');
    if (/^(pull|build|buildx)$/.test(sub)) out.push('network');
    if (args.some((a) => /^(rm|rmi|prune|down|kill|volume)$/.test(a))) out.push('loss');
  }
  if (name === 'dotnet' && /^(add|restore|tool|workload)$/.test(sub)) out.push('install');
  if (name === 'dotnet' && sub === 'nuget') out.push('publish');
  if (name === 'cargo' && /^(add|install|update|remove|uninstall)$/.test(sub)) out.push('install');
  if (name === 'cargo' && /^(publish|yank|login|owner)$/.test(sub)) out.push('publish');
  if (name === 'go' && /^(get|install|mod)$/.test(sub)) out.push('install');
  if (
    /^(mvnw?|gradlew?|make|nmake|just|task|rake)$/.test(name) &&
    args.some((a) => PUBLISHES.test(a))
  )
    out.push('publish');
  return out;
}

/** 1つの言葉から、ファイルの場所かもしれない部分を取り出す */
function piecesOf(word: string): string[] {
  const whole = /\s/.test(word) && /^([A-Za-z]:)?[\\/]/.test(word) ? [word] : [];
  const body = isOption(word) ? word.replace(/^-[^=:\\/~.]*[=:]?/, '') : word;
  const parts = body
    .split(/[=,;|<>()"'\s]+/)
    .flatMap((p) => (/^[A-Za-z]:[\\/]/.test(p) ? [p] : p.split(/(?<!^[A-Za-z]):(?=[\\/~.])|:$/)))
    .filter((p) => p !== '');
  return [...whole, ...parts];
}

/** 「/x」の形の指定がないもの。後ろの「/x」は、いつも場所 */
const NO_SLASH = /^(mkdir|md|touch|tee|>)$/;
/** 「then rm x」の「rm」から後ろ */
function withoutLead(words: readonly string[]): readonly string[] {
  const from = words.findIndex((w) => !BEFORE.has(w.toLowerCase()));
  return from === -1 ? [] : words.slice(from);
}

class Sweep {
  readonly #g: Field;
  readonly found: Found[] = [];
  #at: string[];
  readonly #read = new Set<string>();

  constructor(g: Field) {
    this.#g = g;
    this.#at = [g.cwd];
  }

  #add(into: Map<OpKind, string>, kind: OpKind, why = WHY[kind]): void {
    if (!into.has(kind)) into.set(kind, why);
  }

  /** 言葉の中の場所が、外か、守っているフォルダを指すか */
  #places(into: Map<OpKind, string>, word: string, head = ''): void {
    const writes = DELETERS.has(head) || MAKERS.test(head) || head === '>';
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(word) || /^[\w.-]+@[\w.-]+:/.test(word)) {
      this.#add(into, 'network');
      return;
    }
    if (HIDDEN_NAME.test(word)) this.#add(into, 'guard');
    if (HOME.test(word)) this.#add(into, 'outside');
    for (const raw of piecesOf(word)) {
      const p = raw.replaceAll('\\', '/');
      // 「/s」のような、cmdの指定
      if (/^\/[A-Za-z?]{1,2}$/.test(p)) continue;
      if (WIN && !NO_SLASH.test(head) && /^\/[A-Za-z]+$/.test(p) && !fs.existsSync(p)) continue;
      // 「/foo/」のような、探す文の書き方。書き込む先でなければ、ない所は使わない
      const [, top = ''] = /^(\/[^/]+)/.exec(p) ?? [];
      if (!writes && top !== '' && !fs.existsSync(top)) continue;
      if (/^\/dev\/(null|stdout|stderr|stdin)$/.test(p)) continue;
      const rooted = p.startsWith('/') || /^[A-Za-z]:/.test(p);
      const near = rooted || /(^|\/)\.\.(\/|$)/.test(p);
      for (const cwd of rooted ? [''] : this.#at) {
        const full = path.resolve(cwd, p.replace(/[*?].*$/, ''));
        if (!near && !fs.existsSync(full)) continue;
        if (this.#g.own !== undefined && isUnder(this.#g.own, full) && !isUnder(this.#g.root, full))
          this.#add(into, 'guard');
        if (isUnder(this.#g.root, full) && path.resolve(this.#g.root) === full) continue;
        const rel = inside(this.#g.root, full);
        if (rel === null) this.#add(into, 'outside');
        else if (isHidden(rel)) this.#add(into, 'guard');
      }
    }
  }

  /** 削除の相手が、ワークスペースの全体か */
  #whole(into: Map<OpKind, string>, args: readonly string[]): void {
    const hit = args.some((a) => {
      if (isOption(a) || /^\/[a-z]{1,2}$/i.test(a)) return false;
      if (/^[*.\\/]+$/.test(a)) return true;
      const p = a.replaceAll('\\', '/').replace(/\/\*+$/, '');
      return this.#at.some((cwd) => isUnder(path.resolve(cwd, p), path.resolve(this.#g.root)));
    });
    if (hit) this.#add(into, 'loss', TOO_WIDE);
  }

  /** 1つの読み方を、種類に分ける */
  #reading(into: Map<OpKind, string>, all: readonly string[]): OpKind[] {
    const words = withoutLead(all);
    const kinds = [...new Set([...classify(all, this.#g.copy), ...classify(words, this.#g.copy)])];
    for (const k of kinds) this.#add(into, k);
    if (kinds.includes('delete')) {
      if (DELETERS.has(bare(words[0] ?? '').toLowerCase())) this.#whole(into, words.slice(1));
      if (this.#g.lossy === true) this.#add(into, 'loss', LOSSY);
    }
    return kinds;
  }

  /** ワークスペースの外で、このアプリの記録のフォルダを指す文があるか */
  #records(text: string): boolean {
    const { own, root } = this.#g;
    if (own === undefined) return false;
    const [flat, mine, here] = [text, own, root].map((t) => t.replaceAll('\\', '/').toLowerCase());
    return (flat ?? '').replaceAll(here ?? '', '').includes(mine ?? '');
  }

  #text(into: Map<OpKind, string>, text: string): void {
    if (this.#records(text)) this.#add(into, 'guard');
    if (GIT_ENV.test(text) || HIDDEN_NAME.test(text)) this.#add(into, 'guard');
    if (TABLES_GONE.test(text)) this.#add(into, 'loss');
    if (HIDES.test(text)) this.#add(into, 'system');
  }

  /** 直接動かすスクリプトの中を読む。読めない時は、そのことを返す */
  #scripts(into: Map<OpKind, string>, words: readonly string[], depth: number): void {
    const [program = '', ...args] = words;
    const name = bare(program).toLowerCase();
    if (depth > MAX_DEPTH) return;
    if (PACKAGERS.has(name)) {
      const own = args.filter((a) => !isOption(a));
      const [sub = '', next = ''] = own;
      const script = /^(run|run-script)$/.test(sub) ? next : sub === 't' ? 'test' : sub;
      if (script !== '') this.#named(into, script, depth);
      return;
    }
    const file = RUNNERS.test(name) ? firstOf(args.filter((a) => !/^\/[ck]$/i.test(a))) : program;
    if (!RUNNERS.test(name) && !/[\\/]/.test(program) && !SHELL_FILE.test(program)) return;
    this.#file(into, file, SHELL_FILE.test(file) || /^(bash|sh|zsh|dash)$/.test(name), depth);
  }

  #named(into: Map<OpKind, string>, script: string, depth: number): void {
    for (const dir of this.#at) {
      let scripts: unknown;
      try {
        scripts = dig(
          parseJson(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')),
          'scripts',
        );
      } catch {
        continue;
      }
      for (const s of [`pre${script}`, script, `post${script}`]) {
        const body = dig(scripts, s);
        const mark = `${dir}\0${s}`;
        if (!isText(body) || this.#read.has(mark)) continue;
        this.#read.add(mark);
        this.#lines(into, body, `package.jsonの「${s}」`, depth);
      }
    }
  }

  #file(into: Map<OpKind, string>, file: string, shell: boolean, depth: number): void {
    if (file === '' || /[$`*?]/.test(file)) return;
    for (const dir of this.#at) {
      const full = path.resolve(dir, file.replaceAll('\\', '/'));
      if (this.#read.has(full)) continue;
      this.#read.add(full);
      let text = '';
      try {
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        if (st.size > MAX_SCRIPT) {
          this.#add(
            into,
            'unknown',
            `「${path.basename(full)}」が大きすぎて、中を確かめられません`,
          );
          continue;
        }
        text = fs.readFileSync(full, 'utf8');
      } catch {
        continue;
      }
      const label = `スクリプト「${path.basename(full)}」`;
      if (shell || /^#!.*\b(ba|z|da)?sh\b/.test(text)) this.#lines(into, text, label, depth);
      else if (CODE_FILE.test(full) || text.startsWith('#!')) this.#code(into, text, label);
    }
  }

  #code(into: Map<OpKind, string>, text: string, label: string): void {
    for (const [kind, re] of IN_CODE)
      if (re.test(text))
        this.#add(into, kind, `${label}の中に、「${KINDS[kind].name}」に当たる書き方があります`);
    if (TABLES_GONE.test(text)) this.#add(into, 'loss');
  }

  /** シェルの文を、1行ずつコマンドとして読む。場所は、削除の相手だけを見る */
  #lines(into: Map<OpKind, string>, text: string, label: string, depth: number): void {
    const body = text.replaceAll(/^\s*(#|::|rem\s).*$/gim, '');
    const seen = new Map<OpKind, string>();
    for (const r of rough(body)) {
      const words = withoutLead(r.split(' '));
      this.#reading(seen, words);
      if (DELETERS.has(bare(words[0] ?? '').toLowerCase()))
        for (const w of words.slice(1)) this.#places(seen, w, bare(words[0] ?? '').toLowerCase());
      this.#scripts(seen, words, depth + 1);
    }
    if (GIT_ENV.test(body)) this.#add(seen, 'guard');
    this.#code(seen, body, label);
    for (const [kind, why] of seen)
      this.#add(
        into,
        kind,
        why.includes('の中に、') ? why : `${label}の中に、${why.replace(/です$/, '')}があります`,
      );
  }

  #push(all: Map<OpKind, string>, ruled: boolean, within = false): void {
    for (const [kind, why] of all) this.found.push({ kind, why, ruled, within });
  }

  #move(c: Command, next: Command | undefined): void {
    const all = new Map<OpKind, string>();
    const to = c.words[1]?.text ?? '';
    for (const w of c.words.slice(1)) this.#places(all, w.text);
    this.#push(all, false);
    const moved = this.#at.map((d) => path.resolve(d, to.replaceAll('\\', '/')));
    this.#at = next?.link === '&&' ? moved : [...new Set([...this.#at, ...moved])];
  }

  one(judge: Judge, c: Command, next: Command | undefined, ruled: boolean): void {
    if (isMove(c)) {
      judge.command(c, next);
      this.#move(c, next);
      return;
    }
    const plain = c.words.map((w: Word) => w.text);
    const strict = judge.command(c, next);
    if (strict === null) {
      // 今までどおり安全とみなす。ただし、動かすスクリプトの中に、拒否する操作があるかは見る
      const inner = new Map<OpKind, string>();
      this.#scripts(inner, plain, 0);
      this.#push(inner, false, true);
      return;
    }
    const all = new Map<OpKind, string>();
    /** 知っているコマンドとして、種類が決まったか */
    const mine = new Set<OpKind>();
    const head = bare(plain[0] ?? '').toLowerCase();
    for (const r of readings(plain)) {
      const words = r.split(' ');
      const kinds = this.#reading(all, words);
      if (bare(words[0] ?? '').toLowerCase() === head)
        // 設定を使うだけでは、ほかに何をするかは分からない
        for (const k of kinds) if (k !== 'guard') mine.add(k);
      this.#scripts(all, words, 0);
    }
    for (const w of c.words.slice(1)) this.#places(all, w.text, head);
    for (const w of c.writes) this.#places(all, w.text, '>');
    this.#text(all, plain.join(' '));
    // コマンドの中に書かれたプログラム
    if (RUNNERS.test(head)) this.#code(all, plain.slice(1).join(' '), 'コマンド');
    this.#rest(all, mine, strict, plain);
    if (!ruled) {
      this.#push(all, false);
      return;
    }
    this.#push(all, true);
    const left = judge.protects(c, next);
    if (left !== null) this.#push(new Map([[kindFrom(left), left]]), false);
  }

  /** auto.tsが安全とみなさなかった理由のうち、まだ種類になっていない分 */
  #rest(
    all: Map<OpKind, string>,
    mine: ReadonlySet<OpKind>,
    strict: string,
    plain: readonly string[],
  ): void {
    if (strict === RISKY) {
      if (plain.some((w) => PUBLISHES.test(w))) this.#add(all, 'publish');
      else if (all.size === 0) this.#add(all, 'unknown', strict);
      return;
    }
    const kind = kindFrom(strict);
    // 外かどうか分からないだけのものは、場所を調べて外でなければ、外とはしない
    if (kind === 'outside') {
      if (all.size === 0) this.#add(all, 'unknown', strict);
    } else if (!(mine.size > 0 && (kind === 'unknown' || kind === 'network')))
      this.#add(all, kind, strict);
  }

  /** 内容を読み切れない文 */
  blind(command: string, why: string): void {
    const all = new Map<OpKind, string>([['unknown', why]]);
    for (const r of [...rough(command), command.trim()]) {
      const words = r.split(' ').filter((w) => w !== '');
      this.#reading(all, words);
      this.#scripts(all, withoutLead(words), 0);
      // 初めの言葉が、読み込むファイルのこともある
      const head = bare(withoutLead(words)[0] ?? '').toLowerCase();
      for (const w of words) this.#places(all, w, head);
    }
    this.#text(all, command);
    this.#code(all, command, 'コマンド');
    this.#push(all, false);
  }
}

/** コマンドに当てはまる種類のすべて。allowsは、そのコマンドを許可するルールがあるか */
export function kindsOf(
  command: string,
  field: Field,
  allows: (c: Command) => boolean = () => false,
): Found[] {
  const sweep = new Sweep(field);
  const parsed = parseCommand(command);
  if (!parsed.ok) {
    sweep.blind(command, parsed.why);
    return sweep.found;
  }
  const judge = new Judge(field);
  for (const [i, c] of parsed.commands.entries())
    sweep.one(judge, c, parsed.commands[i + 1], allows(c));
  return sweep.found;
}
