// まとめたファイルに、いっしょに入れた部品の利用条件を添える。
import fs from 'node:fs';
import path from 'node:path';

const PARTS = ['react', 'react-dom', 'scheduler', 'lucide-react'];

const texts = PARTS.map((name) => {
  const dir = path.join('node_modules', name);
  const license = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8').trim();
  return `${name}\n${'='.repeat(name.length)}\n\n${license}\n`;
});
fs.writeFileSync(path.join('dist', 'LICENSES.txt'), texts.join('\n\n'));
// distだけを取り出しても、JavaScriptのモジュールとして動くようにする
fs.writeFileSync(path.join('dist', 'package.json'), '{ "type": "module" }\n');
