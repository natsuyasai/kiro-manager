// コマンドの判断。知っているコマンドを、ワークスペースの中だけに使う時に限って、安全とみなす。
// 自動承認で通すかと、確認カードに注意を出すかの両方を、ここで決める。
// 中身を閉じ込める仕組みではない。通したテストやスクリプトが中で何をするかまでは見ていない。
import fs from 'node:fs';
import path from 'node:path';
import { inside, isUnder } from './inside.ts';
import { realDir } from '../projects/place.ts';
import { dig, parseJson } from '../common/json.ts';
import { foldPath, WIN } from '../common/proc.ts';
import { knownOptions, mayBe } from './options.ts';
import { parseCommand } from './shell.ts';
import type { Command, Word } from './shell.ts';
import { gitParts, inners, PACKAGERS } from './wraps.ts';

export { PACKAGERS };

export interface Ground {
  /** ワークスペースのいちばん上 */
  root: string;
  /** コマンドが始まる場所 */
  cwd: string;
  /** 調査だけの作業。何も変えないコマンドだけを通す */
  reading: boolean;
  /** バックアップがなく、上書きすると元に戻せない */
  lossy?: boolean;
  /** このアプリの記録のフォルダ */
  own?: string;
}

/** 確認が必要な理由。自動で通してよければnull */
type Reason = string | null;

export const OUTSIDE = 'ワークスペースの外を使うか、外かどうか分からないコマンドです';
export const HIDDEN = 'ツールかGitの設定フォルダを使うコマンドです';
const UNKNOWN = 'このアプリが内容を判断できないコマンドです';
export const DELETES = 'ファイルやフォルダを削除するコマンドです';
export const NETWORK = '外部との通信か、パッケージの追加をするコマンドです';
export const LOSSY = 'このフォルダでは、コマンドで上書きしたファイルを元に戻せません';
export const HISTORY = 'Gitの履歴か、コミットしていない変更が失われることがあるコマンドです';
const OPTION = '確認していないオプションが付いていて、別のプログラムが動くことがあります';
const INLINE = 'コマンドの中に書かれたプログラムを実行します';
export const CHANGES = '調査だけの作業ですが、ファイルを変更することがあるコマンドです';
export const TOO_WIDE = 'ワークスペースの全体か、その外を削除するコマンドです';
export const UNSEEN = '何を削除するかが、書き方から分からないコマンドです';
const ALIAS = 'Gitの別名か設定で、別のことをするかもしれないコマンドです';
export const RECORDS = 'このアプリの記録を使うコマンドです';
export const RISKY = '公開、削除、導入などをしそうな名前のスクリプトです';

/**
 * PowerShellの別名と、ほかのシェルで使う別のプログラムとで、名前が同じもの。
 * Kiroがどのシェルで動かすかを、このアプリは知らない。どちらの読み方でも安全な時だけを、安全とみなせるので、
 * 別名として読んだ時の理由（alias）と、別のプログラムとして読んだ時の理由（why）の、両方を使う。
 * 別名でない書き方（Select-String、New-Item）は、今までどおり通る
 */
interface Twin {
  /** 別名として読んだ時のコマンド */
  alias: string;
  /** 別のプログラムとして読んだ時の、操作の種類 */
  kind: 'publish' | 'install';
  why: string;
}
export const TWINS: Readonly<Record<string, Twin>> = {
  sls: {
    alias: 'select-string',
    kind: 'publish',
    why: '「sls」は、PowerShellでは検索の別名ですが、ほかのシェルでは、公開やデプロイをするプログラム（Serverless）の名前です。検索なら、「Select-String」と書けば見分けられます',
  },
  ni: {
    alias: 'new-item',
    kind: 'install',
    why: '「ni」は、PowerShellではファイルを作る別名ですが、ほかのシェルでは、パッケージを取り込むプログラムの名前です。ファイルを作るなら、「New-Item」と書けば見分けられます',
  },
};
/** 2つの読み方がある名前なら、その種類と理由 */
export const twinOf = (name: string): Twin | null =>
  Object.hasOwn(TWINS, name) ? (TWINS[name] ?? null) : null;

const stranger = (name: string): string =>
  `「${name.slice(0, 40)}」は、このアプリが知らないコマンドです。何をするかを確かめてから許可してください`;

const set = (text: string): ReadonlySet<string> => new Set(text.split(/\s+/));

const TALKS = set('echo write-output write-host printf sleep start-sleep true');
const READS =
  set(`ls dir gci get-childitem cat type gc get-content select-string findstr grep rg head tail wc
  sort sort-object which get-command gcm pwd get-location test-path resolve-path get-item gi measure-object measure
  select-object select format-table ft format-list fl out-string convertfrom-json convertto-json tree diff
  compare-object cmp stat du basename dirname realpath jq uniq cut nl`);
const MAKES =
  set(`mkdir md new-item touch cp copy copy-item cpi mv move move-item mi ren rename-item rni
  set-content add-content ac out-file tee tee-object`);
const TOOLS = set(
  `tsc eslint prettier vitest jest mocha oxlint oxfmt pytest mypy black rspec phpunit ctest`,
);
/** 見つけたものや受け取ったものを、ほかのコマンドに渡す */
const HANDS = set('find xargs foreach-object foreach %');
export const DELETERS = set(
  'rm del erase rmdir rd remove-item ri unlink shred rimraf clear-content clc',
);
const FETCHERS =
  set(`curl wget iwr irm invoke-webrequest invoke-restmethod npx bunx uvx pip pip3 winget choco scoop
  ssh scp sftp ftp gh az aws gcloud kubectl docker terraform nslookup ping apt brew`);

/** 最初の引数で、することが決まるもの */
const SUBS: Record<string, ReadonlySet<string>> = {
  dotnet: set('build test run format --version'),
  cargo: set('build test check run fmt clippy --version'),
  go: set('build test vet fmt run version'),
  biome: set('check lint format ci --version'),
  ruff: set('check format --version'),
};
/** 引数がすべて、決まった目標であるもの */
const GOALS: Record<string, ReadonlySet<string>> = {
  mvn: set('compile test-compile test package verify'),
  gradle: set('build test check assemble classes'),
  make: set('all build test check lint'),
};
const SCRIPT_RUNNERS: Record<string, ReadonlySet<string>> = {
  node: set('--test --version -v'),
  tsx: set('--version'),
  python: set('--version -V'),
  python3: set('--version -V'),
  py: set('--version -V'),
  ruby: set('--version -v'),
  php: set('--version -v'),
  bash: set('--version'),
  sh: set(''),
  pwsh: set('-noprofile -noninteractive -nologo -file'),
};
const PACKAGE_FLAGS = set('--silent -s --if-present --workspaces');
/** 名前の付いたスクリプトがない時に、同じ名前のプログラムを探して動かすもの */
const FALLS_BACK = set('yarn bun');
/** ほかの人が作ったプログラムが入るフォルダ。名前を知っているものだけを通す */
const BORROWED = /(^|[\\/])(node_modules|\.?venv|env|vendor|\.tox)[\\/]/i;
const GIT_HIDES = [
  '--output',
  '--ext-diff',
  '--textconv',
  '--open-files-in-pager',
  '--no-index',
  '--filters',
];
const READ_HIDES = ['--output', '--pre', '--hostname-bin', '--compress-program'];

const GIT_READS = set(
  'status diff log show blame ls-files rev-parse grep describe shortlog merge-base cat-file ls-tree',
);
const GIT_LOSES = set(
  'reset clean checkout switch restore stash rebase merge cherry-pick revert am apply rm gc prune reflog filter-branch update-ref worktree tag',
);
/** 別名を使わずに書いたと分かる、Gitのほかの操作。別名は、中でプッシュしているかもしれない */
const GIT_OTHERS = set(
  'add mv commit branch config init bisect archive show-ref for-each-ref rev-list symbolic-ref sparse-checkout version help',
);
const GIT_ADDS = set('-A --all -u --update -v --verbose -n --dry-run -N --intent-to-add -k --');
const GIT_NETWORK = set('fetch pull clone remote submodule ls-remote send-email');
const BRANCH_LIST = set('-a -r -v -vv --all --list --show-current --remotes --verbose');

const DANGER_NAME =
  /(^|[^a-z])(deploy|publish|release|push|clean|clear|reset|drop|delete|del|destroy|remove|rm|purge|install|uninstall|migrate|migration|prune|upload|send|seed)([^a-z]|$)/i;

const plainName = (word: string): string => word.toLowerCase().replace(/\.(exe|cmd)$/, '');
/** 場所を付けて書いたプログラムの名前。ラッパーは元の道具として扱う */
const baseName = (word: string): string => {
  const name = (word.split(/[\\/]/).at(-1) ?? '').toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  return name === 'gradlew' ? 'gradle' : name === 'mvnw' ? 'mvn' : name;
};
const TABLES = [SUBS, GOALS, SCRIPT_RUNNERS];
const isKnown = (name: string): boolean =>
  name === 'git' ||
  [TALKS, READS, MAKES, TOOLS, DELETERS, FETCHERS, PACKAGERS].some((s) => s.has(name)) ||
  TABLES.some((t) => Object.hasOwn(t, name));
const isOption = (w: Word): boolean => w.text.startsWith('-');
/** 初めの言葉が、Gitがもともと持つ操作か。argsは「git」の後ろ */
function isPlainGit(args: readonly string[]): boolean {
  const { rests, before, odd } = gitParts(args);
  const [sub = ''] = rests[0] ?? [];
  const known = [GIT_READS, GIT_LOSES, GIT_NETWORK, GIT_OTHERS].some((s) => s.has(sub));
  // 「-c 名前=値」は、別名も、動かすプログラムも決められる。「-C」のほかの、値を取るオプションも通さない
  const sets = before.some(
    (w, i) =>
      /^(-c|--config-env|--exec-path)/.test(w) || (!w.startsWith('-') && before[i - 1] !== '-C'),
  );
  return (known || args.length === 0) && !sets && !odd;
}

/** .git、.kiro、.claudeの中。Windowsは終わりの点と空白を無視する */
export const isHidden = (rel: string): boolean =>
  rel.split('/').some((part) => /^\.(git|kiro|claude)$/i.test(part.replace(/[. ]+$/, '')));

/** 「*」「?」「[…]」を使った1つの名前が、.git、.kiro、.claudeに合うことがあるか */
function hides(part: string): boolean {
  const name = part.replace(/[. ]+$/, '');
  // 「*」だけの名前は、フォルダの中の全部。フォルダを名指しするのと同じなので、数えない
  if (!/[*?[]/.test(name) || /^(\*+|\*\.\*)$/.test(name)) return false;
  const body = name
    .replaceAll(/[.+^$(){}|\\]/g, String.raw`\$&`)
    .replaceAll(/\*+/g, '.*')
    .replaceAll('?', '.')
    .replaceAll('[!', '[^');
  try {
    const re = new RegExp(`^${body}$`, 'i');
    return ['.git', '.kiro', '.claude'].some((n) => re.test(n));
  } catch {
    // 閉じていない「[」は、シェルでは、ただの文字。設定のフォルダの名前には入っていない
    return false;
  }
}

/**
 * ワイルドカードを広げると、.git、.kiro、.claudeを指すことがあるか。
 * どのシェルで動くかを知らないので、「*」と「?」は、初めの「.」にも合うものとして読む
 */
export const mayHide = (text: string): boolean => text.split(/[\\/"'=:,;\s()<>|]/).some(hides);

export const isMove = (c: Command): boolean =>
  /^(cd|set-location)$/.test(plainName(c.words[0]?.text ?? ''));

export class Judge {
  readonly #g: Ground;
  /** コマンドが動いているかもしれない場所。cdが失敗しても次へ進むつなぎ方では、2つ以上になる */
  #at: string[];

  constructor(g: Ground) {
    this.#g = g;
    this.#at = [g.cwd];
  }

  /** 引数を場所として読んだ時に、すべての読み方でワークスペースの中か */
  #place(text: string): Reason {
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(text)) return NETWORK;
    if (/^[\\/]{2}/.test(text) || text.includes('~')) return OUTSIDE;
    const drive = /^[A-Za-z]:[\\/]/.test(text);
    if ((drive && !WIN) || text.slice(drive ? 2 : 0).includes(':')) return OUTSIDE;
    // 「\」は、Windowsでは区切り、shでは次の文字を守る印
    const ways = new Set([text, text.replaceAll('\\', '/'), text.replaceAll('\\', '')]);
    // リンクの先から上へ戻ると、見かけと違う所に着く
    if (/(^|[\\/,])(?!\.{1,2}([\\/]|$))[^\\/]+[\\/]+(\.[\\/]+)*\.\.([\\/]|$)/.test(text))
      return OUTSIDE;
    const pieces = [...ways].flatMap((w) => [w, ...w.split(',')]).filter((w) => w !== '');
    for (const piece of pieces) {
      for (const cwd of this.#at) {
        const full = path.resolve(cwd, piece);
        const rel = foldPath(full) === foldPath(this.#g.root) ? '' : inside(this.#g.root, full);
        if (rel === null) return OUTSIDE;
        if (isHidden(rel)) return HIDDEN;
      }
    }
    return null;
  }

  /** ワイルドカードは、最後の名前にだけ使える */
  #spread(text: string): Reason {
    const from = text.search(/[*?]/);
    if (from === -1) return this.#place(text);
    const parts = text.split(/[\\/]/);
    const last = parts.pop() ?? '';
    if (parts.some((p) => /[*?]/.test(p)) || last.startsWith('.')) return OUTSIDE;
    return parts.length === 0 ? null : this.#place(`${parts.join('/')}/`);
  }

  args(words: readonly Word[], o: { globs?: boolean; slash?: boolean } = {}): Reason {
    for (const w of words) {
      const { text } = w;
      let why: Reason = null;
      if (o.slash === true && /^\/[a-z]{1,2}$/i.test(text)) continue;
      if (isOption(w)) {
        const eq = text.indexOf('=');
        if (eq === -1) why = /[\\/:]|\.\./.test(text) ? OUTSIDE : null;
        else why = /[\\/:]/.test(text.slice(0, eq)) ? OUTSIDE : this.#place(text.slice(eq + 1));
      } else why = o.globs === false && /[*?]/.test(text) ? UNKNOWN : this.#spread(text);
      if (why !== null) return why;
    }
    return null;
  }

  #enter(c: Command, next: Command | undefined): Reason {
    const [, to, ...rest] = c.words;
    if (to === undefined || rest.length > 0 || isOption(to) || /[*?]/.test(to.text)) return UNKNOWN;
    const why = this.#place(to.text);
    if (why !== null) return why;
    const moved = this.#at.flatMap((d) => {
      const seen = path.resolve(d, to.text.replaceAll('\\', '/'));
      return [...new Set([seen, realDir(seen) ?? seen])];
    });
    this.#at = next?.link === '&&' ? moved : [...new Set([...this.#at, ...moved])];
    return null;
  }

  #git(all: readonly Word[]): Reason {
    const [sub, ...rest] = all[0]?.text === '--no-pager' ? all.slice(1) : all;
    const name = sub?.text ?? '';
    const has = (re: RegExp): boolean => rest.some((w) => re.test(w.text));
    if (GIT_READS.has(name)) {
      if (rest.some((w) => mayBe(w.text, GIT_HIDES)) || has(/^-O/)) return UNKNOWN;
      if (name === 'grep' && has(/^-[a-z]*O/i)) return UNKNOWN;
      return this.args(rest);
    }
    if (name === 'branch') {
      return rest.every((w) => BRANCH_LIST.has(w.text)) ? null : HISTORY;
    }
    if (this.#g.reading) return CHANGES;
    if (name === 'add' || name === 'mv') {
      return rest.filter(isOption).every((w) => GIT_ADDS.has(w.text)) ? this.args(rest) : UNKNOWN;
    }
    if (name === 'commit') return this.#commit(rest);
    if (GIT_LOSES.has(name)) return HISTORY;
    return GIT_NETWORK.has(name) ? NETWORK : UNKNOWN;
  }

  #commit(rest: readonly Word[]): Reason {
    const others: Word[] = [];
    for (let i = 0; i < rest.length; i++) {
      const text = rest[i]?.text ?? '';
      if (text === '-m' || text === '--message' || text === '-am') i++;
      else if (text.startsWith('--message=')) continue;
      else if (/^-[qva]+$|^--(quiet|verbose|all|signoff|allow-empty)$/.test(text)) continue;
      else if (text.startsWith('-'))
        return /^--(amend|fixup|squash)/.test(text) ? HISTORY : UNKNOWN;
      else others.push(rest[i] ?? { text, quoted: false });
    }
    return this.args(others);
  }

  #script(text: string): Reason {
    const why = this.#place(text);
    if (why !== null) return why;
    if (BORROWED.test(text)) return UNKNOWN;
    return DANGER_NAME.test(text.split(/[\\/]/).at(-1) ?? '') ? RISKY : null;
  }

  /** 一覧にあるオプションだけを付けて、道具を使う */
  #tool(name: string, args: readonly Word[]): Reason {
    return knownOptions(name, args) ? this.args(args) : OPTION;
  }

  /** package.jsonに、その名前のスクリプトがあるか */
  #named(script: string): boolean {
    return this.#at.every((dir) => {
      try {
        const file = parseJson(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
        return typeof dig(file, 'scripts', script) === 'string';
      } catch {
        return false;
      }
    });
  }

  #packager(name: string, args: readonly Word[]): Reason {
    const cut = args.findIndex((w) => w.text === '--');
    const flag = (w: Word): boolean =>
      PACKAGE_FLAGS.has(w.text) || (name === 'pnpm' && /^(-r|--recursive)$/.test(w.text));
    const own = (cut === -1 ? args : args.slice(0, cut)).filter((w) => !flag(w));
    const passed = cut === -1 ? [] : args.slice(cut + 1);
    const [sub, script, ...more] = own;
    if (sub === undefined) return NETWORK;
    if (sub.text === '--version' || sub.text === '-v') return null;
    if (isOption(sub)) return OPTION;
    const testing = sub.text === 'test' || sub.text === 't';
    if (!testing && sub.text !== 'run') return NETWORK;
    const rest = testing ? own.slice(1) : more;
    // npmは、「--」より前のオプションを、どこにあっても自分の設定として読む
    if (name === 'npm' && own.some(isOption)) return OPTION;
    if (!testing) {
      if (script === undefined || !/^[\w][\w:.-]*$/.test(script.text)) return UNKNOWN;
      if (DANGER_NAME.test(script.text)) return RISKY;
      if (FALLS_BACK.has(name) && !this.#named(script.text)) {
        const found = script.text.toLowerCase();
        return isKnown(found) ? this.#known(found, [...rest, ...passed]) : UNKNOWN;
      }
    }
    return this.#tool('script', [...rest, ...passed]);
  }

  #runner(name: string, args: readonly Word[]): Reason {
    const flags = SCRIPT_RUNNERS[name] ?? set('');
    if (name.startsWith('py') && args[0]?.text === '-m') {
      const module = args[1]?.text ?? '';
      return module === 'pytest' || module === 'unittest'
        ? this.#tool(module, args.slice(2))
        : INLINE;
    }
    const first = args.findIndex((w) => !isOption(w));
    const before = first === -1 ? args : args.slice(0, first);
    const known = (w: Word): boolean => flags.has(name === 'pwsh' ? w.text.toLowerCase() : w.text);
    if (!before.every(known) || args.length === 0) return INLINE;
    const script = args[first];
    // スクリプトのないPowerShellは、受け取った文か、入力された文を動かす
    if (script === undefined) return name === 'pwsh' ? INLINE : null;
    return this.#script(script.text) ?? this.args(args.slice(first + 1));
  }

  #known(name: string, args: readonly Word[]): Reason {
    const twin = twinOf(name);
    // 別名として読んでも確認が要るなら、その理由を伝える。別名としては安全でも、別のプログラムかもしれない
    return twin === null ? this.#plain(name, args) : (this.#plain(twin.alias, args) ?? twin.why);
  }

  /** 名前の読み方が1つに決まるコマンド */
  #plain(name: string, args: readonly Word[]): Reason {
    const text = args.map((w) => w.text.toLowerCase());
    if (TALKS.has(name)) return null;
    if (READS.has(name)) {
      const writes = text.some((a) => /^[-/]o/.test(a) || mayBe(a, READ_HIDES));
      const sorting = ['sort', 'rg', 'diff', 'tree'].includes(name);
      if (writes && sorting) return UNKNOWN;
      // 「-uo ファイル」のように、まとめて書いた時
      if (name === 'sort' && text.some((a) => /^-[a-z]*o/.test(a))) return UNKNOWN;
      // 「-R」は、下のフォルダに一覧のファイルを書く
      if (name === 'tree' && text.some((a) => /^-[a-z]*r/.test(a))) return UNKNOWN;
      if (name === 'uniq' && args.length > 1) return UNKNOWN;
      return this.args(args, { slash: true });
    }
    if (name === 'git') return this.#git(args);
    if (DELETERS.has(name)) return DELETES;
    if (FETCHERS.has(name)) return NETWORK;
    if (this.#g.reading) return isKnown(name) ? CHANGES : stranger(name);
    if (MAKES.has(name)) {
      if (name === 'new-item' && text.some((a) => /^-f|link|junction/.test(a))) return UNKNOWN;
      return this.args(args, { globs: false }) ?? this.#loses(name);
    }
    if (TOOLS.has(name)) {
      return text[0] === 'init' ? UNKNOWN : this.#tool(name, args);
    }
    if (PACKAGERS.has(name)) return this.#packager(name, args);
    if (Object.hasOwn(SCRIPT_RUNNERS, name)) return this.#runner(name, args);
    const subs = Object.hasOwn(SUBS, name) ? SUBS[name] : undefined;
    if (subs !== undefined) {
      return subs.has(args[0]?.text ?? '') ? this.#sub(name, args) : UNKNOWN;
    }
    const goals = Object.hasOwn(GOALS, name) ? GOALS[name] : undefined;
    if (goals !== undefined) {
      const all = args.every((w) => isOption(w) || goals.has(w.text));
      return all ? this.#tool(name, args.filter(isOption)) : UNKNOWN;
    }
    return stranger(name);
  }

  /** バックアップのないフォルダで、すでにあるファイルを上書きできるもの */
  #loses(name: string): Reason {
    const adds = ['mkdir', 'md', 'new-item', 'touch', 'add-content', 'ac'].includes(name);
    return this.#g.lossy === true && !adds ? LOSSY : null;
  }

  #sub(name: string, args: readonly Word[]): Reason {
    const rest = args.slice(1);
    if (args[0]?.text !== 'run') return this.#tool(name, rest);
    // 自分のプログラムに渡す引数は、場所だけを見る
    const at = rest.findIndex((w) => (name === 'go' ? !isOption(w) : w.text === '--'));
    if (name === 'go' && !/^\.|\.go$/.test(rest[at]?.text ?? '')) return UNKNOWN;
    const cut = at === -1 ? rest.length : at;
    return this.#tool(name, rest.slice(0, cut)) ?? this.args(rest.slice(cut));
  }

  /** 許可のルールに合っていても、確認が残る理由。ルールでは、パスの先が安全かまでは決められない */
  protects(c: Command, next: Command | undefined): Reason {
    const [program] = c.words;
    if (program === undefined || program.quoted) return UNKNOWN;
    if (this.#g.reading) return this.command(c, next);
    for (const { text } of [...c.words, ...c.writes]) {
      if (text.split(/[\\/"'=:,;\s]/).some(isHidden)) return HIDDEN;
      if (this.#g.own !== undefined && this.#onlyIn(this.#g.own, text)) return RECORDS;
    }
    for (const w of c.writes) {
      const why = /[*?]/.test(w.text) ? UNKNOWN : this.#place(w.text);
      if (why !== null) return why;
      if (this.#g.lossy === true) return LOSSY;
    }
    const plain = c.words.map((w) => w.text);
    // 「cmd /c」や「pnpm exec」のルールでは、中に書いたコマンドの守りまでは外せない
    for (const words of [plain, ...inners(plain)]) {
      const why = this.#shields(words);
      if (why !== null) return why;
    }
    return null;
  }

  /** 1つのコマンドに残す守り。別名かもしれないGitと、広すぎる削除 */
  #shields(words: readonly string[]): Reason {
    const [program = '', ...texts] = words;
    const args = texts.map((text): Word => ({ text, quoted: false }));
    const name = baseName(program);
    if (name === 'git' && !isPlainGit(texts)) return ALIAS;
    // 「find . -delete」や「xargs rm」は、削除するものが実行するまで決まらない
    if (HANDS.has(name) && args.some((w) => w.text === '-delete' || DELETERS.has(baseName(w.text))))
      return UNSEEN;
    if (!DELETERS.has(name)) return null;
    // 「一覧 | Remove-Item」のように、前のコマンドから受け取る
    if (!args.some((w) => !isOption(w))) return UNSEEN;
    if (this.args(args, { slash: true }) !== null) return TOO_WIDE;
    const whole = ({ text }: Word): boolean =>
      /^[*?.\\/]+$/.test(text) ||
      this.#at.some((dir) => inside(this.#g.root, path.resolve(dir, text)) === null);
    return args.some((w) => !isOption(w) && !/^\/[a-z]{1,2}$/i.test(w.text) && whole(w))
      ? TOO_WIDE
      : null;
  }

  /** dirの中で、ワークスペースの外か。サンプルのワークスペースは、記録のフォルダの中にある */
  #onlyIn(dir: string, text: string): boolean {
    return this.#at.some((cwd) => {
      const full = path.resolve(cwd, text.replaceAll('\\', path.sep));
      return isUnder(dir, full) && !isUnder(this.#g.root, full);
    });
  }

  command(c: Command, next: Command | undefined): Reason {
    const [program, ...args] = c.words;
    if (program === undefined || program.quoted) return UNKNOWN;
    for (const w of c.writes) {
      if (this.#g.reading) return CHANGES;
      const why = /[*?]/.test(w.text) ? UNKNOWN : this.#place(w.text);
      if (why !== null) return why;
      if (this.#g.lossy === true) return LOSSY;
    }
    const name = plainName(program.text);
    if (name === 'cd' || name === 'set-location') return this.#enter(c, next);
    if (!/[\\/]/.test(program.text)) return this.#known(name, args);
    if (this.#g.reading) return CHANGES;
    // ワークスペースの中にあるスクリプト
    if (!/^\.?[\w./\\-]+$/.test(program.text)) return UNKNOWN;
    // shでは「r\m」が「rm」になる。「\」は、「.\」か「node_modules\」で始まる時だけ使える
    if (program.text.includes('\\') && !/^(\.|node_modules)[\\/]/.test(program.text))
      return UNKNOWN;
    const base = baseName(program.text);
    if (isKnown(base)) {
      return this.#place(program.text) ?? this.#known(base, args) ?? this.args(args);
    }
    return this.#script(program.text) ?? this.args(args);
  }
}

export interface Weighed {
  /** 安全と言い切れない理由。空なら安全とみなす */
  doubts: string[];
  /** 合った許可のルール */
  used: string[];
  /** つないだコマンドのすべてが、許可のルールに合う。フォルダの移動だけは、ルールがなくてよい */
  whole: boolean;
}

/** つないだコマンドを、1つずつ見る。allowsは、そのコマンドを許可するルール */
export function weigh(
  command: string,
  ground: Ground,
  allows: (c: Command) => string | null,
): Weighed {
  const parsed = parseCommand(command);
  if (!parsed.ok) return { doubts: [parsed.why], used: [], whole: false };
  const judge = new Judge(ground);
  const all = parsed.commands;
  const used: string[] = [];
  const doubts: string[] = [];
  let whole = true;
  for (const [i, c] of all.entries()) {
    const move = isMove(c);
    const by = move ? null : allows(c);
    if (by !== null) used.push(by);
    else if (!move) whole = false;
    const why = by === null ? judge.command(c, all[i + 1]) : judge.protects(c, all[i + 1]);
    if (why !== null) doubts.push(why);
  }
  return {
    doubts: [...new Set(doubts)],
    used: [...new Set(used)],
    whole: whole && used.length > 0,
  };
}

/** ルールを使わない時の、安全と言い切れない理由 */
export const doubtsAbout = (command: string, ground: Ground): string[] =>
  weigh(command, ground, () => null).doubts;
