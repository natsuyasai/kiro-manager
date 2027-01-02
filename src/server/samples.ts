// 試すためのサンプル。フロントとバックの2つのリポジトリと、Gitのないフォルダを作る。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MARK = '.kiro-manager-sample';

function write(dir: string, file: string, text: string): void {
  const p = path.join(dir, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

function git(dir: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd: dir, windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`サンプルを作れませんでした: ${r.stderr}`);
}

const OPENAPI = {
  openapi: '3.1.0',
  info: { title: '注文API', version: '1.0.0' },
  paths: { '/orders': { get: { responses: { 200: { description: '注文の一覧' } } } } },
  components: {
    schemas: {
      Order: {
        type: 'object',
        required: ['id', 'name'],
        properties: { id: { type: 'integer' }, name: { type: 'string' } },
      },
    },
  },
};

const PACKAGE = '{ "type": "module", "private": true, "scripts": { "test": "node test.mjs" } }\n';

const API_RULES = `# API の決まり

- 日付は YYYY-MM-DD の文字列で返す。
- 項目を足す時は openapi.json も合わせる。
`;

const UI_RULES = `# 画面の決まり

- 値がない項目は「未定」と出す。
`;

const BACKEND: Record<string, string> = {
  'package.json': PACKAGE,
  'openapi.json': `${JSON.stringify(OPENAPI, null, 2)}\n`,
  'src/orders.js': `// 注文の一覧を返す
export const orders = [{ id: 1, name: 'りんご' }, { id: 2, name: 'みかん' }];
export function toJson(o) {
  return { id: o.id, name: o.name };
}
`,
  'test.mjs': `import { orders, toJson } from './src/orders.js';
if (toJson(orders[0]).name !== 'りんご') { console.log('不合格: 名前が違います'); process.exit(1); }
console.log('テスト合格');
`,
  '.kiro/steering/api.md': API_RULES,
  // Claude Codeが読む決まり。Kiroのものと同じ内容にする
  'CLAUDE.md': API_RULES,
};

const FRONTEND: Record<string, string> = {
  'package.json': PACKAGE,
  'src/orderRow.js': `// 注文1件を画面の1行にする
export function orderRow(o) {
  return \`\${o.id} \${o.name}\`;
}
`,
  'test.mjs': `import { orderRow } from './src/orderRow.js';
if (!orderRow({ id: 1, name: 'りんご' }).startsWith('1 りんご')) { console.log('不合格: 行の形が違います'); process.exit(1); }
console.log('テスト合格');
`,
  '.kiro/steering/ui.md': UI_RULES,
  'CLAUDE.md': UI_RULES,
};

const NOTES: Record<string, string> = {
  '10月の打ち合わせ.txt':
    '10月の打ち合わせ\n- 注文の画面を見やすくする\n- 配送日を出してほしいという声が多い\n',
  '11月の打ち合わせ.txt': '11月の打ち合わせ\n- 配送日はAPIにも足す\n- 値がない時の書き方を決める\n',
};

export interface Samples {
  back: string;
  front: string;
  notes: string;
}

export function makeSamples(root: string): Samples {
  const back = path.join(root, 'backend');
  const front = path.join(root, 'frontend');
  const notes = path.join(root, '打ち合わせメモ');
  const mark = path.join(root, MARK);
  const made = { back, front, notes };
  if (fs.existsSync(mark)) return made;
  for (const [dir, files] of [
    [back, BACKEND],
    [front, FRONTEND],
    [notes, NOTES],
  ] as const) {
    for (const [file, text] of Object.entries(files)) write(dir, file, text);
    if (dir === notes) continue;
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.name', 'kiro-manager sample');
    git(dir, 'config', 'user.email', 'sample@example.invalid');
    git(dir, 'config', 'commit.gpgsign', 'false');
    git(dir, 'config', 'core.autocrlf', 'false');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '--no-verify', '-m', 'サンプル');
  }
  write(root, MARK, 'sample');
  return made;
}

/** サンプルで最初に送る文の例 */
export const sampleTexts = (s: Samples): string[] => [
  `注文に配送日を足して。APIは「${s.back}」、画面は「${s.front}」です。`,
  `「${s.notes}」のメモを、1つのまとめにして。`,
  `「${s.back}」で、注文のAPIが何を返すか調べて。`,
];
