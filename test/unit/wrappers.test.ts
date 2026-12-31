// ほかのコマンドを動かすコマンド（cmd /c、pnpm exec など）の許可を、広く書きすぎないための決まりと、
// permissions.yamlの書き誤りの扱い
import fs from 'node:fs';
import path from 'node:path';
import { fc, test as prop } from '@fast-check/vitest';
import { afterAll, describe, expect, test } from 'vitest';
import { WIDE_EXAMPLES } from '../../src/server/approvals/book.ts';
import { readKiroRules } from '../../src/server/approvals/kiro-file.ts';
import { widerForm } from '../../src/server/approvals/learn.ts';
import { judge } from '../../src/server/approvals/policy.ts';
import type { Scope } from '../../src/server/approvals/policy.ts';
import { readAdvice } from '../../src/server/agents/advice-prompts.ts';
import { wrapsAnything } from '../../src/shared/commands.ts';
import { RANGES } from '../../src/shared/range.ts';
import { tempDir } from '../support/places.ts';

const root = tempDir('kmw 日本-');
fs.mkdirSync(path.join(root, 'src'));
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const rule = (effect: 'allow' | 'ask' | 'deny', pattern: string) => ({
  id: '',
  of: 'project' as const,
  capability: 'shell' as const,
  effect,
  match: [pattern],
  exclude: [],
});
/** 何も決めていない時の答え。ルールを足した時に広がる分を調べる */
const passes = (rules: Scope['rules'], command: string): boolean =>
  judge({ kind: 'execute', rawInput: { command } }, { root, rules: rules ?? [] }).auto === 'allow';
const file = (capability: string, effect: string): string =>
  `rules:\n  - capability: ${capability}\n    effect: ${effect}\n    match: ["git reset *"]\n  - capability: shell\n    effect: allow\n    match: ["node *"]\n`;

describe('包むコマンドの、何でも合う書き方（A7）', () => {
  const WIDE = [
    'cmd /c *',
    'cmd *',
    'sh -c *',
    'sh *',
    'bash -lc *',
    'pwsh -Command *',
    'powershell *',
    'env *',
    'env A=1 *',
    'xargs *',
    'sudo *',
    'npx *',
    'npx -y *',
    'pnpm exec *',
    'pnpm dlx *',
    'pnpm *',
    'npm exec *',
    'bun run *',
    'yarn *',
    'python3 *',
    'python *',
    'node *',
    'docker run *',
    'docker *',
    'uv run *',
    'cmd /c pnpm exec *',
    'C:\\Windows\\System32\\cmd.exe /c *',
  ];
  const NARROW = [
    'cmd /c dir *',
    'pnpm exec vitest *',
    'pnpm run *',
    'npm run test *',
    'npx vitest *',
    'node tools/x.mjs *',
    'python3 tools/x.py *',
    'git status *',
    'make *',
    'frobnicate *',
  ];
  test.each(WIDE)('%s は広すぎる', (pattern) => {
    expect(wrapsAnything(pattern)).toBe(true);
  });
  test.each(NARROW)('%s は、中のプログラムが決まっている', (pattern) => {
    expect(wrapsAnything(pattern)).toBe(false);
  });

  test.each([
    ['cmd /c rd /s /q build', 'cmd /c rd *'],
    ['cmd /c dir', 'cmd /c dir *'],
    ['pnpm exec vitest run src', 'pnpm exec vitest *'],
    ['pnpm exec vitest', 'pnpm exec vitest *'],
    ['npx vitest run', 'npx vitest *'],
    ['python3 tools/x.py a b', 'python3 tools/x.py *'],
    ['node tools/x.mjs', 'node tools/x.mjs *'],
    ['env A=1 node tools/x.mjs a', 'env A=1 node tools/x.mjs *'],
    ['powershell -File tools/x.ps1 a', 'powershell -File tools/x.ps1 *'],
    ['sh -c "rm -rf x"', null],
    ['docker run img sh', 'docker run img *'],
    ['docker run', null],
    ['sh', null],
    ['xargs', null],
  ])('%s の広い書き方は %s', (exact, wider) => {
    expect(widerForm(exact)).toBe(wider);
  });
  prop.prop([
    fc.constantFrom('cmd /c', 'sh -c', 'pwsh -Command', 'env', 'xargs', 'npx', 'pnpm exec'),
    fc.array(fc.constantFrom('dir', 'rd', '/s', 'src', 'a.txt', '-x', 'node', 'run'), {
      maxLength: 5,
    }),
  ])('案は、包むコマンドのすぐ後ろを「*」にしない', (lead, rest) => {
    const wider = widerForm([lead, ...rest].join(' '));
    if (wider !== null) expect(wrapsAnything(wider)).toBe(false);
  });

  test.each(['cmd /c *', 'sh -c *', 'pwsh -Command *', 'pnpm exec *', 'npx *', 'env *', 'xargs *'])(
    '許可「%s」を足すと、確認なしで動くようになるものの例が出る',
    (pattern) => {
      const wide = WIDE_EXAMPLES.filter(
        ([target, text]) =>
          target === 'shell' && passes([rule('allow', pattern)], text) && !passes([], text),
      );
      expect(wide.length).toBeGreaterThan(0);
    },
  );

  test('相談の案は、包むコマンドの何でも合う許可を使わない', () => {
    const { range } = RANGES.work;
    const reply = (commands: string[], effect = 'allow'): string =>
      `案です。\n\n\`\`\`advice\n${JSON.stringify({ v: 1, key: 'k', range, rules: [{ effect, commands }] })}\n\`\`\``;
    for (const p of WIDE) expect(readAdvice(reply([p]), 'k').ok).toBe(false);
    for (const p of NARROW) expect(readAdvice(reply([p]), 'k').ok).toBe(true);
    // 拒否と確認は、広くてよい
    expect(readAdvice(reply(['cmd /c *'], 'deny'), 'k').ok).toBe(true);
  });
});

describe('permissions.yamlの書き誤り（A9）', () => {
  test.each(['deny', 'ask'])('知らない種類の「%s」があれば、全体を読まない', (effect) => {
    const read = readKiroRules(file('shel', effect));
    expect(read).toMatchObject({ ok: false });
    expect(JSON.stringify(read)).toContain('知らない種類「shel」');
  });
  test('このアプリで使わない種類と、知らない種類の許可は、使えない項目として伝える', () => {
    expect(readKiroRules(file('mcp', 'deny'))).toMatchObject({ ok: true, unusable: [{}] });
    expect(readKiroRules(file('shel', 'allow'))).toMatchObject({ ok: true, unusable: [{}] });
    expect(readKiroRules(file('shel', 'evaluate'))).toMatchObject({ ok: true, unusable: [{}] });
  });
});
