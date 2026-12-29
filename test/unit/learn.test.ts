// 確認のカードから足すルールの案と、書き直した文の調べ方
import fs from 'node:fs';
import path from 'node:path';
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { learnable, lookAt, rulesFrom, widerForm } from '../../src/server/approvals/learn.ts';
import type { Again } from '../../src/server/approvals/learn.ts';
import { judge } from '../../src/server/approvals/policy.ts';
import type { RuleBody } from '../../src/shared/types.ts';
import { TMP } from '../support/boot.ts';

const root = path.join(TMP, 'learn-root');
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(
  path.join(root, 'package.json'),
  JSON.stringify({ scripts: { lint: 'x', seed: 'y', test: 'node test.mjs' } }),
);

const againFor =
  (command: string, own: readonly RuleBody[] = []): Again =>
  (other, extra) =>
    judge(
      { kind: 'execute', rawInput: { command: other ?? command } },
      {
        root,
        cwd: root,
        auto: true,
        rules: [...extra, ...own].map((r) => ({ id: '', of: 'project' as const, ...r })),
      },
    );
const learn = (command: string, own: readonly RuleBody[] = []) =>
  learnable(command, againFor(command, own));

const look = (command: string, patterns: string[], seen: string[] = []) =>
  lookAt(command, learn(command), patterns, againFor(command), root, seen);

describe('書き方の案', () => {
  test.each([
    ['npm run lint', 'npm run *'],
    ['npm install', 'npm install *'],
    ['git commit -m x', 'git commit *'],
    ['frobnicate --all', 'frobnicate *'],
    ['frobnicate', null],
    ['git --version', null],
  ])('%s の広い書き方は %s', (exact, wider) => {
    expect(widerForm(exact)).toBe(wider);
  });
  test('確認が要る部分だけを出す', () => {
    expect(learn('git status && frobnicate a | sort').parts).toEqual([
      { exact: 'frobnicate a', wider: 'frobnicate *' },
    ]);
    expect(learn('frobnicate a && other b').parts.map((p) => p.exact)).toEqual([
      'frobnicate a',
      'other b',
    ]);
  });
  test('ルールではなくせない確認は、理由だけを返す', () => {
    const asks: RuleBody = { capability: 'shell', effect: 'ask', match: ['frob*'], exclude: [] };
    expect(learn('frobnicate a', [asks])).toMatchObject({ parts: [] });
    expect(learn('frobnicate a', [asks]).bar).toContain('確認「frob*」');
  });
  test('読み切れない書き方は、全文が同じ時だけ', () => {
    const command = 'frobnicate $(date)';
    expect(learn(command)).toEqual({
      parts: [{ exact: command, wider: null }],
      whole: true,
      bar: '',
    });
  });
  prop.prop([
    fc.constantFrom('frobnicate a', 'npm run lint', 'npm install', 'rm a', 'git commit -m "a b"'),
    fc.constantFrom('git status', 'other --x', 'ls'),
    fc.constantFrom(' && ', ' | ', '; '),
  ])('案をそのまま保存すると、次から確認しない', (a, b, link) => {
    const command = a + link + b;
    const { parts, bar } = learn(command);
    expect(bar).toBe('');
    const rules = rulesFrom(parts.map((p) => p.exact));
    expect(againFor(command, rules)(null, []).auto).toBe('allow');
  });
});

describe('書き直した文の調べ方', () => {
  test('合わなくなった部分が分かる', () => {
    expect(look('frobnicate a && other b', ['frobnicate *', 'else *'])).toMatchObject({
      works: false,
      missed: ['other b'],
    });
  });
  test('ほかに確認しなくなるものを、スクリプトとこれまでのコマンドから探す', () => {
    const { works, samples } = look('npm run lint', ['npm run *'], []);
    expect(works).toBe(true);
    expect(samples).toContain('npm run seed');
    expect(samples).not.toContain('npm run lint');
    const seen = ['frobnicate b', 'ls', 'rm a', 'frobnicate a'];
    expect(look('frobnicate a', ['frobnicate *'], seen).samples).toEqual(['frobnicate b']);
  });
  test('まったく同じ書き方なら、ほかには何も動かない', () => {
    expect(look('npm run lint', ['npm run lint'], ['npm run other']).samples).toEqual([]);
  });
});
