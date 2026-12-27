// 試すための見本。フロントとバックの2つのリポジトリを作る。
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
export const MARK = '.kiro-manager-sample';
const w = (d, f, s) => { const p = path.join(d, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const g = (d, ...a) => { const r = spawnSync('git', a, { cwd: d, windowsHide: true, encoding: 'utf8' }); if (r.status !== 0) throw new Error('見本を作れませんでした: ' + r.stderr); };
export function makeSamples(root) {
  const back = path.join(root, 'backend'), front = path.join(root, 'frontend'); if (fs.existsSync(path.join(root, MARK))) return { back, front };
  w(root, MARK, 'sample');
  w(back, 'openapi.json', JSON.stringify({ openapi: '3.1.0', info: { title: '注文API', version: '1.0.0' }, paths: { '/orders': { get: { responses: { 200: { description: '注文の一覧' } } } } }, components: { schemas: { Order: { type: 'object', required: ['id', 'name'], properties: { id: { type: 'integer' }, name: { type: 'string' } } } } } }, null, 2) + '\n');
  w(back, 'src/orders.js', "// 注文の一覧を返す\nexport const orders = [{ id: 1, name: 'りんご' }, { id: 2, name: 'みかん' }];\nexport function toJson(o) {\n  return { id: o.id, name: o.name };\n}\n");
  w(back, 'test.mjs', "import { orders, toJson } from './src/orders.js';\nif (toJson(orders[0]).name !== 'りんご') { console.log('不合格: 名前が違います'); process.exit(1); }\nconsole.log('テスト合格');\n");
  w(back, '.kiro/steering/api.md', '# API の決まり\n\n- 日付は YYYY-MM-DD の文字列で返す。\n- 項目を足す時は openapi.json も合わせる。\n');
  w(front, 'src/orderRow.js', "// 注文1件を画面の1行にする\nexport function orderRow(o) {\n  return `${o.id} ${o.name}`;\n}\n");
  w(front, 'test.mjs', "import { orderRow } from './src/orderRow.js';\nif (!orderRow({ id: 1, name: 'りんご' }).startsWith('1 りんご')) { console.log('不合格: 行の形が違います'); process.exit(1); }\nconsole.log('テスト合格');\n");
  w(front, '.kiro/steering/ui.md', '# 画面の決まり\n\n- 値がない項目は「未定」と出す。\n');
  for (const d of [back, front]) { w(d, 'package.json', '{ "type": "module", "private": true, "scripts": { "test": "node test.mjs" } }\n'); g(d, 'init', '-q', '-b', 'main'); for (const [k, v] of [['user.name', 'kiro-manager sample'], ['user.email', 'sample@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) g(d, 'config', k, v); g(d, 'add', '-A'); g(d, 'commit', '-q', '--no-verify', '-m', '見本'); }
  return { back, front };
}
