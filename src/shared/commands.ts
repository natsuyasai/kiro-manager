// よくあるコマンドを、普通の言葉で説明する。言い切れない時は何も返さない。
const KNOWN: readonly [RegExp, string][] = [
  [/^git add( -A| \.| --all)$/, '変更したファイルを、次のコミットに入れる準備をします。'],
  [
    /^git add [\w./][\w./-]*( [\w./][\w./-]*)*$/,
    '挙げたファイルを、次のコミットに入れる準備をします。',
  ],
  [/^git commit( -q)? -m ('[^'`$]*'|"[^"`$]*")$/, '準備した変更を、作業用のブランチに記録します。'],
  [/^git status( -s| --short| --porcelain)?$/, '変更のあるファイルを調べます。何も変えません。'],
  [/^git diff( --stat| --cached| --staged)*$/, '変更の中身を表示します。何も変えません。'],
  [/^git log( --oneline| -n? ?\d+)*$/, 'これまでのコミットを表示します。何も変えません。'],
  [
    /^(npm|pnpm|yarn) (run )?test$/,
    '登録されているテストを動かします。Kiroが書いたコードも動きます。',
  ],
  [
    /^node [\w./-]+\.([mc]?js|ts)$/,
    'このファイルのプログラムを動かします。Kiroが書いたコードも動きます。',
  ],
];

/** 説明できなければnull。つなげたコマンドは、一部だけ説明すると危ないので説明しない */
const nameOf = (program: string): string =>
  (program.split(/[\\/]/).at(-1) ?? '').toLowerCase().replace(/\.(exe|cmd|bat|ps1|com)$/, '');

/** 後ろに書いたコマンドか、渡したプログラムを、そのまま動かすもの */
const WRAPPERS =
  /^(cmd|sh|bash|zsh|dash|ksh|fish|pwsh|powershell|env|xargs|sudo|doas|nohup|time|timeout|nice|start|start-process|call|exec|command|eval|iex|invoke-expression|npx|bunx|uvx|pipx|node|tsx|ts-node|deno|python[\d.]*|py|ruby|php|perl)$/;
/** 決まった言葉の後ろのコマンドを動かすもの。空の言葉は、名前のすぐ後ろ */
const SUB_WRAPPERS: readonly [RegExp, RegExp][] = [
  [/^(npm|pnpm)$/, /^(exec|x|dlx)?$/],
  [/^(yarn|bun)$/, /^(exec|x|dlx|run)?$/],
  [/^(docker|podman|nerdctl)$/, /^(run|exec|compose)?$/],
  [/^(uv|poetry|pipenv|bundle|composer|conda|mamba|pdm|hatch|rye)$/, /^(run|exec)?$/],
];
const isSwitch = (w: string): boolean => /^(-|\/[a-z?]{1,2}$)/i.test(w) || /^[A-Za-z_]\w*=/.test(w);

/**
 * 包むコマンドのすぐ後ろが、何にでも合う書き方か。「cmd /c *」「pnpm exec *」「sh *」。
 * こう書いた許可は、中でどのプログラムでも動かせる
 */
export function wrapsAnything(pattern: string): boolean {
  const words = pattern.trim().split(/\s+/);
  const name = nameOf(words[0] ?? '');
  const at = words.findIndex((w, i) => i > 0 && !isSwitch(w));
  const inner = at === -1 ? '' : (words[at] ?? '');
  if (WRAPPERS.test(name))
    return inner === '' || inner.includes('*') || wrapsAnything(words.slice(at).join(' '));
  const subs = SUB_WRAPPERS.find(([re]) => re.test(name))?.[1];
  if (subs === undefined) return false;
  // 「pnpm *」は、「pnpm exec」も、名前の付いたプログラムも動かせる
  if (inner === '' || inner.includes('*')) return true;
  return subs.test(inner) && wrapsAnything(['sh', ...words.slice(at + 1)].join(' '));
}

export function explainCommand(command: string): string | null {
  const plain = command.trim();
  if (/[\n;&|<>]/.test(plain)) return null;
  return KNOWN.find(([re]) => re.test(plain))?.[1] ?? null;
}
