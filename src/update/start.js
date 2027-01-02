// 更新の入口。古いNode.jsでも、必要な版を伝えられるように、ここだけはJavaScriptのままにする。
const NEEDED = 24;
const now = process.versions.node;
if (Number.parseInt(now, 10) < NEEDED) {
  process.stdout.write(
    `\n  Node.js ${NEEDED} 以上が必要です（今は ${now}）。\n  https://nodejs.org/ から新しいNode.jsをインストールして、もう一度${process.platform === 'win32' ? '開いて' : '実行して'}ください。何も変えていません。\n\n`,
  );
  process.exitCode = 1;
} else {
  // 試験的な機能を使うという、Node.jsの注意は出さない
  process.removeAllListeners('warning');
  await import('./main.ts');
}
