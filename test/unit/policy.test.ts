import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test as prop, fc } from '@fast-check/vitest';
import { afterAll, describe, expect, test } from 'vitest';
import type { Json } from '../../src/server/common/json.ts';
import { WIN } from '../../src/server/common/proc.ts';
import { inside } from '../../src/server/approvals/inside.ts';
import {
  commandOf,
  filesOf,
  isCommand,
  judge,
  settingOf,
} from '../../src/server/approvals/policy.ts';
import { RANGES } from '../../src/shared/range.ts';
import { tempDir } from '../support/places.ts';
import { relPath } from './arbitraries.ts';

const TMP = tempDir('kmp 日本-');
const root = path.join(TMP, 'root');
const out = path.join(TMP, 'out');
fs.mkdirSync(path.join(root, 'src'), { recursive: true });
fs.mkdirSync(out);
fs.symlinkSync(out, path.join(root, 'link'));
fs.symlinkSync(path.join(out, 'none'), path.join(root, 'dangling'));
fs.symlinkSync(path.join(root, 'src'), path.join(root, 'inner'));
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

const file = (kind: string, p: string, more: Json = {}): Json => ({
  kind,
  rawInput: { path: p, ...more },
});
const command = (c: unknown): Json => ({ kind: 'execute', rawInput: { command: c } });

describe('フォルダの内と外', () => {
  prop.prop([relPath])('中の場所は、どの書き方でも同じ答えになる', (rel) => {
    const full = path.join(root, rel);
    for (const p of [rel, full, pathToFileURL(full).href, `src/../${rel}`]) {
      expect(inside(root, p)).toBe(rel);
    }
  });
  prop.prop([relPath, fc.integer({ min: 1, max: 5 })])(
    '上へ出る場所は、中とみなさない',
    (rel, up) => {
      expect(inside(root, `${'../'.repeat(up)}よそ/${rel}`)).toBeNull();
      expect(inside(root, path.join(out, rel))).toBeNull();
      expect(inside(root, `link/${rel}`)).toBeNull();
      expect(inside(root, `${root}2/${rel}`)).toBeNull();
    },
  );
  test('リンク、root自身、ないroot', () => {
    expect(inside(root, 'dangling')).toBeNull();
    expect(inside(root, 'dangling/x')).toBeNull();
    expect(inside(root, 'inner/a')).toBe('src/a');
    expect(inside(root, '.')).toBeNull();
    expect(inside(path.join(TMP, 'none'), 'a')).toBeNull();
    expect(inside(root, 'file:///%E0%A4%A')).toBeNull();
    expect(inside(root, pathToFileURL(path.join(root, 'a')).href.replace('file:', 'FILE:'))).toBe(
      'a',
    );
    // Windowsでは「:」の後が別の流れ（ADS）を指すので、中とみなさない
    expect(inside(root, 'メモfile:a')).toBe(WIN ? null : 'メモfile:a');
  });
  test.runIf(process.platform === 'win32')('PCにないドライブのファイルは、外とみなす', () => {
    const drives = Array.from('QRSTUVWXYZ', (c) => `${c}:\\`);
    const none = drives.find((d) => !fs.existsSync(d)) ?? '';
    expect(none).not.toBe('');
    expect(inside(root, `${none}a\\b.txt`)).toBeNull();
    expect(inside(root, none)).toBeNull();
  });
});

describe('操作の読み取り', () => {
  test('コマンドの文', () => {
    expect(commandOf(command('ls'))).toBe('ls');
    expect(commandOf(command(['git', 'status']))).toBe('git status');
    expect(commandOf({ rawInput: { cmd: 'dir' } })).toBe('dir');
    expect(commandOf({ kind: 'execute', title: '`npm test`' })).toBe('npm test');
    expect(commandOf({ kind: 'execute', title: 'echo `a` b' })).toBe('echo `a` b');
    expect(commandOf({ kind: 'read', title: 'x' })).toBeNull();
    expect(commandOf({})).toBeNull();
  });
  test('対象のファイルは、重なりを除いて全部拾う', () => {
    const tool = {
      rawInput: { path: 'a', file_path: 'b', filePath: 'c' },
      locations: [{ path: 'd' }, { path: 'a' }, {}],
      content: [
        { type: 'diff', path: 'e' },
        { type: 'text', path: 'f' },
      ],
    };
    expect(filesOf(tool)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(filesOf({ rawInput: { path: '', filePath: 3 }, locations: [{ path: '' }] })).toEqual([]);
    expect(filesOf({})).toEqual([]);
  });
  test.each([
    [command('ls'), true],
    [{ kind: 'execute' }, true],
    [{ rawInput: { command: 'rm -rf x' } }, true],
    [{ rawInput: { command: 'rm -rf x', path: 'a' } }, true],
    [file('edit', 'a', { command: 'create' }), false],
    [file('edit', 'a', { command: 'strReplace' }), false],
    [{ kind: 'edit', rawInput: { command: 'create' } }, true],
    // 編集の名前で始まるか終わるだけのコマンドは、編集とみなさない
    [file('edit', 'a', { command: 'create; rm x' }), true],
    [file('edit', 'a', { command: 'rm x; create' }), true],
    [file('edit', 'a', { command: 'str_replace' }), false],
    [file('edit', 'a'), false],
  ])('%j はコマンドか', (tool, expected) => {
    expect(isCommand(tool)).toBe(expected);
  });
});

const many = (kind: string, ...paths: string[]): Json => ({
  kind,
  locations: paths.map((p) => ({ path: p })),
});

const at = (cwd: unknown, more: Json = {}): Json => ({
  kind: 'execute',
  rawInput: { command: 'npm test', cwd, ...more },
});

describe('許可の判断', () => {
  prop.prop([relPath, fc.constantFrom('read', 'search', 'edit')])(
    '中の読み書きは通す',
    (rel, kind) => {
      expect(judge(file(kind, rel), { root }).auto).toBe('allow');
    },
  );
  prop.prop([relPath, fc.string()])('外の書き込みは、どう書いても通さない', (rel, kind) => {
    for (const p of [`../${rel}`, path.join(out, rel), `link/${rel}`]) {
      expect(judge(file(kind, p), { root }).auto).toBeNull();
      expect(judge(file('edit', p), { root }).auto).toBeNull();
    }
    // 1つでも外があれば、全体を聞く
    const both = { kind: 'edit', locations: [{ path: rel }, { path: `../${rel}` }] };
    expect(judge(both, { root }).auto).toBeNull();
  });
  prop.prop([fc.string(), fc.array(fc.string())])(
    'コマンドは、同じ文を覚えた時だけ通す',
    (c, remember) => {
      const v = judge(command(c), { root, remember });
      if (v.auto === 'allow') expect(remember).toContain(c);
    },
  );
  prop.prop([fc.string(), fc.string()])('プッシュは、覚えていても断る', (a, b) => {
    const before = a.replaceAll(/[\n|;&]/g, ' ');
    const c = `git ${before} push ${b}`;
    expect(judge(command(c), { root, remember: [c] }).auto).toBe('reject');
  });
  test.each([
    'git push',
    'cd x; git push',
    'git.exe push',
    'GIT PUSH',
    'git status -m push',
    'git commit -x push',
    'git commit -m a\ngit push',
    'GIT.EXE commit -m a; git push',
    'gh pr create',
    'gh release delete v1',
  ])('%s は断る', (c) => {
    expect(judge(command(c), { root })).toMatchObject({ auto: 'reject' });
  });
  test('断った理由と、通した理由を記録に残せる', () => {
    expect(judge(command('git push'), { root })).toMatchObject({
      note: expect.stringMatching(/^プッシュは、/),
    });
    expect(judge(command('gh  pr  create'), { root })).toMatchObject({
      note: expect.stringMatching(/^GitHubへの送信は、/),
    });
    expect(judge(command('GH PR MERGE 1'), { root }).auto).toBe('reject');
    expect(judge(command('npm test'), { root, remember: ['npm test'] })).toEqual({
      auto: 'allow',
      note: '「この作業では次から確認しない」を選んだコマンド',
    });
    const quiet = { auto: 'allow', note: '自動' };
    expect(judge(file('read', 'a'), { root })).toEqual(quiet);
    expect(judge(file('edit', 'a'), { root })).toEqual(quiet);
    expect(judge(file('edit', 'a'), { root, edits: 'read' })).toMatchObject({
      note: expect.stringContaining('調査だけ'),
    });
  });
  test('確認せずに拒否する時は、理由をツールに伝え、別の方法では続けさせない', () => {
    expect(judge(command('git push'), { root })).toEqual({
      auto: 'reject',
      note: 'プッシュは、今の設定では拒否します。プロジェクト設定の「任せ方と自動承認」にある「1つずつ決める」で変えられます',
      tell: 'プッシュは、利用者の設定で拒否しています。',
      stop: true,
    });
    expect(judge(file('edit', 'a'), { root, edits: 'read' })).toEqual({
      auto: 'reject',
      note: '調査だけの作業のため、変更は自動で拒否します',
      tell: '調査だけの作業なので、ファイルの変更は拒否しました。',
      stop: true,
    });
    const long = `git push ${'a'.repeat(20_000)}`;
    expect(judge(command(long), { root })).toMatchObject({
      auto: 'reject',
      tell: expect.stringContaining('プッシュかもしれないため、拒否しました'),
      stop: true,
    });
    // 範囲を広げている時は、今までどおり、別の方法で続けさせる
    const wide = { root, auto: true, range: RANGES.most.range };
    const v = judge(command('git push'), wide);
    expect(v).toMatchObject({ auto: 'reject', tell: expect.stringContaining('プッシュ') });
    expect(v).not.toHaveProperty('stop');
  });
  test('1つでも外や設定があれば、まとめて聞く', () => {
    expect(judge(many('read', 'a', '/etc/passwd'), { root }).auto).toBeNull();
    expect(judge(many('edit', 'a', '.kiro/x'), { root }).auto).toBeNull();
    // 名前の一部が同じだけなら、設定とみなさない
    expect(judge(many('edit', 'a.git/x', 'x.kiro', '.gitignore', '.kirox'), { root }).auto).toBe(
      'allow',
    );
  });
  test('コマンドの文が分からなければ、必ず聞く', () => {
    expect(judge({ kind: 'execute' }, { root, remember: [''] })).toEqual({
      auto: null,
      care: ['コマンドの全文を受け取れませんでした'],
    });
  });
  test.each([
    ['git reset --hard', 'Gitの履歴'],
    ['git checkout x', 'Gitの履歴'],
    ['Remove-Item x', '削除'],
    ['rm x', '削除'],
    ['npm install', '外部との通信'],
    ['curl x', '外部との通信'],
    ['Start-Process x', 'PCの設定'],
    ['cat .kiro/x', '設定フォルダ'],
    ['cat .KIRO/x', '設定フォルダ'],
    ['sudo rm x', '「sudo」'],
    ['sudo rm x', '削除'],
    ['sh -c "git reset"', 'Gitの履歴'],
    ['git -C dir reset', 'Gitの履歴'],
    ['npm  publish', '外部との通信'],
  ])('%s は注意つきで聞き、覚えない', (c, care) => {
    const v = judge(command(c), { root, remember: [] });
    expect(v).toMatchObject({ auto: null });
    expect(v.auto === null && v.care.join('')).toContain(care);
  });
  test.each([
    'git add src/push.js',
    'git add src/push/a.js',
    'git log -- src/push',
    'git checkout -b feature/push',
    'git stash push -m wip',
    'node push.mjs',
    'npm run push-types',
  ])('%s は、名前に「push」があるだけなので断らない', (c) => {
    expect(judge(command(c), { root }).auto).toBeNull();
  });
  test.each([
    "git 'push' origin",
    'git -C dir push',
    'git stash push; git push',
    'git stash push $(git push)',
    'git send-pack x',
    'sh -c "git push"',
  ])('%s は、書き方を変えたプッシュなので断る', (c) => {
    expect(judge(command(c), { root }).auto).toBe('reject');
  });
  test.each(['npm run format', 'dotnet format', 'eslint --format json src'])(
    '%s は、削除とは言わない',
    (c) => {
      const v = judge(command(c), { root });
      expect(v.auto === null && v.care.join('')).not.toContain('削除');
    },
  );
  test('ドライブの初期化は、削除と伝える', () => {
    const v = judge(command('format D: /q'), { root });
    expect(v.auto === null && v.care.join('')).toContain('削除');
  });
  test('覚えたコマンドも、別のフォルダや環境変数では、もう一度聞く', () => {
    const scope = { root, remember: ['npm test'] };
    expect(judge(at(root), scope).auto).toBe('allow');
    expect(judge(at('.'), scope).auto).toBe('allow');
    expect(judge(at('src'), scope)).toMatchObject({ auto: null });
    expect(judge(at(out), scope)).toEqual({
      auto: null,
      care: ['ワークスペースの外で始まるコマンドです'],
    });
    expect(judge(at(7), scope)).toMatchObject({ auto: null });
    expect(judge(at(root, { env: { A: '1' } }), scope)).toMatchObject({
      auto: null,
      care: ['環境変数を変えるコマンドです'],
    });
  });
  test('カードに出すのは、実際に始まる場所', () => {
    expect(settingOf(at('src'), root, root).at).toBe(path.join(root, 'src'));
    expect(settingOf(at(out), root, root).at).toBe(out);
    expect(settingOf(at(undefined), root, root)).toEqual({ at: root, odd: null, kind: 'unknown' });
  });
  test('ふつうのコマンドは注意なしで聞き、覚えられる', () => {
    expect(judge(command('npm test'), { root })).toEqual({
      auto: null,
      care: [],
    });
    expect(judge(command(''), { root, remember: [''] })).toEqual({
      auto: null,
      care: ['コマンドの全文を受け取れませんでした'],
    });
    expect(judge(command('npm test; del x'), { root, remember: ['npm test'] }).auto).toBeNull();
  });
  test.each([
    [file('edit', '.kiro/hooks/a.json'), 'ツールの設定'],
    [file('edit', 'sub/.kiro/a'), 'ツールの設定'],
    [file('edit', '.git/config'), 'ツールの設定'],
    [file('edit', '.GIT/config'), 'ツールの設定'],
    [file('delete', 'src/a'), '削除しよう'],
    [file('edit', '/etc/x'), '外にあるファイル'],
    [file('read', '/etc/passwd'), '外にあるファイル'],
  ])('%j は理由つきで聞く', (tool, care) => {
    const v = judge(tool, { root });
    expect(v).toMatchObject({
      auto: null,
      care: [expect.stringContaining(care)],
    });
  });
  test('内容の分からない操作は聞く', () => {
    for (const tool of [
      {},
      { kind: 'other', title: 'なにか' },
      { kind: 'edit' },
      file('fetch', 'a'),
    ]) {
      expect(judge(tool, { root })).toEqual({ auto: null, care: [] });
    }
  });
  test('.kiroは、読むだけなら聞かない', () => {
    expect(judge(file('read', '.kiro/steering/a.md'), { root }).auto).toBe('allow');
  });
  test('読むだけでよいフォルダは、読む時だけ通す', () => {
    const scope = { root, reads: [out] };
    expect(judge(file('read', path.join(out, 'a')), scope).auto).toBe('allow');
    expect(judge(file('edit', path.join(out, 'a')), scope).auto).toBeNull();
    expect(judge(file('read', path.join(TMP, 'a')), scope).auto).toBeNull();
  });
  test('ワークスペースと重なる所の編集は、確認する。読むだけなら確認しない', () => {
    fs.mkdirSync(path.join(root, 'web'), { recursive: true });
    const scope = { root, fences: [path.join(root, 'web')] };
    expect(judge(file('edit', path.join(root, 'web', 'a.js')), scope)).toMatchObject({
      auto: null,
      care: [expect.stringContaining('ワークスペースの中のファイル')],
    });
    expect(judge(file('edit', path.join(root, 'web', '..', 'web', 'a')), scope).auto).toBeNull();
    expect(judge(file('read', path.join(root, 'web', 'a.js')), scope).auto).toBe('allow');
    expect(judge(file('edit', path.join(root, 'website')), scope).auto).toBe('allow');
    expect(judge(file('edit', path.join(root, 'a.md')), scope).auto).toBe('allow');
  });
  test('作業が変えている間のフォルダは、編集だけを確認する', () => {
    const scope = { root, busy: true };
    expect(judge(file('edit', 'a.md'), scope)).toMatchObject({
      auto: null,
      care: [expect.stringContaining('作業が変更しているフォルダ')],
    });
    expect(judge(file('read', 'a.md'), scope).auto).toBe('allow');
    const auto = { ...scope, auto: true };
    expect(judge(file('edit', 'a.md'), auto).auto).toBeNull();
  });
});

describe('終わりに点や空白を付けた、設定のフォルダの名前', () => {
  // Windowsは、名前の終わりの点と空白を無視する。「.claude.」は「.claude」と同じフォルダ
  const names = ['.claude./settings.json', '.git /config', '.kiro. ./a.json', 'src/.git./config'];
  test('編集は、どの範囲でも、聞かずには通さない', () => {
    for (const name of names) {
      expect(judge(file('edit', name), { root }).auto, name).toBeNull();
      expect(judge(file('edit', name), { root, auto: true }).auto, name).toBeNull();
      for (const n of ['work', 'most'] as const)
        expect(
          judge(file('edit', name), { root, auto: true, range: RANGES[n].range }).auto,
        ).not.toBe('allow');
    }
    expect(judge(file('edit', 'src/a.git./x'), { root }).auto).toBe('allow');
  });
});

describe('調べるだけの作業と、メインセッション', () => {
  prop.prop([relPath, fc.constantFrom('edit', 'delete')])('変更は、聞かずに断る', (rel, kind) => {
    expect(judge(file(kind, rel), { root, edits: 'read' }).auto).toBe('reject');
    expect(judge({ kind }, { root, edits: 'read' }).auto).toBe('reject');
  });
  test('何かを変えうるコマンドは注意を付けて聞く。読むだけなら注意しない', () => {
    const scope = { root, edits: 'read' as const };
    expect(judge(command('dir'), scope)).toEqual({ auto: null, care: [] });
    const only = [expect.stringContaining('調査だけ')];
    expect(judge(command('npm test'), scope)).toEqual({
      auto: null,
      care: only,
    });
    expect(judge(command('foo'), scope)).toMatchObject({
      care: [expect.stringContaining('「foo」'), ...only],
    });
  });
  test('読む操作は通す', () => {
    expect(judge(file('read', 'src/a'), { root, edits: 'read' }).auto).toBe('allow');
  });
  test('メインセッションの編集は、中のファイルでも聞く', () => {
    expect(judge(file('edit', 'a'), { root, edits: 'ask' })).toEqual({
      auto: null,
      care: [],
    });
    expect(judge(file('read', 'a'), { root, edits: 'ask' }).auto).toBe('allow');
  });
  test('バックアップを作れなかった編集は、自動承認がオフでも、元に戻せないと伝えて聞く', () => {
    for (const auto of [false, true]) {
      const v = judge(file('edit', 'a'), { root, edits: 'ask', noBackup: true, auto });
      expect(v.auto === null && v.care.join('')).toContain('後で元に戻せません');
    }
  });
  test('ファイルの移動は、元の場所からなくなると伝えて聞く', () => {
    const moved = judge(file('move', 'a'), { root });
    expect(moved.auto === null && moved.care.join('')).toContain('移動しようとしています');
    const deleted = judge(file('delete', 'a'), { root });
    expect(deleted.auto === null && deleted.care.join('')).toContain('削除しようとしています');
  });
});
