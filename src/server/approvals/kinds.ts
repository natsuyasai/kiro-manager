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
  CHANGES,
  DELETERS,
  HIDDEN,
  isHidden,
  isMove,
  Judge,
  LOSSY,
  mayHide,
  NETWORK,
  OUTSIDE,
  RECORDS,
  RISKY,
  TOO_WIDE,
  twinOf,
  TWINS,
  UNSEEN,
} from './auto.ts';
import type { Ground } from './auto.ts';
import { inside, isUnder } from './inside.ts';
import { spread } from './patterns.ts';
import {
  bare,
  BEFORE,
  carried,
  gitParts,
  isCarrier,
  isEncoded,
  PACK_IN,
  PACK_OUT,
  PACK_SELF,
  PACKAGERS,
  readings,
  readsInput,
  rough,
  RUNS_PACKAGE,
  selfReadings,
  subsAt,
} from './wraps.ts';
import type { Named } from './wraps.ts';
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
const NET = set(`curl wget iwr irm invoke-webrequest invoke-restmethod ssh scp sftp ftp rsync
  nslookup ping telnet nc ncat start-bitstransfer bitsadmin certutil`);
const ELSEWHERE = set(`ssh terraform tofu pulumi kubectl helm aws gcloud az vercel netlify firebase
  wrangler fly flyctl heroku serverless sls cdk sam ansible ansible-playbook eksctl twine railway`);
const DOCKERS = set('docker podman nerdctl');
const TOOLS_THEMSELVES = set('kiro kiro-cli kiro-cli-chat q claude');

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
  /(^|\s)-(e|ec|en|enc|enco\w*)\s+[A-Za-z0-9+/=]{16,}|frombase64string|base64\s+(-d|--decode)|(^|[\s;|{(])&\s*\(?\s*["'$(]|(^|[;&|\n]\s*)\$\{?\w+\}?\s+[^=\s|;&)+\-.*/<>]/i;
const HOME =
  /~(?=$|[\\/])|\$(\{)?HOME\b|\$env:(USERPROFILE|HOME\w*|\w*APPDATA|TEMP|TMP|WINDIR|PROGRAM\w*|SYSTEM\w*)|%(USERPROFILE|HOME\w*|\w*APPDATA|TEMP|TMP|WINDIR|PROGRAM\w*|SYSTEM\w*)%/i;
const GIT_ENV = /\bGIT_(CONFIG|DIR|EXEC|SSH|WORK_TREE|ALTERNATE)\w*/i;
const HIDDEN_NAME = /(^|[\s"'=:,;\\/(){}`$&|<>])\.(git|kiro|claude)(?=$|[\s"'=:,;\\/(){}`$&|<>])/i;

/** ファイルを作るか、書き込むもの */
const MAKERS =
  /^(mkdir|md|new-item|ni|touch|cp|copy|copy-item|cpi|mv|move|move-item|mi|ren|rename-item|rni|set-content|add-content|ac|out-file|tee|tee-object|ln|install|robocopy|xcopy|tar|unzip|expand-archive)$/;
/** 実行するまで、何を指すかが決まらない書き方 */
const UNSET = /[$`%[\]]/;
/** findの、見つけるものを絞らない指定 */
const FIND_ALL =
  /^-(delete|depth|d|print0?|mindepth|maxdepth|type|xdev|mount|follow|exec|execdir|ok|okdir)$/;
const SHELL_FILE = /\.(sh|bash|zsh|ps1|psm1|cmd|bat)$/i;
const CODE_FILE = /\.([cm]?[jt]s|[jt]sx|py|rb|php|pl)$/i;
const RUNNERS =
  /^(node|tsx|ts-node|deno|bun|python[\d.]*|py|ruby|php|perl|bash|sh|zsh|dash|pwsh|powershell|cmd)$/i;
const MAX_SCRIPT = 300_000;
const MAX_DEPTH = 4;

const FED = 'ほかのコマンドの出力か、ファイルの中身を、プログラムとして実行する書き方です';
const LOST = '移動先のフォルダが分からず、後ろのコマンドがどこで動くかを確かめられません';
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
  guard: 'ツールかGitの設定か、このアプリの記録を使うコマンドです',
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
  [FED, 'system'],
  [NETWORK, 'network'],
  [OUTSIDE, 'outside'],
  [RISKY, 'unknown'],
  // 別名としては安全で、別のプログラムとして読んだ時だけの理由
  ...Object.values(TWINS).map((t): [string, OpKind] => [t.why, t.kind]),
]);
/** 許可のルールがあっても、確認か拒否が残る種類 */
const KEPT: ReadonlySet<OpKind> = new Set(['guard']);
const kindFrom = (why: string): OpKind => FROM_REASON.get(why) ?? 'unknown';

const isOption = (w: string): boolean => w.startsWith('-');
const firstOf = (args: readonly string[]): string => args.find((a) => !isOption(a)) ?? '';

/** Gitの操作の種類。restは、操作の名前から後ろ */
function gitSub(rest: readonly string[], copy: boolean): OpKind[] {
  const out: OpKind[] = [];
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

/** Gitの操作の種類。argsは「git」の後ろ */
function gitKinds(args: readonly string[], copy: boolean): OpKind[] {
  const out: OpKind[] = [];
  const { rests, before, odd } = gitParts(args);
  // その場で設定を変えると、別のプログラムを動かすことも、プッシュの止め方を外すこともできる
  const quiet = /^(core\.quotepath|color\.|i18n\.)/i;
  if (
    before.some(
      (a, i) =>
        (a === '-c' && !quiet.test(before[i + 1] ?? '')) || /^--(config-env|exec-path=)/.test(a),
    )
  )
    out.push('guard');
  // 知らないオプションは、次の言葉を値として取るかもしれない。どちらの読み方の種類も挙げる。
  // 名前空間などを変えるオプションも、いつもの操作と同じとは言い切れない
  if (odd || before.some((a) => /^--(namespace|super-prefix|config-env|attr-source)$/.test(a)))
    out.push('unknown');
  for (const rest of rests) out.push(...gitSub(rest, copy));
  return out;
}

function packagerKinds(args: readonly string[]): OpKind[] {
  const out: OpKind[] = [];
  const starts = subsAt(args);
  if (starts.length === 0) out.push('install');
  // 値を取るかもしれないオプションの後ろは、どれが操作の名前かを言い切れない
  if (starts.length > 1) out.push('unknown');
  // オプションの値を、操作の名前と取り違えないように、操作の名前になりうる言葉のすべてで見る
  for (const at of starts) {
    const sub = (args[at] ?? '').toLowerCase();
    const rest = args.slice(at + 1);
    if (PACK_IN.has(sub)) out.push('install');
    const script = /^run(-script)?$/.test(sub) ? firstOf(rest) : sub;
    if (PUBLISHES.test(script)) out.push('publish');
    if (PACK_OUT.has(sub) || (sub === 'npm' && rest.includes('publish'))) out.push('publish');
    if (PACK_SELF.has(sub) || sub === 'global') out.push('system');
  }
  if (args.some((a) => /^(-g|--global|--location=global)$/.test(a))) out.push('system');
  return out;
}

/**
 * 1つのコマンドの種類。中に書いた別のコマンドは、readingsが取り出した読み方を、
 * 1つずつここに渡して調べる
 */
export function classify(words: readonly string[], copy: boolean, named?: Named): OpKind[] {
  const [program, ...args] = words;
  if (program === undefined) return [];
  const name = bare(program).toLowerCase();
  const sub = firstOf(args).toLowerCase();
  const out: OpKind[] = [];
  if (name === 'git') return gitKinds(args, copy);
  const inner = carried(words, named, false);
  // 「sls」と「ni」は、シェルによって別のプログラム。厳しいほうの読み方の種類も挙げる
  const twin = twinOf(name);
  if (twin !== null) out.push(twin.kind);
  if (TOOLS_THEMSELVES.has(name)) out.push('guard');
  if (DELETERS.has(name)) out.push('delete');
  if (name === 'find' && args.includes('-delete')) out.push('delete');
  if (name === 'robocopy' && args.some((a) => /^\/(mir|purge|mov|move)$/i.test(a)))
    out.push('delete');
  if (SYSTEM.has(name) || isEncoded(name, args)) out.push('system');
  if (name === 'gh') {
    // 何をするかは、初めの2つの言葉で決まる。題名や本文の言葉では決めない
    const [group = '', action = ''] = args;
    const reads = /^(view|list|status|checks|diff|clone)$/;
    out.push(group === 'status' || reads.test(action) ? 'network' : 'push');
  }
  if (PACKAGERS.has(name)) out.push(...packagerKinds(args));
  if (RUNS_PACKAGE.has(name)) out.push('install');
  // 「pnpm changeset publish」のように、動かすプログラムが公開をする
  if (PACKAGERS.has(name) || RUNS_PACKAGE.has(name))
    if (inner.some((w) => w.slice(0, 2).some((a) => !isOption(a) && PUBLISHES.test(a))))
      out.push('publish');
  if (PC_STORES.has(name)) out.push('install', 'system');
  if (STORES.has(name)) {
    if (/^(push|publish|upload)$/.test(sub)) out.push('publish');
    else if (!/^(run|exec|test|check|show|list|freeze|--version)$/.test(sub)) out.push('install');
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

/** 受け取ったものを、画面に出すだけの指定 */
const SHOWS =
  /^-[sSLfIikv]+$|^--(silent|show-error|location|head|fail|include|insecure|verbose|heads|tags|refs|quiet)$/;
/** 読むだけの通信か。ファイルに書く指定も、受け取ったものを動かす指定もないもの */
function onlyFetches(c: Command): boolean {
  if (c.writes.length > 0) return false;
  const [program = '', ...args] = c.words.map((w) => w.text);
  const name = bare(program).toLowerCase();
  if (name === 'ping' || name === 'nslookup') return args.every((a) => !/[\\/]/.test(a));
  // 値を取る指定がなければ、残りの言葉は、どれも取りに行く先
  if (name === 'curl') return args.every((a) => !isOption(a) || SHOWS.test(a));
  if (name === 'git')
    return args[0] === 'ls-remote' && args.slice(1).every((a) => !isOption(a) || SHOWS.test(a));
  if (name !== 'gh') return false;
  const [group = '', action = ''] = args;
  return group === 'status' || /^(view|list|status|checks|diff)$/.test(action);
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
  readonly #scriptsIn = new Map<string, unknown>();

  constructor(g: Field) {
    this.#g = g;
    this.#at = [g.cwd];
  }

  /** dirのpackage.jsonに書いてあるスクリプト */
  #scriptsOf(dir: string): unknown {
    if (!this.#scriptsIn.has(dir)) {
      let scripts: unknown = null;
      try {
        scripts = dig(
          parseJson(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')),
          'scripts',
        );
      } catch {
        // package.jsonがないか、読めない
      }
      this.#scriptsIn.set(dir, scripts);
    }
    return this.#scriptsIn.get(dir);
  }

  /** 今いるかもしれない場所のすべてで、その名前のスクリプトがあるか */
  readonly #named: Named = (script) =>
    this.#at.every((dir) => isText(dig(this.#scriptsOf(dir), script)));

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
    // 「.gi?」や「.{git,x}」は、広げると守っているフォルダを指す。shでは「\」は次の文字を守る印
    const forms = [word, word.replaceAll('\\', '')].flatMap((w) => spread(w));
    if (forms.some((w) => HIDDEN_NAME.test(w) || mayHide(w))) this.#add(into, 'guard');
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
      if (/^[*?.\\/]+$/.test(a)) return true;
      const p = a.replaceAll('\\', '/').replace(/\/[*?]+$/, '');
      return this.#at.some((cwd) => isUnder(path.resolve(cwd, p), path.resolve(this.#g.root)));
    });
    if (hit) this.#add(into, 'loss', TOO_WIDE);
  }

  /** 1つの読み方を、種類に分ける。見つけた種類と理由を返す */
  #reading(into: Map<OpKind, string>, all: readonly string[]): Map<OpKind, string> {
    const words = withoutLead(all);
    const { copy } = this.#g;
    const seen = new Map<OpKind, string>();
    // 2つの読み方がある名前は、どちらの読み方かが分かる理由を先に置く
    const twin = twinOf(bare(words[0] ?? '').toLowerCase());
    if (twin !== null) this.#add(seen, twin.kind, twin.why);
    for (const k of [...classify(all, copy, this.#named), ...classify(words, copy, this.#named)])
      this.#add(seen, k);
    if (seen.has('delete')) {
      const head = bare(words[0] ?? '').toLowerCase();
      const args = words.slice(1);
      if (DELETERS.has(head)) {
        // 「一覧 | Remove-Item」のように、消すものを前のコマンドから受け取る
        const targets = args.filter((a) => !isOption(a) && !/^\/[a-z]{1,2}$/i.test(a));
        // 変数や「[a-z]*」は、実行するまで、何を指すかが決まらない
        if (targets.length === 0 || targets.some((a) => UNSET.test(a)))
          this.#add(seen, 'loss', UNSEEN);
        else this.#whole(seen, args);
      }
      if (head === 'find') {
        // 探し始める場所は、初めのオプションより前に書く。書かなければ、今いる場所
        const until = args.findIndex((a) => /^[-(!]/.test(a));
        const from = args.slice(0, until === -1 ? args.length : until);
        // 名前などで絞っていれば、全体ではない
        const narrows = args.slice(from.length).some((a) => /^[-(!]/.test(a) && !FIND_ALL.test(a));
        if (!narrows && from.length === 0) this.#add(seen, 'loss', TOO_WIDE);
        else if (!narrows) this.#whole(seen, from);
      }
      if (this.#g.lossy === true) this.#add(seen, 'loss', LOSSY);
    }
    for (const [k, why] of seen) this.#add(into, k, why);
    return seen;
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
      // 「-C フォルダ」のように、別のフォルダのpackage.jsonを使う指定
      const dirs = args.flatMap((a, i) => {
        const [, joined] = /^--(?:dir|prefix|cwd)=(.+)$/.exec(a) ?? [];
        if (joined !== undefined) return [joined];
        return /^(-C|--dir|--prefix|--cwd)$/.test(a) ? [args[i + 1] ?? ''] : [];
      });
      for (const at of subsAt(args)) {
        const sub = args[at] ?? '';
        const next = firstOf(args.slice(at + 1));
        const script = /^(run|run-script)$/.test(sub) ? next : sub === 't' ? 'test' : sub;
        if (script !== '') this.#script(into, script, depth, dirs);
      }
      return;
    }
    const file = RUNNERS.test(name) ? firstOf(args.filter((a) => !/^\/[ck]$/i.test(a))) : program;
    if (!RUNNERS.test(name) && !/[\\/]/.test(program) && !SHELL_FILE.test(program)) return;
    this.#file(into, file, SHELL_FILE.test(file) || /^(bash|sh|zsh|dash)$/.test(name), depth);
  }

  #script(into: Map<OpKind, string>, script: string, depth: number, dirs: string[]): void {
    const others = this.#at.flatMap((d) => dirs.map((to) => path.resolve(d, to)));
    for (const dir of [...this.#at, ...others]) {
      const scripts = this.#scriptsOf(dir);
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
    for (const r of rough(body, 0, this.#named)) {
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

  /** 中に書いた「cd」のうち、移動先を書き方から決められないもの */
  #lostMove(into: Map<OpKind, string>, all: readonly string[]): void {
    const [head = '', to, ...rest] = withoutLead(all);
    if (!/^(cd|set-location)$/.test(bare(head).toLowerCase())) return;
    if (to === undefined || rest.length > 0 || isOption(to) || /[*?~]/.test(to) || UNSET.test(to))
      this.#add(into, 'outside', LOST);
  }

  /** whyは、auto.tsが、この移動を安全とみなさなかった理由 */
  #move(c: Command, next: Command | undefined, why: string | null): void {
    const all = new Map<OpKind, string>();
    const to = c.words[1]?.text ?? '';
    for (const w of c.words.slice(1)) this.#places(all, w.text);
    // 追えない移動の後ろは、どこで動くか分からない。ワークスペースの外で動くものとして扱う
    if (why !== null) {
      const kind = FROM_REASON.get(why) ?? 'outside';
      this.#add(all, kind, kind === 'outside' && why !== OUTSIDE ? LOST : why);
    }
    this.#push(all, false);
    const moved = this.#at.map((d) => path.resolve(d, to.replaceAll('\\', '/')));
    this.#at = next?.link === '&&' ? moved : [...new Set([...this.#at, ...moved])];
  }

  one(judge: Judge, c: Command, next: Command | undefined, ruled: boolean): void {
    if (isMove(c)) {
      this.#move(c, next, judge.command(c, next));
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
    /** 包んだコマンドの中で見つけた、元に戻せない操作。包むコマンドのルールでは、許可にならない */
    const deep = new Map<OpKind, string>();
    const head = bare(plain[0] ?? '').toLowerCase();
    const self = new Set(selfReadings(plain));
    /** 「pnpm exec」や「if exist」のすぐ後ろのコマンド。その種類は、このコマンドの種類として数える */
    const near = new Set(
      isCarrier(head) || (PACKAGERS.has(head) && !/^(exec|x|dlx)$/.test(firstOf(plain.slice(1))))
        ? []
        : carried(plain, this.#named).flatMap((w) => selfReadings(w)),
    );
    /**
     * 「pnpm 名前」の先のプログラムで見つけた種類。スクリプトかもしれないので、
     * 判断できないコマンドとして残す分（#rest）を決めた後に足す
     */
    const late = new Map<OpKind, string>();
    for (const r of readings(plain, 0, this.#named)) {
      const words = r.split(' ');
      const known = self.has(r) || near.has(r);
      const into = PACKAGERS.has(head) && !known ? late : all;
      const seen = this.#reading(into, words);
      const first = bare(words[0] ?? '').toLowerCase();
      // 2つの読み方がある名前は、種類が1つに決まったとは言えない。別名として読んだ時の理由も残す
      if (twinOf(first) === null && (first === head || near.has(r)))
        // 設定を使うだけでは、ほかに何をするかは分からない
        for (const k of seen.keys()) if (k !== 'guard') mine.add(k);
      const loss = seen.get('loss');
      if (!self.has(r) && loss !== undefined) this.#add(deep, 'loss', loss);
      this.#lostMove(into, words);
      this.#scripts(into, words, 0);
    }
    for (const w of c.words.slice(1)) this.#places(all, w.text, head);
    for (const w of c.writes) this.#places(all, w.text, '>');
    this.#text(all, plain.join(' '));
    // コマンドの中に書かれたプログラム
    if (RUNNERS.test(head)) this.#code(all, plain.slice(1).join(' '), 'コマンド');
    // 前のコマンドの出力を、そのまま動かす
    if (c.link === '|' && readsInput(plain)) this.#add(all, 'system', FED);
    this.#rest(all, mine, strict, plain);
    for (const [k, why] of late) this.#add(all, k, why);
    // 調査だけの作業では、読むだけの通信のほかは、通信でも、何かを変えるかもしれない（git pull、curl -o）
    if (this.#g.reading && !onlyFetches(c)) this.#add(all, 'unknown', CHANGES);
    if (!ruled) {
      this.#push(all, false);
      return;
    }
    // 設定と記録、全体の削除、消すものが分からない削除は、ルールでは許可にならない
    const kept = new Map(
      [...all].filter(
        ([k, why]) => KEPT.has(k) || (k === 'loss' && (why === TOO_WIDE || why === UNSEEN)),
      ),
    );
    for (const [k, why] of deep) this.#add(kept, k, why);
    this.#push(new Map([...all].filter(([k]) => !kept.has(k))), true);
    this.#push(kept, false);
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
    const fed = /[|<]/.test(command);
    for (const r of [...rough(command, 0, this.#named), command.trim()]) {
      const words = r.split(' ').filter((w) => w !== '');
      this.#reading(all, words);
      this.#lostMove(all, words);
      const lead = withoutLead(words);
      this.#scripts(all, lead, 0);
      // 初めの言葉が、読み込むファイルのこともある
      const head = bare(lead[0] ?? '').toLowerCase();
      for (const w of words) this.#places(all, w, head);
      if (fed && readsInput(lead)) this.#add(all, 'system', FED);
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

/** Gitのプッシュか。包んだ書き方と、引用符で切った書き方も、種類を調べる時と同じ読み方で見つける */
export function gitPushes(command: string): boolean {
  const parsed = parseCommand(command);
  const all = parsed.ok
    ? parsed.commands.flatMap((c) => readings(c.words.map((w) => w.text)))
    : rough(command);
  return all.some((r) => {
    const [program = '', ...args] = withoutLead(r.split(' '));
    return bare(program).toLowerCase() === 'git' && gitKinds(args, true).includes('push');
  });
}
