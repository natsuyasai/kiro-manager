// 自動承認の判断。知っているコマンドを、ワークスペースの中だけに使う時に限って通す。
// 中身を閉じ込める仕組みではない。通したテストやスクリプトが中で何をするかまでは見ていない。
import path from 'node:path';
import { inside } from './inside.ts';
import { realDir } from '../projects/place.ts';
import { foldPath, WIN } from '../common/proc.ts';
import { parseCommand } from './shell.ts';
import type { Command, Word } from './shell.ts';

export interface Ground {
  /** ワークスペースのいちばん上 */
  root: string;
  /** コマンドが始まる場所 */
  cwd: string;
  /** 調査だけの作業。何も変えないコマンドだけを通す */
  reading: boolean;
}

/** 確認が必要な理由。自動で通してよければnull */
type Reason = string | null;

const OUTSIDE = 'ワークスペースの外を使うか、外かどうか分からないコマンドです';
const HIDDEN = 'KiroかGitの設定フォルダを使うコマンドです';
const UNKNOWN = 'このアプリが内容を判断できないコマンドです';
const DELETES = 'ファイルやフォルダを削除するコマンドです';
const NETWORK = '外部との通信か、パッケージの追加をするコマンドです';
const HISTORY = 'Gitの履歴か、コミットしていない変更が失われることがあるコマンドです';
const INLINE = 'コマンドの中に書かれたプログラムを実行します';
const CHANGES = '調査だけの作業ですが、ファイルを変更することがあるコマンドです';
const RISKY = '公開、削除、導入などをしそうな名前のスクリプトです';

const set = (text: string): ReadonlySet<string> => new Set(text.split(/\s+/));

const TALKS = set('echo write-output write-host printf sleep start-sleep true');
const READS =
  set(`ls dir gci get-childitem cat type gc get-content select-string sls findstr grep rg head tail wc
  sort sort-object which get-command gcm pwd get-location test-path resolve-path get-item gi measure-object measure
  select-object select format-table ft format-list fl out-string convertfrom-json convertto-json tree diff
  compare-object cmp stat du basename dirname realpath jq uniq cut nl`);
const MAKES =
  set(`mkdir md new-item ni touch cp copy copy-item cpi mv move move-item mi ren rename-item rni
  set-content add-content ac out-file tee tee-object`);
const TOOLS = set(
  `tsc eslint prettier vitest jest mocha oxlint oxfmt biome pytest ruff mypy black rspec phpunit ctest`,
);
const DELETERS = set('rm del erase rmdir rd remove-item ri unlink shred rimraf clear-content clc');
const FETCHERS =
  set(`curl wget iwr irm invoke-webrequest invoke-restmethod npx bunx uvx pip pip3 winget choco scoop
  ssh scp sftp ftp gh az aws gcloud kubectl docker terraform nslookup ping apt brew`);

/** 最初の引数で、することが決まるもの */
const SUBS: Record<string, ReadonlySet<string>> = {
  dotnet: set('build test run format --version'),
  cargo: set('build test check run fmt clippy --version'),
  go: set('build test vet fmt run version'),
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
const PACKAGERS = set('npm pnpm yarn bun');
const PACKAGE_FLAGS = set('--silent -s --if-present --workspaces -r --recursive');

const GIT_READS = set(
  'status diff log show blame ls-files rev-parse grep describe shortlog merge-base cat-file ls-tree',
);
const GIT_LOSES = set(
  'reset clean checkout switch restore stash rebase merge cherry-pick revert am apply rm gc prune reflog filter-branch update-ref worktree tag',
);
const GIT_NETWORK = set('fetch pull clone remote submodule ls-remote send-email');
const BRANCH_LIST = set('-a -r -v -vv --all --list --show-current --remotes --verbose');

const DANGER_NAME =
  /(^|[^a-z])(deploy|publish|release|push|clean|clear|reset|drop|delete|del|destroy|remove|rm|purge|install|uninstall|migrate|migration|prune|upload|send|seed)([^a-z]|$)/i;

const plainName = (word: string): string => word.toLowerCase().replace(/\.(exe|cmd)$/, '');
const isOption = (w: Word): boolean => w.text.startsWith('-');

/** .gitと.kiroの中。Windowsは終わりの点と空白を無視する */
const isHidden = (rel: string): boolean =>
  rel.split('/').some((part) => /^\.(git|kiro)$/i.test(part.replace(/[. ]+$/, '')));

class Judge {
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
      if (has(/^(--output|--ext-diff|--textconv|-O|--open-files-in-pager|--no-index)/))
        return UNKNOWN;
      return this.args(rest);
    }
    if (name === 'branch') {
      return rest.every((w) => BRANCH_LIST.has(w.text)) ? null : HISTORY;
    }
    if (this.#g.reading) return CHANGES;
    if (name === 'add' || name === 'mv') return has(/^(-f|--force)/) ? UNKNOWN : this.args(rest);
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
    return DANGER_NAME.test(text.split(/[\\/]/).at(-1) ?? '') ? RISKY : null;
  }

  #packager(args: readonly Word[]): Reason {
    const cut = args.findIndex((w) => w.text === '--');
    const own = (cut === -1 ? args : args.slice(0, cut)).filter((w) => !PACKAGE_FLAGS.has(w.text));
    const passed = cut === -1 ? [] : args.slice(cut + 1);
    const [sub, script, ...more] = own;
    if (sub?.text === '--version' || sub?.text === '-v') return null;
    if (sub?.text === 'test' || sub?.text === 't') return this.args([...own.slice(1), ...passed]);
    if (sub?.text !== 'run') return NETWORK;
    if (script === undefined || !/^[\w][\w:.-]*$/.test(script.text)) return UNKNOWN;
    return DANGER_NAME.test(script.text) ? RISKY : this.args([...more, ...passed]);
  }

  #runner(name: string, args: readonly Word[]): Reason {
    const flags = SCRIPT_RUNNERS[name] ?? set('');
    if (name.startsWith('py') && args[0]?.text === '-m') {
      const module = args[1]?.text ?? '';
      return module === 'pytest' || module === 'unittest' ? this.args(args.slice(2)) : INLINE;
    }
    const first = args.findIndex((w) => !isOption(w));
    const before = first === -1 ? args : args.slice(0, first);
    const known = (w: Word): boolean => flags.has(name === 'pwsh' ? w.text.toLowerCase() : w.text);
    if (!before.every(known) || args.length === 0) return INLINE;
    const script = args[first];
    if (script === undefined) return null;
    return this.#script(script.text) ?? this.args(args.slice(first + 1));
  }

  #known(name: string, args: readonly Word[]): Reason {
    const text = args.map((w) => w.text.toLowerCase());
    if (TALKS.has(name)) return null;
    if (READS.has(name)) {
      const writes = text.some((a) =>
        /^(-o|\/o|--output|--pre|--hostname-bin|--compress-program)/.test(a),
      );
      const sorting = ['sort', 'rg', 'diff', 'tree'].includes(name);
      if (writes && sorting) return UNKNOWN;
      // 「-uo ファイル」のように、まとめて書いた時
      if (name === 'sort' && text.some((a) => /^-[a-z]*o/.test(a))) return UNKNOWN;
      if (name === 'uniq' && args.length > 1) return UNKNOWN;
      return this.args(args, { slash: true });
    }
    if (name === 'git') return this.#git(args);
    if (DELETERS.has(name)) return DELETES;
    if (FETCHERS.has(name)) return NETWORK;
    if (this.#g.reading) return CHANGES;
    if (MAKES.has(name)) {
      const making = name === 'new-item' || name === 'ni';
      if (making && text.some((a) => /^-f|link|junction/.test(a))) return UNKNOWN;
      return this.args(args, { globs: false });
    }
    if (TOOLS.has(name)) return this.args(args);
    if (PACKAGERS.has(name)) return this.#packager(args);
    if (Object.hasOwn(SCRIPT_RUNNERS, name)) return this.#runner(name, args);
    const subs = Object.hasOwn(SUBS, name) ? SUBS[name] : undefined;
    if (subs !== undefined) {
      return subs.has(args[0]?.text ?? '') ? this.args(args.slice(1)) : UNKNOWN;
    }
    const goals = Object.hasOwn(GOALS, name) ? GOALS[name] : undefined;
    if (goals !== undefined) {
      const all = args.every((w) =>
        isOption(w) ? !/^-(f|C|p|I|-)/.test(w.text) : goals.has(w.text),
      );
      return all ? this.args(args.filter(isOption)) : UNKNOWN;
    }
    return UNKNOWN;
  }

  command(c: Command, next: Command | undefined): Reason {
    const [program, ...args] = c.words;
    if (program === undefined || program.quoted) return UNKNOWN;
    for (const w of c.writes) {
      if (this.#g.reading) return CHANGES;
      const why = /[*?]/.test(w.text) ? UNKNOWN : this.#place(w.text);
      if (why !== null) return why;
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
    return this.#script(program.text) ?? this.args(args);
  }
}

/** 自動で通せない理由。通してよければnull */
export function whyAsk(command: string, ground: Ground): Reason {
  const parsed = parseCommand(command);
  if (!parsed.ok) return parsed.why;
  const judge = new Judge(ground);
  const all = parsed.commands;
  for (const [i, c] of all.entries()) {
    const why = judge.command(c, all[i + 1]);
    if (why !== null) return why;
  }
  return null;
}
