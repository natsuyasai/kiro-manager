// 許可の判断の抜け道。見直しで見つかった書き方を、用意した3つの範囲と、自動承認がオフの時で確かめる
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { judge } from '../../src/server/approvals/policy.ts';
import type { Scope } from '../../src/server/approvals/policy.ts';
import { RANGES } from '../../src/shared/range.ts';
import { tempDir } from '../support/places.ts';

const TMP = tempDir('kms 日本-');
const root = path.join(TMP, 'w');
const own = path.join(TMP, 'own');
const write = (name: string, text: string): void => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
fs.mkdirSync(own);
fs.mkdirSync(path.join(TMP, 'other'));
write('src/a.txt', 'a');
write('sub/package.json', JSON.stringify({ scripts: { deploy: 'node d.mjs' } }));
write('run.txt', 'Remove-Item -Recurse -Force X');
write(
  'package.json',
  JSON.stringify({
    scripts: { test: 'vitest run', lint: 'oxlint', build: 'tsc -p .', start: 'node server.mjs' },
  }),
);
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

type Way = 'off' | 'known' | 'work' | 'most';
const WAYS: readonly Way[] = ['off', 'known', 'work', 'most'];
type Answer = 'allow' | 'ask' | 'reject';

const rule = (effect: 'allow' | 'ask' | 'deny', pattern: string) => ({
  id: '',
  of: 'project' as const,
  capability: 'shell' as const,
  effect,
  match: [pattern],
  exclude: [],
});
const scopeOf = (way: Way, more: Partial<Scope> = {}): Scope => ({
  root,
  cwd: root,
  own,
  copy: true,
  ...(way === 'off' ? { auto: false } : { auto: true, range: RANGES[way].range }),
  ...more,
});
const answer = (command: string, way: Way, more: Partial<Scope> = {}): Answer => {
  const v = judge({ kind: 'execute', rawInput: { command } }, scopeOf(way, more));
  return v.auto ?? 'ask';
};
/** 4つの答えを「オフ 知っている 開発 ほとんど」の順に並べる */
const answers = (command: string, more: Partial<Scope> = {}): string =>
  WAYS.map((w) => answer(command, w, more)).join(' ');

describe('どの範囲でも、確認なしでは動かない', () => {
  test.each([
    // A1: ほかのコマンドの出力を、シェルや言語がプログラムとして読む
    ['echo "Remove-Item -Recurse -Force X" | pwsh -NoProfile', 'ask ask ask reject'],
    ['cat run.txt | pwsh -NoProfile', 'ask ask ask reject'],
    ['cat run.txt | powershell -NoLogo -NonInteractive', 'ask ask ask reject'],
    ['cat run.txt | sh', 'ask ask ask reject'],
    ['cat run.txt | bash', 'ask ask ask reject'],
    ['cat run.txt | bash -s', 'ask ask ask reject'],
    ['cat run.txt | zsh', 'ask ask ask reject'],
    ['cat run.txt | cmd', 'ask ask ask reject'],
    ['cat run.txt | node', 'ask ask ask reject'],
    ['cat run.txt | node -', 'ask ask ask reject'],
    ['cat run.txt | python', 'ask ask ask reject'],
    ['cat run.txt | python3 -', 'ask ask ask reject'],
    ['cat run.txt | iex', 'ask ask ask reject'],
    ['pwsh -NoProfile < run.txt', 'ask ask ask reject'],
    ['sh < run.txt', 'ask ask ask reject'],
    // A2: 値を取るGitのオプションの後ろ
    ['git --namespace x config core.hooksPath hooks', 'ask ask ask reject'],
    ['git --attr-source HEAD branch -D main', 'ask ask ask reject'],
    ['git --namespace x -c alias.p=push p origin main', 'ask ask ask reject'],
    ['git --namespace=x branch -D main', 'ask ask ask reject'],
    ['git --super-prefix x config core.hooksPath hooks', 'ask ask ask reject'],
    ['git --config-env core.hooksPath=X status', 'ask ask ask reject'],
    ['git --exec-path=tools status', 'ask ask ask reject'],
    ['git --no-such-option x branch -D main', 'ask ask ask reject'],
    // A3: パッケージの道具のオプションと、その先で動くプログラム
    ['pnpm --filter mypkg publish', 'ask ask ask reject'],
    ['npm --otp 123456 publish', 'ask ask ask reject'],
    ['pnpm -C sub run deploy', 'ask ask ask reject'],
    ['npm --prefix sub run deploy', 'ask ask ask reject'],
    ['pnpm reg add HKCU\\Software\\X /v a /d b', 'ask ask ask reject'],
    ['pnpm git config core.hooksPath hooks', 'ask ask ask reject'],
    ['pnpm git -c alias.p=push p origin main', 'ask ask ask reject'],
    ['bun run git branch -D main', 'ask ask ask reject'],
    ['yarn git branch -D main', 'ask ask ask reject'],
    ['pnpm changeset publish', 'ask ask ask reject'],
    ['npx changeset publish', 'ask ask ask reject'],
    // A5: 短く書いた指定と、まとめて書いた指定
    ['pwsh -com "reg add HKCU\\Software\\X"', 'ask ask ask reject'],
    ['sh -ec "shutdown now"', 'ask ask ask reject'],
    ['bash -xc "shutdown now"', 'ask ask ask reject'],
    ['pwsh -ec QWxhZGRpbjpvcGVuIHNlc2FtZQ==', 'ask ask ask reject'],
    ['pwsh -e QWxh', 'ask ask ask reject'],
    ['powershell "reg add HKCU\\Software\\X"', 'ask ask ask reject'],
    // A6: ワークスペースの全体の削除は、元に戻せない操作
    ['find . -delete', 'ask ask ask reject'],
    ['find . -mindepth 1 -delete', 'ask ask ask reject'],
    ['find -delete', 'ask ask ask reject'],
    ['gci -Force | Remove-Item -Recurse -Force', 'ask ask ask reject'],
    ['rm -rf ?*', 'ask ask ask reject'],
    ['rm -rf *', 'ask ask ask reject'],
    ['rm -rf .', 'ask ask ask reject'],
    ['ls -A | xargs rm -rf', 'ask ask ask reject'],
    ['rm -rf $DIR', 'ask ask ask reject'],
    // A13: PowerShellの別名と同じ名前の、別のプログラム。どのシェルで動くかは分からない
    ['sls deploy --stage prod', 'ask ask ask reject'],
    ['sls foo src/a.txt', 'ask ask ask reject'],
    ['cat src/a.txt | sls foo', 'ask ask ask reject'],
    // A10: 引数の言葉では、読むだけとみなさない
    ['gh issue create --title status --body x', 'ask ask reject reject'],
    ['gh pr comment 12 --body list', 'ask ask reject reject'],
    ['gh release upload v1 diff', 'ask ask reject reject'],
  ])('%s', (command, want) => {
    expect(answers(command)).toBe(want);
  });

  test('「ni」は、パッケージの追加を任せた範囲でだけ、確認なしで動く', () => {
    expect(answers('ni vite')).toBe('ask ask allow allow');
    expect(answers('ni src/new.txt')).toBe('ask ask allow allow');
    // 別名でない書き方は、知っているコマンドだけを任せる範囲でも通る
    expect(answers('New-Item src/new.txt')).toBe('ask allow allow allow');
    expect(answers('Select-String a src/a.txt')).toBe('ask allow allow allow');
    // PowerShellだけで使う人は、許可のルールで、確認を省ける。公開を拒否にした範囲では、ルールより拒否が強い
    const mine = { rules: [rule('allow', 'sls *')] };
    expect(answers('sls a src/a.txt', mine)).toBe('allow allow allow reject');
  });

  test('「sls」と「ni」は、別名でない書き方より、緩くならない', () => {
    const rank = { allow: 0, ask: 1, reject: 2 };
    const tails = [
      'a',
      'a -Force',
      'a -ItemType Junction',
      '../out',
      '.git/config',
      'foo src/a.txt',
      '-Pattern foo -Path src/*.txt',
      '> a.txt',
    ];
    const wraps = [
      (c: string) => c,
      (c: string) => `if exist x ${c}`,
      (c: string) => `cd sub && ${c}`,
    ];
    for (const [short, full] of [
      ['ni', 'New-Item'],
      ['sls', 'Select-String'],
    ] as const)
      for (const tail of tails)
        for (const wrap of wraps)
          for (const more of [{}, { noBackup: true }, { copy: false }, { edits: 'read' as const }])
            for (const way of WAYS) {
              const [twin, plain] = [`${short} ${tail}`, `${full} ${tail}`].map((c) =>
                answer(wrap(c), way, more),
              );
              expect(
                rank[twin ?? 'allow'],
                `${way}: ${wrap(`${short} ${tail}`)}`,
              ).toBeGreaterThanOrEqual(rank[plain ?? 'reject']);
            }
  });

  test('「pnpm exec」の先も、種類に分ける', () => {
    // 作業用コピーの中のやり直しと削除は、開発の範囲では任せている
    expect(answers('pnpm --filter mypkg exec git clean -fdx')).toBe('ask ask ask allow');
    expect(answer('pnpm --filter mypkg exec git clean -fdx', 'most', { copy: false })).toBe(
      'reject',
    );
  });
});

describe('拒否と確認のルールは、包んだコマンドにも当たる（A4、A5）', () => {
  test.each([
    ['pnpm exec rm -rf src', 'rm *'],
    ['pnpm --filter a exec rm -rf src', 'rm *'],
    ['npx rm -rf src', 'rm *'],
    ['find src -name x -exec rm -rf src ;', 'rm *'],
    ['if exist src rm -rf src', 'rm *'],
    ['pnpm rimraf src', 'rimraf *'],
    ['bun run rimraf src', 'rimraf *'],
    ['uv run rm -rf src', 'rm *'],
    ['pwsh -NoProfile -Com "rm -r src"', 'rm *'],
    ['sh -ec "shutdown now"', 'shutdown *'],
    ['bash -lxc "rm -rf src"', 'rm *'],
    ['powershell "rm -r src"', 'rm *'],
    ['git --namespace x reset --hard', 'git reset *'],
    ['git --namespace=x reset --hard', 'git reset *'],
    ['git --no-such-option x reset --hard', 'git reset *'],
  ])('%s は、拒否「%s」に当たる', (command, pattern) => {
    for (const way of WAYS) {
      expect(answer(command, way, { rules: [rule('deny', pattern)] })).toBe('reject');
      expect(answer(command, way, { rules: [rule('ask', pattern)] })).not.toBe('allow');
    }
  });
});

describe('許可のルールがあっても、守りは残る', () => {
  test.each([
    // A7: 包むコマンドのルールでは、中のコマンドの守りを外せない
    ['cmd /c rd /s /q ..\\other', 'cmd /c *', 'ask ask ask reject'],
    ['pnpm exec rm -rf ../other', 'pnpm exec *', 'ask ask ask reject'],
    ['sh -c "rm -rf ../other"', 'sh -c *', 'ask ask ask reject'],
    ['cmd /c rd /s /q .', 'cmd /c *', 'ask ask ask reject'],
    ['pnpm exec git branch -D main', 'pnpm exec *', 'ask ask ask reject'],
    ['npx rimraf .git', 'npx *', 'ask ask ask reject'],
    // A8: 設定と記録は、ルールでは許可にならない
    ['git config core.hooksPath hooks', 'git config *', 'ask ask ask reject'],
    ['git config url.x.pushInsteadOf y', 'git config *', 'ask ask ask reject'],
    ['git remote set-url origin x', 'git remote *', 'ask ask ask reject'],
    ['kiro-cli settings x y', 'kiro-cli *', 'ask ask ask reject'],
    ['cmd /c git config core.hooksPath hooks', 'cmd /c *', 'ask ask ask reject'],
  ])('%s は、許可「%s」があっても確認か拒否', (command, pattern, want) => {
    expect(answers(command, { rules: [rule('allow', pattern)] })).toBe(want);
  });

  test('包むコマンドのルールは、中がふつうのコマンドなら今までどおり効く', () => {
    const rules = [rule('allow', 'cmd /c *'), rule('allow', 'git config *')];
    expect(answers('cmd /c dir src', { rules })).toBe('allow allow allow allow');
    expect(answers('cmd /c rd /s /q src', { rules })).toBe('allow allow allow allow');
    expect(answers('git config --get user.name', { rules })).toBe('allow allow allow allow');
  });

  test('バックアップのないフォルダへの書き出しは、ルールがあっても確認する（A14）', () => {
    const rules = [rule('allow', 'echo *')];
    expect(answers('echo x > data.txt', { rules })).toBe('allow allow allow allow');
    expect(answers('echo x > data.txt', { rules, noBackup: true })).toBe('ask ask ask reject');
    expect(answers('echo x', { rules, noBackup: true })).toBe('allow allow allow allow');
  });
});

describe('プッシュは、範囲が狭い時も同じように見つける（A11）', () => {
  test.each([
    'git push',
    'git.cmd push origin main',
    'git pu""sh',
    'git   PUSH',
    'git "push"',
    'pnpm git push',
    'iex "git push"',
    'Start-Process git -ArgumentList push',
    'git --namespace x push',
    'sh -ec "git push"',
  ])('%s は拒否', (command) => {
    expect(answers(command)).toBe('reject reject reject reject');
  });
  test.each(['git commit -m push', 'git stash push', 'git add push.txt'])(
    '%s は、プッシュではない',
    (command) => {
      for (const way of WAYS) expect(answer(command, way)).not.toBe('reject');
    },
  );
});

describe('いつものコマンドは、今までどおり', () => {
  test.each([
    ['git status', 'ask allow allow allow'],
    ['git diff', 'ask allow allow allow'],
    ['git --no-pager log --oneline', 'ask allow allow allow'],
    ['git -C . status', 'ask ask ask allow'],
    ['git add -A', 'ask allow allow allow'],
    ['git commit -m "直す"', 'ask allow allow allow'],
    ['ls', 'ask allow allow allow'],
    ['ls src', 'ask allow allow allow'],
    ['cat src/a.txt', 'ask allow allow allow'],
    ['echo hi', 'ask allow allow allow'],
    ['echo hi | sort', 'ask allow allow allow'],
    ['cat src/a.txt | grep a', 'ask allow allow allow'],
    ['pnpm test', 'ask allow allow allow'],
    ['pnpm run lint', 'ask allow allow allow'],
    ['pnpm -r test', 'ask allow allow allow'],
    ['pnpm start', 'ask ask ask allow'],
    ['npm run build', 'ask allow allow allow'],
    ['npm test', 'ask allow allow allow'],
    ['node --version', 'ask allow allow allow'],
    ['node src/a.mjs', 'ask allow allow allow'],
    ['pwsh -NoProfile -File tools/x.ps1', 'ask allow allow allow'],
    ['cat src/a.txt | node tools/x.mjs', 'ask allow allow allow'],
    ['rm -rf dist', 'ask ask allow allow'],
    ['find src -name x', 'ask ask ask allow'],
    ['npm install left-pad', 'ask ask allow allow'],
    ['npx vitest run', 'ask ask allow allow'],
    ['pnpm exec vitest run', 'ask ask allow allow'],
    ['git reset --hard', 'ask ask allow allow'],
    ['gh pr view 12', 'ask ask ask allow'],
    ['gh pr list', 'ask ask ask allow'],
    ['curl https://example.com', 'ask ask ask allow'],
    ['frobnicate --all', 'ask ask ask allow'],
  ])('%s', (command, want) => {
    expect(answers(command)).toBe(want);
  });

  test('拒否は許可より強く、合わない部分が1つあれば確認する', () => {
    const both = [rule('allow', 'frobnicate *'), rule('deny', 'frobnicate *')];
    for (const way of WAYS) expect(answer('frobnicate a', way, { rules: both })).toBe('reject');
    const one = [rule('allow', 'frobnicate *')];
    expect(answers('frobnicate a', { rules: one })).toBe('allow allow allow allow');
    expect(answers('frobnicate a && other b', { rules: one })).toBe('ask ask ask allow');
  });
});

describe('長すぎるコマンド（A12）', () => {
  const long = 'git '.repeat(30_000);
  test('読まずに、すぐに確認か拒否にする', () => {
    const from = performance.now();
    expect(answers(`${long}status`)).toBe('ask ask ask reject');
    expect(answers(`${long}push`)).toBe('reject reject reject reject');
    expect(performance.now() - from).toBeLessThan(1000);
  });
  test('拒否のルールの言葉がすべて入っていれば、当たるものとして拒否する', () => {
    const rules = [rule('deny', 'frobnicate --all *')];
    expect(answers(`${long}status`, { rules })).toBe('ask ask ask reject');
    expect(answers(`${long}frobnicate x`, { rules })).toBe('ask ask ask reject');
    expect(answers(`${long}"frob^nicate" x --all`, { rules })).toBe('reject reject reject reject');
    expect(answers(`${long}FROBNICATE.exe x --all`, { rules })).toBe('reject reject reject reject');
  });
  test('読める長さのうちは、今までどおり読む', () => {
    expect(answers(`echo ${'a'.repeat(3900)}`)).toBe('ask allow allow allow');
    expect(answers(`echo ${'a'.repeat(4000)}`)).toBe('ask ask ask reject');
  });
  test('理由を伝える', () => {
    const v = judge({ kind: 'execute', rawInput: { command: `${long}status` } }, scopeOf('known'));
    expect(v).toMatchObject({ auto: null });
    expect(JSON.stringify(v)).toContain('長すぎて');
  });
});
