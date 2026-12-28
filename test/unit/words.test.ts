// 用語集の「使わない言葉」が、画面、エラー、READMEの文に残っていないかを調べる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = path.join(import.meta.dirname, '../..');
const read = (f: string): string => fs.readFileSync(path.join(ROOT, f), 'utf8');

/** Kiroが読む文。画面の言葉ではない */
const HIDDEN = new Set([
  'src/server/kiro/prompts.ts',
  'src/server/kiro/blocks.ts',
  'src/server/kiro/flow-prompts.ts',
  'src/server/kiro/lead-prompts.ts',
]);

const sources = fs
  .readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
  .map((f) => `src/${f.replaceAll('\\', '/')}`)
  .filter((f) => /\.(?:tsx?|html)$/.test(f) && !HIDDEN.has(f));

/** 表の1行から、使わない言葉を取り出す。かっこは人への説明 */
function retired(doc: string): string[] {
  const table = doc.split('## 言葉')[1]?.split('\n## ')[0] ?? '';
  return table
    .split('\n')
    .filter((l) => l.startsWith('| '))
    .slice(2)
    .flatMap((l) => (l.split('|')[3] ?? '').replaceAll(/（[^）]*）/g, '').split('、'))
    .map((w) => w.trim())
    .filter((w) => w !== '');
}

/** コメントは画面に出ない。行の数は変えない */
const noComments = (s: string): string =>
  s
    .replaceAll(/\/\*[\s\S]*?\*\//g, (m) => m.replaceAll(/[^\n]/g, ''))
    .replaceAll(/(?<=^|\s)\/\/.*$/gm, '');

function leftovers(text: string, words: readonly string[]): string[] {
  return text.split('\n').flatMap((line, i) => {
    const plain = line.replaceAll('メインセッション', '');
    return words
      .filter((w) => plain.includes(w))
      .map((w) => `${i + 1}行目「${w}」: ${line.trim().slice(0, 80)}`);
  });
}

/** 用語集は、使わない言葉そのものを並べている */
const PAGES = fs
  .readdirSync(path.join(ROOT, 'docs'))
  .filter((f) => f.endsWith('.md') && f !== 'glossary.md')
  .map((f) => `docs/${f}`);

const words = retired(read('docs/glossary.md'));

describe('画面の言葉', () => {
  test('用語集から、使わない言葉を読み取れる', () => {
    expect(words.length).toBeGreaterThan(30);
    for (const w of ['メイン', '頼みごと', '場所', 'あなたの番', '明暗', '組み立て']) {
      expect(words).toContain(w);
    }
  });
  test('残っていれば、行と言葉を挙げる', () => {
    const text = noComments(
      "// 場所\n/* 写し\n */ const a = 'メインに送る'; // 見本\n'メインセッション'",
    );
    expect(leftovers(text, words)).toEqual([
      "3行目「メイン」: const a = 'メインに送る';",
      "3行目「送る」: const a = 'メインに送る';",
    ]);
  });
  test.each(sources)('%s', (f) => {
    expect(leftovers(noComments(read(f)), words)).toEqual([]);
  });
  test.each([
    'README.md',
    ...PAGES,
    'start.cmd',
    'practice.cmd',
    'sample.cmd',
    'update.cmd',
    'back.cmd',
  ])('%s', (f) => {
    expect(leftovers(read(f), words)).toEqual([]);
  });
});
