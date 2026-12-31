// ターミナルの部品（node-pty）には、Linux用のできあがったものが付いていない。
// ビルドの時に、まだなければ、このPCでビルドする。できなくても、ビルドは続ける（ターミナルだけが使えない）。
// pnpm run から呼ばれた時は、pnpmに入っている node-gyp の場所が、環境変数で渡される。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dir = fs.realpathSync(path.join('node_modules', 'node-pty'));
const ready = [
  path.join(dir, 'prebuilds', `${process.platform}-${process.arch}`),
  path.join(dir, 'build', 'Release', 'pty.node'),
].some((p) => fs.existsSync(p));

if (process.platform !== 'win32' && !ready) {
  const gyp = process.env['npm_config_node_gyp'];
  const r =
    gyp === undefined
      ? spawnSync('node-gyp', ['rebuild'], { cwd: dir, encoding: 'utf8' })
      : spawnSync(process.execPath, [gyp, 'rebuild'], { cwd: dir, encoding: 'utf8' });
  if (r.status === 0) process.stdout.write('ターミナルの部品をビルドしました。\n');
  else {
    const tail = `${r.stdout}${r.stderr}${r.error?.message ?? ''}`.trimEnd().split('\n').slice(-8);
    process.stdout.write(
      [
        '',
        '注意: ターミナルの部品をビルドできませんでした。ほかの機能は使えますが、右の「ターミナル」だけは開けません。',
        '使う時は、C++のコンパイラー、make、python3 を入れてから、もう一度ビルドしてください（pnpm run build）。',
        'Ubuntuなら: sudo apt install build-essential python3',
        ...tail.map((l) => `  ${l}`),
        '',
        '',
      ].join('\n'),
    );
  }
}
