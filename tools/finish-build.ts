// まとめたファイルに、いっしょに入れた部品の利用条件を添える。
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { VERSION } from '../src/shared/version.ts';

const PARTS = ['react', 'react-dom', 'scheduler', 'lucide-react'];
/** schedulerは、直接は使っていない。react-domから見える所にある */
const inside = createRequire(createRequire(import.meta.url).resolve('react-dom'));

const texts = PARTS.map((name) => {
  const dir = path.dirname(inside.resolve(`${name}/package.json`));
  const license = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8').trim();
  return `${name}\n${'='.repeat(name.length)}\n\n${license}\n`;
});
fs.writeFileSync(path.join('dist', 'LICENSES.txt'), texts.join('\n\n'));
// distだけを取り出しても、JavaScriptのモジュールとして動き、どの版か分かるようにする
fs.writeFileSync(
  path.join('dist', 'package.json'),
  `${JSON.stringify({ type: 'module', version: VERSION })}\n`,
);
