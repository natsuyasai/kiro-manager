// 許可のルールの当てはめ方。緩める側に間違えないことを、いろいろな書き方で確かめる。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as prop, fc } from '@fast-check/vitest';
import { afterAll, describe, expect, test } from 'vitest';
import { letsPush } from '../../src/server/approvals/book.ts';
import { readKiroRules } from '../../src/server/approvals/kiro-file.ts';
import { matchPath, matchText, spread } from '../../src/server/approvals/patterns.ts';
import { judge } from '../../src/server/approvals/policy.ts';
import type { Scope, Verdict } from '../../src/server/approvals/policy.ts';
import type { Placed } from '../../src/server/approvals/rules.ts';
import type { Json } from '../../src/server/common/json.ts';
import { WIN } from '../../src/server/common/proc.ts';
import { RANGES } from '../../src/shared/range.ts';
import { patternsOf, ruleName, ruleProblem } from '../../src/shared/rules.ts';
import type { RuleBody, RuleEffect, RuleTarget } from '../../src/shared/types.ts';
import { tempDir } from '../support/places.ts';
import { fileName, relPath } from './arbitraries.ts';

const TMP = tempDir('kmr 日本-');
const root = path.join(TMP, 'root');
const out = path.join(TMP, 'out');
fs.mkdirSync(path.join(root, 'src'), { recursive: true });
fs.mkdirSync(out);
fs.symlinkSync(out, path.join(root, 'link'), 'junction');
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

const rule = (
  effect: RuleEffect,
  capability: RuleTarget,
  match: string[],
  exclude: string[] = [],
): Placed => ({ id: 'r1', effect, capability, match, exclude, of: 'app' });
const run = (command: string, rules: Placed[], scope: Partial<Scope> = {}): Verdict =>
  judge({ kind: 'execute', rawInput: { command } }, { root, rules, ...scope });
const search = (more: Json, r: Placed): Verdict =>
  judge({ rawInput: { query: '天気' }, ...more }, { root, rules: [r] });
const on = (kind: string, file: string, rules: Placed[], scope: Partial<Scope> = {}): Verdict =>
  judge({ kind, rawInput: { path: file } }, { root, rules, ...scope });
const allow = (...match: string[]): Placed => rule('allow', 'shell', match);
const deny = (...match: string[]): Placed => rule('deny', 'shell', match);
const care = (v: Verdict): string => (v.auto === null ? v.care.join('\n') : v.note);

const placed = (more: Json): Verdict =>
  judge(
    { kind: 'execute', rawInput: { command: 'npm test', ...more } },
    { root, rules: [allow('*')] },
  );
const writes = (effect: RuleEffect, ...match: string[]): Placed => rule(effect, 'fs_write', match);
const slash = (p: string): string => p.replaceAll('\\', '/');
const web = (url: string, r: Placed): Verdict =>
  judge({ kind: 'fetch', rawInput: { url } }, { root, rules: [r] });
const odd = (r: Placed): Verdict => judge({ title: '何か' }, { root, rules: [r] });
const bodyOf = (match: string[]): RuleBody => ({
  capability: 'shell',
  effect: 'allow',
  match,
  exclude: [],
});

describe('パターン', () => {
  test.each([
    ['git *', 'git status', true],
    ['git *', 'git', true],
    ['git *', 'gitk a', false],
    ['npm publish*', 'npm publish', true],
    ['npm  test', 'npm test', true],
    ['*test*', 'npm run test:unit', true],
    ['a?c', 'abc', false],
    ['a[bc]', 'a[bc]', true],
    ['**', 'なんでも', true],
    ['', 'a', false],
  ])('コマンド: %s は %s に合うか', (pattern, text, expected) => {
    expect(matchText(pattern, text, false)).toBe(expected);
  });
  test.each([
    ['src/*', 'src/a.js', true],
    ['src/*', 'src/a/b.js', false],
    ['src/**', 'src/a/b.js', true],
    ['**/*.pem', 'a.pem', true],
    ['**/*.pem', 'a/b/c.pem', true],
    ['**/.env', 'x.env', false],
    ['a/**/b', 'a/b', true],
    ['a/**/b', 'a/x/y/b', true],
    ['docs', 'docs/a/b', true],
    ['docs/', 'docs/a', true],
    ['docs', 'docs2/a', false],
    ['*.{js,ts}', 'a.ts', true],
    ['*.{js,ts}', 'a.tsx', false],
    ['{a,{b,c}}/x', 'c/x', true],
    ['[a-c].js', 'b.js', true],
    ['[!a-c].js', 'b.js', false],
    ['[a', '[a', true],
    ['[a', 'a', false],
    ['[abc].js', 'c.js', true],
    ['[abc].js', 'abc.js', false],
    ['[^a]x', 'bx', true],
    ['[^a]x', 'ax', false],
    ['[a-c]x', 'ax', true],
    ['[a-c]x', 'cx', true],
    ['[a-c]x', 'dx', false],
    ['x[a/b]', 'xa', false],
    ['a{b}c', 'a{b}c', true],
    ['a{b,c', 'a{b,c', true],
    ['x{b}{c,d}', 'x{b}d', true],
    ['a/***/b', 'a/b', true],
    ['a**', 'a/b/c', true],
    ['*/b', 'a/c/b', false],
    ['/', '/a', true],
    ['a?c', 'a/c', false],
    ['a?c', 'abc', true],
  ])('パス: %s は %s に合うか', (pattern, text, expected) => {
    expect(matchPath(pattern, text, false)).toBe(expected);
  });
  prop.prop([relPath])('「**」はどのパスにも、自分自身は自分に合う', (p) => {
    expect(matchPath('**', p, false)).toBe(true);
    expect(matchPath(p, p, false)).toBe(true);
    expect(matchPath(p, `${p}/中`, false)).toBe(true);
    expect(matchPath(p, `${p}x`, false)).toBe(false);
  });
  prop.prop([fc.array(fileName, { minLength: 1, maxLength: 5 }), fc.nat(4)])(
    '「*」に置き換えた所は、何が入っても合う',
    (words, i) => {
      const p = words.map((w, n) => (n === i ? '*' : w)).join(' ');
      expect(matchText(p, words.join(' '), false)).toBe(true);
    },
  );
  test('長いパターンでも、時間がかからない', () => {
    const start = Date.now();
    expect(matchText('*a'.repeat(250), 'a'.repeat(249).concat('b'.repeat(3000)), false)).toBe(
      false,
    );
    expect(spread('{a,b}'.repeat(60)).length).toBeLessThanOrEqual(200);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe('コマンドのルール', () => {
  test.each([
    'rm a',
    'rm -rf a',
    'RM a',
    'cd src && rm a',
    'echo a; rm a',
    'echo a | rm a',
    'rm.exe a',
    '/bin/rm a',
    'sudo rm a',
    'sudo -u me rm a',
    'env A=1 rm a',
    'A=1 rm a',
    'bash -c "rm a"',
    "sh -lc 'rm a'",
    'cmd /c rm a',
    'pwsh -NoProfile -Command "rm a"',
    'echo $(rm a)',
    'if ($x) { rm a }',
    'echo `rm a`',
    'true & rm a',
    '& "rm" a',
    'RM.EXE a',
    'r^m a',
    'r"m" a',
    'CMD /C rm a',
    'BASH -c "rm a"',
    '  rm    a  ',
    'nohup sudo env A=1 rm a',
    'cmd /c bash -c "rm a"',
  ])('拒否「rm *」は、%s に効く', (command) => {
    const v = run(command, [allow('*'), deny('rm *')], { auto: true });
    // 範囲を広げていない時は、別の方法で続けさせずに、理由を伝える
    expect(v).toEqual({
      auto: 'reject',
      note: 'ルール: 拒否「rm *」（アプリ全体）',
      tell: '利用者が決めた許可のルールで、この操作を拒否しました（ルール: 拒否「rm *」（アプリ全体））。',
      stop: true,
    });
  });
  test.each(['echo rm', 'npm run rm-old', 'git commit -m "rm a"', 'cat form a'])(
    '拒否「rm *」は、%s には効かない',
    (command) => {
      expect(run(command, [deny('rm *')]).auto).toBeNull();
    },
  );
  test('読み切れないコマンドを通すのは、全文を書いた、コマンドの許可だけ', () => {
    const odd = 'echo $(date)';
    expect(run(odd, [allow(odd)]).auto).toBe('allow');
    expect(run(` ${odd} `, [allow(odd)]).auto).toBe('allow');
    expect(run(odd, [rule('ask', 'shell', [odd])]).auto).toBeNull();
    expect(run(odd, [rule('allow', 'fs_write', [odd])]).auto).toBeNull();
    expect(run(`${odd} a`, [allow(odd)]).auto).toBeNull();
    expect(run(odd, [allow(odd), deny('date*')]).auto).toBe('reject');
  });
  test('Gitのオプションを前に付けても、確認と拒否のルールは外れない', () => {
    for (const c of ['git -C src reset --hard', 'git --no-pager -c a=b reset', 'GIT -C a reset'])
      expect(run(c, [allow('git *'), deny('git reset *')]).auto).toBe('reject');
  });

  test.each([
    'npm test',
    'npm.cmd test',
    'npm run a && npm test',
    'cd src && npm test',
    'npm test > out.txt',
    'npm test 2>&1',
  ])('許可「npm *」で、%s は確認しない', (command) => {
    expect(run(command, [allow('npm *')])).toEqual({
      auto: 'allow',
      note: 'ルール: 許可「npm *」（アプリ全体）',
    });
  });
  test.each([
    ['npm test && node a.js', '合わないコマンド'],
    ['node a.js | npm test', '合わないコマンド'],
    ['cd .. && npm test', '外'],
    ['npm test > ../a', '外'],
    ['npm test > .git/config', '設定フォルダ'],
    ['npm test $(node a.js)', '判断できません'],
    ['npm test & node a.js', '判断できません'],
    ['npm run "a$b"', '判断できません'],
    ['"npm" test', ''],
    ['A=1 npm test', ''],
    ['tools/npm test', ''],
    ['cd src', ''],
  ])('許可「npm *」があっても、%s は確認する', (command, why) => {
    const v = run(command, [allow('npm *')]);
    expect(v.auto).toBeNull();
    expect(care(v)).toContain(why);
  });
  test.each([
    'rm -rf .',
    'rm -rf *',
    'rm -r ..',
    'rm -rf /',
    'rm -r ../out',
    'rm -r link/a',
    'Remove-Item . -Recurse',
    'rm -r .git',
    'find . -name a -delete',
    'find src -exec rm x',
    'ls | xargs rm',
    'Get-ChildItem -Recurse | Remove-Item -Force',
    'cp a .kiro/hooks/a.json',
    'git config --file .git/config a.b c',
    'git pub origin',
    'git -c alias.p=push p',
    'git --exec-path=. status',
  ])('すべてを許可しても、%s は確認する', (command) => {
    expect(run(command, [allow('*')]).auto).toBeNull();
  });
  test.each(['git push', 'git -C a push', 'echo a && git push origin main', 'gh pr create'])(
    'すべてを許可し、自動承認もオンでも、%s は拒否する',
    (command) => {
      expect(run(command, [allow('*')], { auto: true }).auto).toBe('reject');
    },
  );
  test('ワークスペースの中の削除は、許可のルールで通る', () => {
    expect(run('rm -r src/a', [allow('rm *')]).auto).toBe('allow');
    expect(run('find src -name a', [allow('find *')]).auto).toBe('allow');
  });
  test('このアプリの記録は、許可のルールがあっても確認する', () => {
    const own = path.join(TMP, 'data');
    const file = `${own.replaceAll('\\', '/')}/kiro.db`.replaceAll(' ', '');
    const spaced = { own: own.replaceAll(' ', '') };
    expect(care(run(`cat ${file}`, [allow('*')], spaced))).toContain('記録');
    expect(
      on('edit', path.join(own, 'kiro.db'), [rule('allow', 'fs_write', [])], { own }).auto,
    ).toBe(null);
  });
  test('除くパターンは、広く読む', () => {
    const rules = [rule('allow', 'shell', ['npm *'], ['npm publish*'])];
    expect(run('npm test', rules).auto).toBe('allow');
    for (const c of ['npm publish', 'NPM publish --tag a'])
      expect(run(c, rules).auto, c).toBeNull();
    const but = [rule('deny', 'shell', ['git *'], ['git status*'])];
    expect(run('git status', but).auto).toBeNull();
    expect(run('git log', but).auto).toBe('reject');
  });
  test('読み取れない書き方でも、全文を書いたルールなら通す。設定フォルダを使う時は通さない', () => {
    const one = 'echo $(whoami)';
    expect(run(one, [allow(one)]).auto).toBe('allow');
    expect(run(`${one} `, [allow(one)]).auto).toBe('allow');
    expect(run(`${one}; ls`, [allow(one)]).auto).toBeNull();
    const two = 'cat $(ls .kiro)';
    expect(run(two, [allow(two)]).auto).toBeNull();
  });
  test('調査だけの作業では、変えるかもしれないコマンドを、許可のルールで通さない', () => {
    const read = { edits: 'read' } as const;
    expect(run('npm test', [allow('*')], read).auto).toBeNull();
    expect(run('git log', [allow('git *')], read).auto).toBe('allow');
  });
  test('別のフォルダや環境変数では、許可のルールを使わない', () => {
    expect(placed({}).auto).toBe('allow');
    expect(placed({ cwd: 'src' }).auto).toBe('allow');
    expect(placed({ cwd: out }).auto).toBeNull();
    expect(placed({ env: { A: '1' } }).auto).toBeNull();
  });
  test('確認のルールは、「次から確認しない」より強い', () => {
    const v = run('npm test', [rule('ask', 'shell', ['npm *'])], { remember: ['npm test'] });
    expect(v).toMatchObject({ auto: null });
  });
  test('自動承認とルールは、つないだコマンドで合わせて使える', () => {
    const v = run('git status && special a', [allow('special *')], { auto: true });
    expect(v.auto).toBe('allow');
  });
  prop.prop([fc.string({ maxLength: 40 }), fc.constantFrom('git push', 'git push origin a')])(
    '前に何を書いても、すべてを許可するルールで、プッシュは通らない',
    (before, push) => {
      expect(run(`${before}\n${push}`, [allow('*')]).auto).not.toBe('allow');
    },
  );
});

describe('ファイルとWebのルール', () => {
  test.each([
    ['*.env', 'a/b.env'],
    ['*.ENV', 'b.env'],
    ['src', 'src/a/b'],
    ['src/**', 'src/a'],
    ['~/**', path.join(os.homedir(), 'a')],
    ['../out/**', 'link/a'],
    ['**/out/a', 'link/a'],
  ])('書き込みの拒否「%s」は、%s に効く', (pattern, file) => {
    expect(on('edit', file, [writes('deny', pattern)]).auto).toBe('reject');
  });
  test('確認のルールは、フォルダの中の編集にも効く', () => {
    expect(care(on('edit', 'package.json', [writes('ask', 'package.json')]))).toContain('ルール');
    expect(on('edit', 'a.js', [writes('ask', 'package.json')]).auto).toBe('allow');
  });
  test('許可のルールは、書いた所の外には効かない', () => {
    const file = path.join(out, 'a');
    expect(on('edit', file, [writes('allow', '**')]).auto).toBeNull();
    expect(
      on('edit', file, [writes('allow', `${slash(fs.realpathSync.native(out))}/**`)]).auto,
    ).toBe('allow');
    // リンクの先が、許可した所の外
    expect(on('edit', 'link/a', [writes('allow', 'link/**')]).auto).toBeNull();
    expect(on('read', file, [rule('allow', 'fs_read', [])]).auto).toBe('allow');
    expect(on('read', file, [writes('allow')]).auto).toBeNull();
  });
  test.each(['.kiro/hooks/a.json', '.git/config', path.join(out, '.kiro', 'settings', 'a')])(
    'すべて許可しても、%s の変更は確認する',
    (file) => {
      expect(on('edit', file, [rule('allow', 'all', [])]).auto).toBeNull();
    },
  );
  test('削除、調査だけの作業、任せているワークスペースは、許可のルールで緩まない', () => {
    const all = [rule('allow', 'all', [])];
    expect(on('delete', 'a', all).auto).toBeNull();
    expect(on('edit', 'a', all, { edits: 'read' }).auto).toBe('reject');
    expect(on('edit', 'src/a', all, { fences: [path.join(root, 'src')] }).auto).toBeNull();
    expect(on('edit', 'a', all, { busy: true }).auto).toBeNull();
  });
  test('Webは、URLの全体で許可し、サイトの名前だけでも拒否する', () => {
    const url = 'https://example.com/a';
    expect(web(url, rule('allow', 'web_fetch', ['https://example.com/*'])).auto).toBe('allow');
    expect(web(url, rule('allow', 'web_fetch', ['example.com'])).auto).toBeNull();
    expect(web(url, rule('deny', 'web_fetch', ['example.com'])).auto).toBe('reject');
    expect(web('', rule('allow', 'web_fetch', [])).auto).toBeNull();
  });
  test.each([
    'https://example.com:443/a',
    'https://user@example.com/a',
    'https://user:pw@example.com:8443/a',
    'https://example.com./a',
    String.raw`https://example.com\a`,
    ' https://example.com/a',
    'https://EXAMPLE.com:8080',
  ])('サイトの名前の拒否と確認は、ポートや利用者名を付けたURL「%s」にも当たる', (url) => {
    const open = rule('allow', 'web_fetch', []);
    const no = rule('deny', 'web_fetch', ['example.com']);
    expect(judge({ kind: 'fetch', rawInput: { url } }, { root, rules: [no, open] }).auto).toBe(
      'reject',
    );
    const check = rule('ask', 'web_fetch', ['example.com']);
    expect(
      judge({ kind: 'fetch', rawInput: { url } }, { root, rules: [check, open] }).auto,
    ).toBeNull();
    // 名前の一部が同じだけの、別のサイトには当たらない
    const other = url.replace(/example\.com/i, 'example.com.test');
    expect(
      judge({ kind: 'fetch', rawInput: { url: other } }, { root, rules: [no, open] }).auto,
    ).toBe('allow');
  });
  test('Web検索は、Kiroが付けた道具の名前で見分ける', () => {
    const named = { _meta: { kiro: { toolName: 'web_search' } } };
    expect(search(named, rule('allow', 'web_search', [])).auto).toBe('allow');
    expect(search(named, rule('allow', 'web_fetch', [])).auto).toBeNull();
    expect(search(named, rule('deny', 'web_search', ['*天気*'])).auto).toBe('reject');
    // 題名だけなら、ほかの操作にも書ける
    expect(search({ title: 'web_search' }, rule('allow', 'web_search', [])).auto).toBeNull();
  });
  test('操作の種類のまとめ方', () => {
    const files = rule('deny', 'filesystem', ['a']);
    expect(on('read', 'a', [files]).auto).toBe('reject');
    expect(on('edit', 'a', [files]).auto).toBe('reject');
    expect(run('a', [files]).auto).toBeNull();
    expect(on('read', 'a', [rule('deny', 'fs_write', ['a'])]).auto).toBe('allow');
    for (const all of ['all', 'builtin'] as const) {
      expect(run('a', [rule('deny', all, [])]).auto).toBe('reject');
      expect(on('edit', 'a', [rule('deny', all, [])]).auto).toBe('reject');
    }
    expect(care(on('read', 'a', [{ ...files, of: 'project' }]))).toBe(
      'ルール: 拒否「a」（このプロジェクト）',
    );
  });
  test('何をするか分からない操作は、拒否と確認だけが効く', () => {
    expect(odd(rule('allow', 'all', [])).auto).toBeNull();
    expect(odd(rule('deny', 'all', [])).auto).toBe('reject');
    expect(odd(rule('deny', 'all', ['a'])).auto).toBeNull();
  });
});

const yaml = (...lines: string[]): string => `rules:\n${lines.map((l) => `  - ${l}\n`).join('')}`;

describe('読み取りのルールと、フォルダの中を探す操作', () => {
  const find = (dir: string, rules: Placed[], scope: Partial<Scope> = {}): Verdict =>
    judge({ kind: 'search', rawInput: { path: dir, pattern: 'k' } }, { root, rules, ...scope });
  const src = path.join(root, 'src');
  const modes: Partial<Scope>[] = [
    {},
    { auto: true },
    { auto: true, range: RANGES.work.range },
    { auto: true, range: RANGES.most.range },
  ];
  test('拒否か確認のルールが当たるファイルを探すかもしれない時は、どの範囲でも確認する', () => {
    const all: Placed[] = [
      rule('deny', 'fs_read', ['src/secret/**']),
      rule('ask', 'fs_read', ['**/*.env']),
      rule('deny', 'filesystem', ['src/secret/**']),
      rule('deny', 'fs_read', [`${slash(root)}/src/secret/**`]),
    ];
    for (const r of all)
      for (const scope of modes) {
        expect(find(src, [r], scope).auto, r.match[0]).toBeNull();
        expect(find(path.join(src, 'secret'), [r], scope).auto, r.match[0]).toBeNull();
        expect(find(root, [r], scope).auto, r.match[0]).not.toBe('allow');
      }
    expect(care(find(src, [all[0] ?? deny()]))).toContain('探すかもしれません');
    // フォルダそのものに合う拒否のルールは、今までどおり拒否する
    const whole = rule('deny', 'fs_read', [`${slash(root)}/**`]);
    for (const scope of modes) expect(find(src, [whole], scope).auto).toBe('reject');
  });
  test('読み取りのルールがないか、探す所に届かないルールなら、今までどおり聞かない', () => {
    const far: Placed[][] = [
      [],
      [rule('allow', 'fs_read', ['docs/**'])],
      [rule('deny', 'fs_write', ['src/secret/**'])],
      [rule('deny', 'shell', ['rm *'])],
      [rule('deny', 'fs_read', [`${slash(root)}/docs/**`])],
      [rule('deny', 'fs_read', [`${slash(out)}/**`])],
    ];
    for (const rules of far)
      for (const scope of modes) expect(find(src, rules, scope).auto).toBe('allow');
  });
  test('許可のルールより、拒否のルールが当たるかもしれないことが強い', () => {
    const rules = [
      rule('allow', 'fs_read', ['src/**']),
      rule('deny', 'fs_read', ['src/secret/**']),
    ];
    for (const scope of modes) expect(find(src, rules, scope).auto).toBeNull();
  });
  prop.prop([relPath, fc.constantFrom<RuleEffect>('deny', 'ask'), fc.constantFrom(...modes)])(
    '拒否か確認のルールが合うファイルの、上のフォルダを探す操作は、許可にならない',
    (rel, effect, scope) => {
      const r = rule(effect, 'fs_read', [rel]);
      const dirs = rel.split('/').slice(0, -1);
      for (let i = 0; i <= dirs.length; i++)
        expect(find(path.join(root, ...dirs.slice(0, i)), [r], scope).auto).not.toBe('allow');
    },
  );
});

describe('permissions.yamlを読む', () => {
  test('公式の例を読める', () => {
    const read = readKiroRules(`rules:
  # Allow npm commands except npm publish
  - capability: shell
    effect: allow
    match:
      - "npm *"
    exclude:
      - "npm publish*"
  - capability: fs_read
    effect: deny
    match: ["**/.env", "secrets/**"]
  - capability: all
    effect: allow
`);
    expect(read).toMatchObject({ ok: true, unusable: [] });
    expect(read.ok ? read.rules.map(ruleName) : []).toEqual([
      '許可 コマンド npm *（除く: npm publish*）',
      '拒否 読み取り **/.env、secrets/**',
      '許可 すべての操作 すべて',
    ]);
  });
  test('使えない項目は、理由を付けて分ける', () => {
    const read = readKiroRules(
      `workspaceTrusted: true\npolicies: [read-only-shell]\n${yaml(
        '{ capability: mcp, match: ["a/*"], effect: deny }',
        '{ capability: shell, effect: evaluate }',
        '{ capability: 新しい操作, effect: allow }',
        '{ capability: shell, match: [ls], effect: allow }',
        '{ capability: shell, match: [ls], effect: allow }',
      )}`,
    );
    expect(read.ok ? read.rules : []).toHaveLength(1);
    expect(read.ok ? read.unusable.map((u) => u.text) : []).toEqual([
      'policies: read-only-shell',
      'mcp deny a/*',
      'shell evaluate',
      '新しい操作 allow',
    ]);
  });
  test.each([
    ['', 'rulesがありません'],
    ['- a', 'rulesがありません'],
    ['rules: a', '一覧'],
    ['rules: []\nrule: []', '知らない項目「rule」'],
    [yaml('a'), '1番目のルール'],
    [yaml('{ effect: allow }'), 'capability'],
    [yaml('{ capability: shell }'), 'effect'],
    [yaml('{ capability: shell, effect: Allow }'), '知らない効果'],
    [yaml('{ capability: shell, effect: deny, match: "rm *" }'), 'match'],
    [yaml('{ capability: shell, effect: deny, match: [] }'), 'match'],
    [yaml('{ capability: shell, effect: allow, exclude: [1] }'), 'exclude'],
    [yaml('{ capability: shell, effect: allow, match: [""] }'), '空のパターン'],
    ['rules: []\npolicies: a', 'policiesは'],
    [`rules:\n${'  - { capability: shell, effect: deny }\n'.repeat(1001)}`, '1000件'],
    ['rules: []\nrules: []', 'YAMLとして'],
    ['rules: [', 'YAMLとして'],
    ['a: &a [1]\nrules: *b', 'YAMLとして'],
  ])('読めない所があれば、全体を読まない: %j', (text, why) => {
    const read = readKiroRules(text);
    expect(read.ok ? '読めた' : read.why).toContain(why);
  });
  prop.prop([fc.string()])('どんな文でも、落ちない', (text) => {
    expect(typeof readKiroRules(text).ok).toBe('boolean');
  });
  test('Kiroが自分でプッシュを通すか', () => {
    const ok = '{ capability: shell, match: ["git *"], effect: allow }';
    expect(letsPush(yaml(ok))).toBe(true);
    expect(letsPush(yaml('{ capability: all, effect: allow }'))).toBe(true);
    expect(letsPush('policies: [allow-all]')).toBe(true);
    expect(letsPush(yaml(ok, '{ capability: shell, match: ["git push*"], effect: ask }'))).toBe(
      false,
    );
    expect(letsPush(yaml('{ capability: shell, match: ["npm *"], effect: allow }'))).toBe(false);
    expect(letsPush('rules: [')).toBe(false);
  });
});

describe('ルールの書き方', () => {
  test('1行に1つ。空の行と重なりは数えない', () => {
    expect(patternsOf(' a \n\nb\na\r\n')).toEqual(['a', 'b']);
  });
  test('保存できない理由', () => {
    expect(ruleProblem(bodyOf([]))).toBeNull();
    expect(ruleProblem(bodyOf(['a']))).toBeNull();
    expect(ruleProblem(bodyOf(['a\nb']))).toContain('1行');
    expect(ruleProblem(bodyOf(['a'.repeat(501)]))).toContain('500');
    expect(ruleProblem(bodyOf(Array.from({ length: 201 }, () => 'a')))).toContain('200');
  });
  test.runIf(WIN)('Windowsでは、許可も大文字と小文字を区別しない', () => {
    expect(run('NPM test', [allow('npm *')]).auto).toBe('allow');
  });
});
