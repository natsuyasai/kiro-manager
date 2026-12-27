import path from 'node:path';
import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { explainCommand } from '../../src/shared/commands.ts';
import { parseDiff } from '../../src/shared/diff.ts';
import { DEFAULT_PROJECT, foldName, MAX_NAME, nameProblem } from '../../src/shared/names.ts';
import {
  isLive,
  isOpen,
  KIND_LABEL,
  needsUser,
  STATE_LABEL,
  stateAfterCheck,
  stateAfterReport,
} from '../../src/shared/states.ts';
import type { AreaMode, TaskKind, TaskState, TestResult } from '../../src/shared/types.ts';
import { text } from './arbitraries.ts';

describe('プロジェクトの名前', () => {
  prop.prop([fc.oneof(fc.string({ unit: 'grapheme' }), text)])(
    '通した名前は、ルートのすぐ下の1つのフォルダになる',
    (name) => {
      if (nameProblem(name) !== null) return;
      for (const p of [path.win32, path.posix]) {
        const root = p === path.win32 ? 'C:\\root' : '/root';
        const at = p.resolve(root, name);
        expect(p.dirname(at)).toBe(root);
        expect(p.basename(at)).toBe(name);
      }
    },
  );
  prop.prop([text, text])('同じに見える名前は、2つ作れない', (a, b) => {
    fc.pre(nameProblem(a) === null && nameProblem(b) === null);
    expect(nameProblem(a, [b]) === null).toBe(foldName(a) !== foldName(b));
    expect(nameProblem(a, [a.normalize('NFD').toUpperCase().toLowerCase()])).not.toBeNull();
  });
  test.each([
    ['', '名前を書いて'],
    ['  ', '名前を書いて'],
    ['あ'.repeat(MAX_NAME + 1), '60文字まで'],
    ['a/b', '「/」'],
    ['a\\b', '「\\」'],
    ['a:b', '「:」'],
    ['a\tb', '見えない文字'],
    ['a\u007F', '見えない文字'],
    [' a', '空白'],
    ['a ', '空白'],
    ['.a', '「.」'],
    ['a.', '「.」'],
    ['..', '「.」'],
    ['con', '特別'],
    ['NUL.txt', '特別'],
    ['Com1', '特別'],
    ['lpt9 .x', '特別'],
  ])('%j は使えない', (name, why) => {
    expect(nameProblem(name)).toContain(why);
  });
  test('同じ名前は、理由を伝える。既定の名前も使える形', () => {
    expect(nameProblem('a', ['A'])).toBe('同じ名前のプロジェクトがあります。');
    expect(nameProblem(DEFAULT_PROJECT)).toBeNull();
    // 大文字にすると同じでも、小文字で違うものは別の名前
    expect(foldName('ß')).not.toBe(foldName('SS'));
  });
  test.each([
    'icon',
    'falcon',
    'EC サイト',
    '注文-2026',
    'console',
    'com10',
    'v1.2',
    '既定',
    'あ'.repeat(MAX_NAME),
  ])('%j は使える', (name) => {
    expect(nameProblem(name, ['ほか'])).toBeNull();
  });
});

const result = (ok: boolean): TestResult => ({ ok, out: '', cmd: 'x', ms: 1 });

const judged = (test: TestResult | null, notes: string[]): TaskState =>
  stateAfterCheck('work', 'worktree', { test, notes });

describe('作業の状態', () => {
  const states = Object.keys(STATE_LABEL) as TaskState[];
  test('画面に出す名前は、空でなく、どれも違う', () => {
    for (const labels of [Object.values(STATE_LABEL), Object.values(KIND_LABEL)]) {
      expect(labels.every((l) => l !== '')).toBe(true);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });
  test('動いている、開いている、利用者を待つ', () => {
    expect(states.filter(isLive)).toEqual(['preparing', 'running']);
    expect(states.filter((s) => !isOpen(s))).toEqual(['proposed', 'done', 'dropped']);
    const waits = states.filter((state) => needsUser({ state, checking: false }));
    // 動いているものと、終わったもの以外は、すべて利用者の番になる。誰も待たない状態を作らない
    expect(waits).toEqual(states.filter((s) => !isLive(s) && s !== 'done' && s !== 'dropped'));
    expect(states.some((state) => needsUser({ state, checking: true }))).toBe(false);
  });
  test('報告の後の状態', () => {
    expect(stateAfterReport('work', { status: 'done' })).toBe('check');
    expect(stateAfterReport('agree', { status: 'done' })).toBe('check');
    expect(stateAfterReport('research', { status: 'done' })).toBe('done');
    expect(stateAfterReport('research', { status: 'question' })).toBe('question');
    expect(stateAfterReport('work', { status: 'blocked' })).toBe('blocked');
  });
  test('テストに落ちたもの、テストのないもの、気になる点のあるものは、統合待ちにしない', () => {
    expect(judged(result(true), [])).toBe('ready');
    expect(judged(result(false), [])).toBe('check');
    expect(judged(null, [])).toBe('check');
    expect(judged(result(true), ['x'])).toBe('check');
  });
  const kinds = fc.constantFrom<TaskKind>('agree', 'work', 'research');
  const modes = fc.constantFrom<AreaMode>('worktree', 'plain', 'read');
  prop.prop([kinds, modes, fc.option(fc.boolean()), fc.array(fc.string())])(
    '統合待ちになるのは、Gitの写しで、テストに合格し、気になる点がない変更だけ',
    (kind, mode, ok, notes) => {
      const state = stateAfterCheck(kind, mode, { test: ok === null ? null : result(ok), notes });
      const clean = kind !== 'agree' && mode === 'worktree' && ok === true && notes.length === 0;
      expect(state === 'ready').toBe(clean);
      if (kind === 'agree') expect(state).toBe('agree');
      else if (!clean) expect(state).toBe('check');
    },
  );
});

describe('コマンドの説明', () => {
  test.each([
    ['git add -A', '次のコミットに入れる'],
    ['git add src/a.js test.mjs', '挙げたファイル'],
    [" git commit -q -m '配送日を足す' ", '記録します'],
    ['git commit -m "x"', '記録します'],
    ['git add a b c', '挙げたファイル'],
    ['git status', '何も変えません'],
    ['git diff', '何も変えません'],
    ['git diff --stat --cached', '何も変えません'],
    ['git log', '何も変えません'],
    ['git log -25', '何も変えません'],
    ['git log -n10 --oneline', '何も変えません'],
    ['node a.cjs', 'プログラム'],
    ['node a.js', 'プログラム'],
    ['node a.ts', 'プログラム'],
    ['git status --short', '何も変えません'],
    ['git diff --stat', '何も変えません'],
    ['git log --oneline -n 5', '何も変えません'],
    ['npm run test', 'テスト'],
    ['pnpm test', 'テスト'],
    ['node test.mjs', 'プログラム'],
  ])('%s', (command, part) => {
    expect(explainCommand(command)).toContain(part);
  });
  test.each([
    'git push',
    'git add ../x; rm -rf .',
    'npm test && del x',
    'node test.mjs | sh',
    'node test.mjs\nrm x',
    'git commit -m "$(rm x)"',
    'git commit -m "`rm x`"',
    'node -e "x"',
    'npm install',
    'xgit status',
    'git status x',
    'git add',
    'git addx',
    'git add a $x',
    'git add a "b c"',
    'git commit',
    "git commit -m 'a' --amend",
    'git commit -m "a" x',
    'git commit -m x',
    'git diff --output=x',
    'git diff x',
    'git log --all',
    'git log -n',
    'npm test --fix',
    'npm run test:all',
    'npx npm test',
    'node test.mjs --write',
    'node test.py',
    'node ../a b.js',
    'git add -f a',
    'git add a -f',
    'git add --all-x',
    'git commit -m "a" x',
    'sudo git add -A',
    'sudo git add a',
    "sudo git commit -m 'a'",
    'sudo git diff',
    'sudo git log',
    'sudo npm test',
    'sudo node a.js',
    '',
  ])('%j は説明しない', (command) => {
    expect(explainCommand(command)).toBeNull();
  });
  prop.prop([fc.string(), fc.constantFrom(';', '&', '|', '<', '>', '\n'), fc.string()])(
    'つなげたコマンドは、決して説明しない',
    (a, joint, b) => {
      expect(explainCommand(`git status${a}${joint}${b}x`)).toBeNull();
    },
  );
});

describe('差分の読み取り', () => {
  const HEAD = 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n';
  test('行番号と、途中の省略', () => {
    const lines = parseDiff(
      `${HEAD}@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -10 +10,2 @@ 関数\n j\n+k\n`,
    );
    expect(lines).toEqual([
      { kind: 'same', number: 1, text: 'a' },
      { kind: 'del', number: 2, text: 'b' },
      { kind: 'add', number: 2, text: 'B' },
      { kind: 'same', number: 3, text: 'c' },
      { kind: 'gap', number: null, text: '関数' },
      { kind: 'same', number: 10, text: 'j' },
      { kind: 'add', number: 11, text: 'k' },
    ]);
  });
  test('2けたの行数と、行の中にある区切りに似た文', () => {
    const lines = parseDiff('@@ -10,12 +20,34 @@ a @@ b\n x@@ -1 +1 @@\n');
    expect(lines).toEqual([{ kind: 'same', number: 20, text: 'x@@ -1 +1 @@' }]);
    expect(parseDiff('+a\n@@ -5 +7 @@\n+b\n').map((l) => [l.kind, l.number, l.text])).toEqual([
      ['add', 1, 'a'],
      ['gap', null, ''],
      ['add', 7, 'b'],
    ]);
  });
  test('消した行の番号は、変更前のもの', () => {
    const lines = parseDiff('@@ -5,2 +9 @@\n-a\n-b\n+c\n');
    expect(lines.map((l) => l.number)).toEqual([5, 6, 9]);
  });
  test('見出しのない新しいファイルと、お知らせの行', () => {
    expect(parseDiff('+a\n+b')).toMatchObject([
      { kind: 'add', number: 1 },
      { kind: 'add', number: 2 },
    ]);
    expect(parseDiff('このファイルに変更はありません。')).toEqual([
      { kind: 'note', number: null, text: 'このファイルに変更はありません。' },
    ]);
    expect(parseDiff('')).toEqual([]);
  });
  prop.prop([fc.array(text.map((s) => s.replaceAll('\n', ' ')))])(
    '新しいファイルの行は、1つも落とさない',
    (rows) => {
      fc.pre(rows.length > 0);
      const lines = parseDiff(
        `${HEAD}@@ -0,0 +1,${rows.length} @@\n${rows.map((r) => `+${r}`).join('\n')}\n`,
      );
      expect(lines.map((l) => l.text)).toEqual(rows);
      expect(lines.map((l) => l.number)).toEqual(rows.map((_, i) => i + 1));
    },
  );
});
