// まとめたファイルに、いっしょに入れた部品の利用条件を添える。
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { VERSION } from '../src/shared/version.ts';

const PARTS = ['react', 'react-dom', 'scheduler', 'lucide-react'];
/** 直接使っているので、そのまま見つかるもの */
const DIRECT = [
  'yaml',
  'node-pty',
  '@xterm/xterm',
  '@xterm/addon-fit',
  '@xterm/headless',
  '@xterm/addon-serialize',
];
/** schedulerは、直接は使っていない。react-domから見える所にある */
const inside = createRequire(createRequire(import.meta.url).resolve('react-dom'));

const texts = PARTS.map((name) => {
  const dir = path.dirname(inside.resolve(`${name}/package.json`));
  const license = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8').trim();
  return `${name}\n${'='.repeat(name.length)}\n\n${license}\n`;
});
const direct = DIRECT.map((name) => {
  const file = path.join('node_modules', name, 'LICENSE');
  // @xterm/headlessには付いていない。@xterm/xtermと同じもの
  const license = fs
    .readFileSync(fs.existsSync(file) ? file : 'node_modules/@xterm/xterm/LICENSE', 'utf8')
    .trim();
  return `${name}\n${'='.repeat(name.length)}\n\n${license}\n`;
});
fs.writeFileSync(path.join('dist', 'LICENSES.txt'), [...texts, ...direct].join('\n\n'));
// distだけを取り出しても、JavaScriptのモジュールとして動き、どの版か分かるようにする
fs.writeFileSync(
  path.join('dist', 'package.json'),
  `${JSON.stringify({ type: 'module', version: VERSION })}\n`,
);

// ターミナルの部品は、このPCで使う分だけを dist に写す。dist だけを入れ替えても動く
const from = path.join('node_modules', 'node-pty');
const to = path.join('dist', 'node_modules', 'node-pty');
fs.rmSync(to, { recursive: true, force: true });
const here = path.join('prebuilds', `${process.platform}-${process.arch}`);
for (const part of [
  'package.json',
  'LICENSE',
  'lib',
  here,
  path.join('build', 'Release', 'pty.node'),
])
  if (fs.existsSync(path.join(from, part)))
    fs.cpSync(path.join(from, part), path.join(to, part), {
      recursive: true,
      dereference: true,
      // 調べるための情報と、テスト。動かすのには要らない
      filter: (f) => !/\.(?:pdb|map|test\.js)$/.test(f),
    });
