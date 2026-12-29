import path from 'node:path';
import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { explainCommand } from '../../src/shared/commands.ts';
import { parseDiff } from '../../src/shared/diff.ts';
import {
  FIRST_PROJECT,
  folderOf,
  folderProblem,
  foldName,
  jobTitle,
  labelProblem,
  MAX_NAME,
  suggestFolder,
} from '../../src/shared/names.ts';
import {
  isLive,
  isOpen,
  KIND_LABEL,
  needsUser,
  STATE_LABEL,
  stateAfterCheck,
  stateAfterReport,
  stateText,
  whyNoUndo,
  withMain,
} from '../../src/shared/states.ts';
import type { AreaMode, TaskKind, TaskState, TestResult } from '../../src/shared/types.ts';
import { text } from './arbitraries.ts';

describe('プロジェクトの名前', () => {
  prop.prop([fc.oneof(fc.string({ unit: 'grapheme' }), text)])(
    '通した名前は、ルートのすぐ下の1つのフォルダになる',
    (name) => {
      if (folderProblem(name, []) !== null) return;
      for (const p of [path.win32, path.posix]) {
        const root = p === path.win32 ? 'C:\\root' : '/root';
        const at = p.resolve(root, name);
        expect(p.dirname(at)).toBe(root);
        expect(p.basename(at)).toBe(name);
      }
    },
  );
  prop.prop([text, text])('同じに見える名前は、2つ作れない', (a, b) => {
    fc.pre(folderProblem(a, []) === null && folderProblem(b, []) === null);
    expect(folderProblem(a, [b]) === null).toBe(foldName(a) !== foldName(b));
    expect(folderProblem(a, [a.normalize('NFD').toUpperCase().toLowerCase()])).not.toBeNull();
  });
  test.each([
    ['', '名前を入力して'],
    ['  ', '名前を入力して'],
    ['あ'.repeat(MAX_NAME + 1), '60文字まで'],
    ['a/b', '「/」'],
    ['a\\b', '「\\」'],
    ['a:b', '「:」'],
    ['a\tb', '制御文字'],
    ['a\u007F', '制御文字'],
    [' a', '空白'],
    ['a ', '空白'],
    ['.a', '「.」'],
    ['a.', '「.」'],
    ['..', '「.」'],
    ['con', '予約名'],
    ['NUL.txt', '予約名'],
    ['Com1', '予約名'],
    ['lpt9 .x', '予約名'],
  ])('%j は使えない', (name, why) => {
    expect(folderProblem(name, [])).toContain(why);
  });
  test('同じ名前は、理由を伝える。既定の名前も使える形', () => {
    expect(folderProblem('a', ['A'])).toContain('ほかのプロジェクトが使っています');
    expect(labelProblem('a', ['A'])).toBe(
      '同じ名前のプロジェクトがあります。別の名前にしてください。',
    );
    expect(folderProblem(FIRST_PROJECT.folder, [])).toBeNull();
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
    expect(folderProblem(name, ['ほか'])).toBeNull();
  });
});

describe('表示名とフォルダ名', () => {
  const any = fc.oneof(fc.string({ unit: 'grapheme' }), text);
  prop.prop([any, fc.array(any, { maxLength: 4 })])(
    'どんな表示名からも、使えるフォルダ名の案ができる',
    (name, others) => {
      const twice = [...others, suggestFolder(name, others)];
      expect(folderProblem(suggestFolder(name, others), others)).toBeNull();
      expect(folderProblem(suggestFolder(name, twice), twice)).toBeNull();
    },
  );
  prop.prop([any])('そのまま使える名前なら、案も同じ', (name) => {
    fc.pre(folderProblem(name, []) === null);
    expect(suggestFolder(name, [])).toBe(name);
  });
  prop.prop([any])('題名は、改行を含まない短い1行', (words) => {
    const title = jobTitle(words);
    expect(title.length).toBeLessThanOrEqual(40);
    expect(title).not.toMatch(/\n/);
  });
  test.each([
    ['A社: 注文/在庫', [], 'A社- 注文-在庫'],
    ['在庫', ['在庫', '在庫-2'], '在庫-3'],
    ['CON', [], 'project-CON'],
    ['...', [], 'project'],
    ['  .. a . b ..  ', [], 'a . b'],
    ['nul .txt', [], 'project-nul .txt'],
    ['あ'.repeat(80), ['あ'.repeat(60)], `${'あ'.repeat(58)}-2`],
  ])('%j の案', (name, others, made) => {
    expect(suggestFolder(name, others)).toBe(made);
  });
  test('表示名には、フォルダに使えない文字も書ける', () => {
    expect(labelProblem('A社: 注文/在庫', [])).toBeNull();
    expect(labelProblem('', [])).toContain('入力して');
    expect(labelProblem('a\nb', [])).toContain('制御文字');
    expect([folderOf('C:\\p\\店'), folderOf('/p/shop')]).toEqual(['店', 'shop']);
  });
  test('依頼の題名は、初めの一文', () => {
    expect(jobTitle('注文に配送日を足して。APIは「C:\\work」です。')).toBe('注文に配送日を足して');
    expect(jobTitle('「D:\\資料\\会議 メモ」と /home/me/a を1つに。')).toBe(
      '「会議 メモ」と a を1つに',
    );
    expect(jobTitle('。\n  a   b')).toBe('。 a b');
    expect(jobTitle('あ'.repeat(40))).toBe('あ'.repeat(40));
    expect(jobTitle('注文/在庫を1/2にして')).toBe('注文/在庫を1/2にして');
    expect(jobTitle(`  ${'あ'.repeat(50)}\nb`)).toBe(`${'あ'.repeat(39)}…`);
  });
});

const result = (ok: boolean): TestResult => ({ ok, out: '', cmd: 'x', ms: 1 });

const shownAs = (o: Partial<Parameters<typeof stateText>[0]>): string =>
  stateText({ state: 'check', checking: false, ...o });

const judged = (test: TestResult | null, notes: string[]): TaskState =>
  stateAfterCheck('work', 'worktree', { test, notes });

const task = (state: TaskState, own = false, checking = false) => ({ state, checking, own });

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
    expect(states.filter((s) => !isOpen(s))).toEqual(['proposed', 'queued', 'done', 'dropped']);
    const waits = states.filter((state) => needsUser({ state, checking: false }));
    // 動いているものと、順番待ちと、終わったもの以外は、すべて利用者の番になる。誰も待たない状態を作らない
    const moves = new Set<TaskState>(['queued', 'done', 'dropped']);
    expect(waits).toEqual(states.filter((s) => !isLive(s) && !moves.has(s)));
    expect(states.some((state) => needsUser({ state, checking: true }))).toBe(false);
  });
  test('変更を元に戻せるのは、その作業も、成果物を書くメインセッションも動いていない時だけ', () => {
    for (const state of states) {
      // 動いている作業は、止めてから戻す
      expect(whyNoUndo(task(state), 'idle') ?? '戻せる', state).toContain(
        isLive(state) ? '停止してから' : '戻せる',
      );
      // 検査の途中は、どの状態でも戻せない
      expect(whyNoUndo(task(state, false, true), 'idle'), state).toContain('停止してから');
    }
    // メインセッションの成果物は、応答の途中でも書き換わる
    expect(whyNoUndo(task('done', true), 'running')).toContain('メインセッションが応答しています');
    expect(whyNoUndo(task('done', true), 'idle')).toBeNull();
    expect(whyNoUndo(task('done', true), 'stopped')).toBeNull();
    // 作業の変更は、メインセッションが応答していても戻せる
    expect(whyNoUndo(task('check'), 'running')).toBeNull();
  });
  test('任せた作業は、利用者かメインセッションのどちらか一方だけが次を決める', () => {
    const waits = states.filter((state) => needsUser({ state, checking: false }));
    for (const state of states) {
      const t = { state, checking: false, led: true };
      expect(needsUser(t) && withMain(t)).toBe(false);
      // マージだけは、完了の報告の後に利用者へ渡す
      expect(needsUser(t) || withMain(t) || state === 'ready').toBe(waits.includes(state));
      expect(withMain({ ...t, led: false })).toBe(false);
      expect(needsUser({ ...t, next: '続き' }) || withMain({ ...t, next: '続き' })).toBe(false);
    }
    // 始めること、ワークフローの計画、止まった後は、任せていても利用者が決める
    const only = states.filter((state) => needsUser({ state, checking: false, led: true }));
    expect(only).toEqual(['proposed', 'plan', 'stopped']);
  });
  test('画面に出す状態', () => {
    expect(shownAs({})).toBe('結果の確認待ち');
    expect(shownAs({ led: true })).toBe('メインセッションが確認中');
    expect(shownAs({ led: true, state: 'ready' })).toBe('マージ待ち');
    expect(shownAs({ led: true, checking: true })).toBe('検査中');
    expect(shownAs({ led: true, next: '続き' })).toBe('順番待ち');
  });
  test('報告の後の状態', () => {
    expect(stateAfterReport('work', { status: 'done' })).toBe('check');
    expect(stateAfterReport('agree', { status: 'done' })).toBe('check');
    expect(stateAfterReport('research', { status: 'done' })).toBe('done');
    expect(stateAfterReport('research', { status: 'question' })).toBe('question');
    expect(stateAfterReport('work', { status: 'blocked' })).toBe('blocked');
  });
  test('テストに落ちたもの、テストのないもの、気になる点のあるものは、マージ待ちにしない', () => {
    expect(judged(result(true), [])).toBe('ready');
    expect(judged(result(false), [])).toBe('check');
    expect(judged(null, [])).toBe('check');
    expect(judged(result(true), ['x'])).toBe('check');
  });
  const kinds = fc.constantFrom<TaskKind>('agree', 'work', 'research');
  const modes = fc.constantFrom<AreaMode>('worktree', 'plain', 'read');
  prop.prop([kinds, modes, fc.option(fc.boolean()), fc.array(fc.string())])(
    'マージ待ちになるのは、Gitの写しで、テストに合格し、気になる点がない変更だけ',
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
