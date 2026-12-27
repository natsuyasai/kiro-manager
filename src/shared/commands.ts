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
export function explainCommand(command: string): string | null {
  const plain = command.trim();
  if (/[\n;&|<>]/.test(plain)) return null;
  return KNOWN.find(([re]) => re.test(plain))?.[1] ?? null;
}
