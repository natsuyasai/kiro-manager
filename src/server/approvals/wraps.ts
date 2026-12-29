// コマンドの中に書かれた、別のコマンドを取り出す。
// 拒否と確認のルール、操作の種類、許可のルールに残す守りの3つが、ここで同じ読み方をする。
// 読み方が分かれる時は、どの読み方も返す。見落とすと、包んだだけで通ってしまうため。

/** その名前のスクリプトが、package.jsonにあるか */
export type Named = (script: string) => boolean;

const set = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/));

export const bare = (program: string): string =>
  (program.split(/[\\/]/).at(-1) ?? '').replace(/\.(exe|cmd|bat|ps1|com)$/i, '');
const join = (words: readonly string[]): string => words.join(' ').replaceAll(/\s+/g, ' ').trim();
const isOption = (w: string): boolean => w.startsWith('-');

export const PACKAGERS = set('npm pnpm yarn bun');
export const RUNS_PACKAGE = set('npx bunx uvx pipx');
/** 「run」か「exec」の後ろのコマンドを動かす、言語ごとの道具 */
const STORE_RUNS = set('uv poetry pipenv bundle composer conda mamba pdm hatch rye');
export const PACK_IN =
  set(`i install in add ci update up upgrade remove rm uninstall un link unlink dlx x
  exec create init rebuild approve-builds import dedupe prune patch`);
export const PACK_OUT =
  set(`publish unpublish deprecate dist-tag owner access login logout adduser token
  profile star team org hook`);
export const PACK_SELF = set('config c set get pkg env setup self-update cache store');
/** パッケージの道具が、自分でする操作。ここにない言葉は、スクリプトかプログラムの名前として読む */
const PACK_OWN =
  set(`run run-script audit list ls ll la outdated why view info show search fund doctor
  pack version help root bin prefix explain query sbom ping whoami completion licenses fetch global
  upgrade-interactive workspaces docs bugs issues home repo edit shrinkwrap diff
  find-dupes patch-commit patch-remove catalog pm`);
/** 値を取らないと分かっている、パッケージの道具のオプション */
const PACK_FLAGS =
  /^(-r|--recursive|--silent|-s|--if-present|--workspaces|--parallel|--stream|--workspace-root|--color|--no-color|-q|--quiet|--no-bail|--bail)$/;

/** 後ろに書いた別のコマンドを動かすもの */
const CARRIERS = /^(sudo|doas|env|nohup|time|xargs|start|start-process|call|nice|timeout)$/i;
export const isCarrier = (name: string): boolean => CARRIERS.test(name);
/** 後ろのコマンドを、そのまま動かす言葉 */
export const BEFORE = set(
  'then do else elif if while until ! exec command builtin return begin process end',
);
const SH = /^(bash|sh|zsh|dash|ksh)$/i;
const POWERSHELL = /^(pwsh|powershell)$/i;
const SHELLS = /^(cmd|bash|sh|zsh|dash|ksh|pwsh|powershell)$/i;
/** シェルと、文を受け取ってプログラムとして動かす言語 */
const READS_INPUT =
  /^(cmd|bash|sh|zsh|dash|ksh|fish|pwsh|powershell|node|deno|bun|tsx|ts-node|python[\d.]*|py|ruby|php|perl|lua)$/i;
const INNER = /^(\/[ck]|-l?c|-command|--command)$/i;

/** PowerShellは、指定の名前を、ほかと区別できる所まで短く書ける。「-c」「-com」は「-Command」 */
const short = (word: string, full: string): boolean => {
  const name = word.replace(/^(--?|\/)/, '').toLowerCase();
  return /^(-|\/)/.test(word) && name !== '' && full.startsWith(name);
};
const runsText = (w: string): boolean => short(w, 'command') || short(w, 'commandwithargs');
/** 読めない形にした文を、そのまま動かす指定。「-e」「-ec」「-enc」 */
export const isEncoded = (name: string, args: readonly string[]): boolean =>
  POWERSHELL.test(name) && args.some((w) => /^(-|\/)+ec$/i.test(w) || short(w, 'encodedcommand'));

// ── Git ──
/** 次の言葉を値として取る、Gitの全体のオプション */
const GIT_VALUE =
  /^(-C|-c|--git-dir|--work-tree|--namespace|--super-prefix|--config-env|--attr-source)$/;
const GIT_ALONE =
  /^(--version|--help|-h|-v|--html-path|--man-path|--info-path|--exec-path|-p|--paginate|-P|--no-pager|--no-replace-objects|--no-lazy-fetch|--no-optional-locks|--no-advice|--bare|--literal-pathspecs|--glob-pathspecs|--noglob-pathspecs|--icase-pathspecs)$/;
const GIT_JOINED =
  /^--(git-dir|work-tree|namespace|super-prefix|config-env|attr-source|exec-path|list-cmds)=/;

export interface GitParts {
  /** 操作の名前から後ろ。知らないオプションがある時は、値を取る読み方と、取らない読み方の両方 */
  rests: string[][];
  /** 操作の名前より前に書いたオプション */
  before: string[];
  /** 知らないオプションがある。操作の名前を、言い切れない */
  odd: boolean;
}

export function gitParts(args: readonly string[]): GitParts {
  let i = 0;
  let odd = false;
  const others: string[][] = [];
  while (args[i]?.startsWith('-') === true) {
    const a = args[i] ?? '';
    if (GIT_VALUE.test(a)) i += 2;
    else {
      if (!GIT_ALONE.test(a) && !GIT_JOINED.test(a)) {
        odd = true;
        if (others.length < 3) others.push(...gitParts(args.slice(i + 2)).rests.slice(0, 1));
      }
      i += 1;
    }
  }
  return { rests: [args.slice(i), ...others], before: args.slice(0, i), odd };
}

/** 「git -C dir reset」の「reset」から後ろ */
export const afterOptions = (args: readonly string[]): string[] => gitParts(args).rests[0] ?? [];

// ── パッケージの道具 ──
/**
 * 操作の名前かもしれない言葉の位置。オプションのすぐ後ろの言葉は、その値かもしれないので、
 * 次の言葉も操作の名前として読む
 */
export function subsAt(args: readonly string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < args.length && out.length < 3; i++) {
    const a = args[i] ?? '';
    if (isOption(a)) continue;
    out.push(i);
    const prev = args[i - 1];
    if (prev === undefined || !isOption(prev) || prev.includes('=') || PACK_FLAGS.test(prev)) break;
  }
  return out;
}

/** 始めの「--」と、オプションを除く */
const afterFlags = (words: readonly string[]): string[] => {
  const from = words.findIndex((w) => !isOption(w));
  return from === -1 ? [] : words.slice(from);
};

function packed(name: string, args: readonly string[], named: Named | undefined): string[][] {
  const out: string[][] = [];
  for (const at of subsAt(args)) {
    const sub = (args[at] ?? '').toLowerCase();
    const rest = args.slice(at + 1);
    const simple = args.slice(0, at).every((a) => PACK_FLAGS.test(a));
    /** 名前の付いたスクリプトなら、プログラムとしては読まない。中身は、スクリプトとして別に読む */
    const program = (words: readonly string[]): void => {
      const [first = ''] = words;
      if (first !== '' && !(simple && named?.(first) === true)) out.push([...words]);
    };
    if (/^(exec|x|dlx)$/.test(sub)) out.push(afterFlags(rest));
    else if (/^run(-script)?$/.test(sub)) program(afterFlags(rest));
    else if (/^(workspace|recursive|multi|m)$/.test(sub))
      out.push([name, ...(sub === 'workspace' ? rest.slice(1) : rest)]);
    else if (![PACK_IN, PACK_OUT, PACK_SELF, PACK_OWN].some((s) => s.has(sub)))
      program(args.slice(at));
  }
  return out.filter((w) => w.length > 0);
}

/** 後ろの言葉として書かれた、別のコマンド。引用符の中に書いた文は、innerWordsで読む */
export function carried(words: readonly string[], named?: Named, top = true): string[][] {
  const [program = '', ...args] = words;
  const name = bare(program).toLowerCase();
  const out: string[][] = [];
  if (CARRIERS.test(name)) {
    // オプションの値と、動かすコマンドの名前は、見分けられない。どちらからも読む
    const starts = args.flatMap((w, i) => (/^[-/]|=/.test(w) ? [] : [i])).slice(0, 3);
    out.push(...starts.map((i) => args.slice(i)));
  }
  if (BEFORE.has(name)) out.push(args);
  // cmdの「if exist x del x」と「for %f in (*) do del %f」は、どこからコマンドかを、言葉の数では決められない
  // 中に書いたコマンドでは、読み方が増えすぎないよう、初めの言葉を除いた読み方だけにする
  if ((name === 'if' || name === 'for') && top)
    for (let i = 1; i < Math.min(args.length, 7); i++) out.push(args.slice(i));
  if (name === 'find') {
    const at = args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a));
    if (at !== -1) out.push(args.slice(at + 1));
  }
  if (PACKAGERS.has(name)) out.push(...packed(name, args, named));
  if (RUNS_PACKAGE.has(name)) out.push(...subsAt(args).map((i) => args.slice(i)));
  if (STORE_RUNS.has(name))
    for (const at of subsAt(args))
      if (/^(run|exec)$/.test(args[at] ?? '')) out.push(afterFlags(args.slice(at + 1)));
  return out.filter((w) => w.length > 0);
}

/** シェルに、文として渡したコマンドの言葉。なければnull */
export function innerWords(program: string, args: readonly string[]): string[] | null {
  const name = bare(program);
  let at = -1;
  if (SHELLS.test(name)) at = args.findIndex((w) => INNER.test(w));
  if (at === -1 && SH.test(name)) at = args.findIndex((w) => /^-[a-z]*c[a-z]*$/i.test(w));
  if (at === -1 && POWERSHELL.test(name)) {
    at = args.findIndex(runsText);
    // 古いPowerShellは、指定のない初めの言葉を、コマンドとして読む
    const first = args.findIndex((w) => !/^[-/]/.test(w));
    if (at === -1 && first !== -1 && !args.some((w) => short(w, 'file'))) return args.slice(first);
  }
  if (at === -1 && RUNS_PACKAGE.has(name.toLowerCase()))
    at = args.findIndex((w) => /^(-c|--call)$/.test(w));
  return at === -1 ? null : args.slice(at + 1);
}

/**
 * ほかのコマンドの出力か、ファイルの中身を、プログラムとして読む書き方か。
 * 動かすスクリプトも、文として渡したコマンドもない、シェルと言語
 */
export function readsInput(words: readonly string[]): boolean {
  const [program = '', ...args] = words;
  if (!READS_INPUT.test(bare(program))) return false;
  const given = args.filter((w, i) => w !== '<' && args[i - 1] !== '<' && !w.startsWith('<'));
  if (given.some((w) => w === '-' || w === '-s' || w === '/dev/stdin')) return true;
  return (
    given.every((w) => /^(-|\/[a-z?]{1,2}$)/i.test(w)) &&
    !given.some((w) => /^--?(version|help|test)$|^-[vVh]$/.test(w))
  );
}

/** 文を、区切りになりうる文字のすべてで切る */
const pieces = (text: string): string[][] =>
  text
    .split(/[;&|\n\r(){}`]/)
    .map((part) =>
      part
        .replaceAll(/["'^]|\\(?=\w+$)/g, '')
        .split(/\s+/)
        .filter((w) => w !== '' && w !== '$'),
    )
    .filter((words) => words.length > 0);

/** 「A=1 node x」の「node」から後ろ */
function plain(words: readonly string[]): string[] {
  const from = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w));
  return from === -1 ? [] : words.slice(from);
}

/** すぐ中に書かれたコマンド */
function direct(words: readonly string[], named: Named | undefined, top: boolean): string[][] {
  const [program, ...rest] = plain(words);
  if (program === undefined || /^git$/i.test(bare(program))) return [];
  const inner = innerWords(program, rest) ?? [];
  return [
    ...carried([program, ...rest], named, top),
    // 引用符で囲まずに並べた言葉は、そのまま1つのコマンドとしても読む
    ...(inner.length > 1 ? [inner] : []),
    ...pieces(inner.join(' ')),
  ];
}

/** 中に書かれたコマンドのすべて。中の中まで読む */
export function inners(words: readonly string[], named?: Named, depth = 0): string[][] {
  if (depth > 3) return [];
  return direct(words, named, depth === 0).flatMap((w) => [w, ...inners(w, named, depth + 1)]);
}

/** そのコマンド自身の読み方 */
export function selfReadings(words: readonly string[]): string[] {
  const [program, ...rest] = plain(words);
  if (program === undefined) return [];
  const name = bare(program);
  const own = [join(words), join([program, ...rest]), join([name, ...rest])];
  if (!/^git$/i.test(name)) return own;
  return [...own, ...gitParts(rest).rests.map((r) => join(['git', ...r]))];
}

/** 1つのコマンドの、いろいろな読み方。中に別のコマンドが書いてあれば、それも含む */
export function readings(words: readonly string[], depth = 0, named?: Named): string[] {
  const own = selfReadings(words);
  if (own.length === 0 || depth > 3) return own;
  return [
    ...own,
    ...direct(words, named, depth === 0).flatMap((w) => readings(w, depth + 1, named)),
  ];
}

/** 読み切れない文を、区切りになりうる文字のすべてで切り、それぞれをコマンドとして読む */
export function rough(text: string, depth = 0, named?: Named): string[] {
  return pieces(text).flatMap((words) => readings(words, depth, named));
}
