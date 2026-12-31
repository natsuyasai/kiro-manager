// ワークスペースと同じ名前の、プロジェクトのフォルダの中の別のフォルダ。書く操作だけを見分ける
import fs from 'node:fs';
import path from 'node:path';
import { test as prop } from '@fast-check/vitest';
import { afterAll, describe, expect, test } from 'vitest';
import { strayCommand, strayFile } from '../../src/server/approvals/namesakes.ts';
import type { Namesake } from '../../src/server/approvals/namesakes.ts';
import { judge } from '../../src/server/approvals/policy.ts';
import type { Scope } from '../../src/server/approvals/policy.ts';
import type { Placed } from '../../src/server/approvals/rules.ts';
import { RANGES } from '../../src/shared/range.ts';
import { drives, tempDir } from '../support/places.ts';
import { words } from './arbitraries.ts';

const TMP = tempDir('kmn 日本-');
const root = path.join(TMP, 'todo');
const beside = path.join(TMP, 'temp-1');
fs.mkdirSync(path.join(root, 'src'), { recursive: true });
fs.mkdirSync(path.join(root, 'temp-10'));
fs.mkdirSync(beside);
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

const sake = (there = false): Namesake => ({
  folder: 'temp-1',
  place: 'temp-1',
  dir: beside,
  there,
});
const file = (f: string): boolean => strayFile([f], root, [sake()]) !== undefined;
const caught = (command: string, cwd = root): boolean =>
  strayCommand(command, root, cwd, [sake()]) !== undefined;

describe('コマンド', () => {
  test.each([
    'mkdir temp-1',
    'mkdir src temp-1/src',
    'New-Item -ItemType Directory -Path temp-1',
    'New-Item -ItemType Directory -Force temp-1\\src',
    'mkdir temp-1 && cd temp-1 && npm init -y',
    'cd ./temp-1 && npm init -y',
    'cd src && mkdir ../temp-1',
    'echo x > temp-1/a.txt',
    'cp src/a.js temp-1/',
    'npm create vite@latest temp-1',
    'git clone https://example.com/a.git temp-1',
    'npm --prefix temp-1 install express',
    'npm --prefix=temp-1 install express',
    'node temp-1/setup.mjs',
    'powershell -Command "mkdir temp-1"',
    '"$(date)" | Set-Content temp-1\\a.txt',
    `node -e "require('fs').mkdirSync('temp-1/src', { recursive: true })"`,
    `mkdir "${root}/temp-1" ; echo $x`,
  ])('%s は、別のフォルダを作るか変える', (command) => {
    expect(caught(command)).toBe(true);
  });
  test.each([
    'ls temp-1',
    'cat temp-1/a.txt',
    'cd temp-1 && ls',
    'mkdir temp-10',
    'mkdir temp',
    'node src/temp-1.js',
    'npm run temp-1',
    'npm install temp-1',
    'npm install',
    'git commit -m "temp-1 を足す"',
    'git commit -m "temp-1/a.js を直す"',
    'npm install create-x@latest temp-1x',
    `mkdir ${beside}/src`,
    `echo $x > ${beside}/a.txt`,
    'curl https://example.com/temp-1/a.json',
  ])('%s は、別のフォルダに書かない', (command) => {
    expect(caught(command)).toBe(false);
  });
  test('始まる場所が別のフォルダの中なら、名前がなくても分かる', () => {
    expect(caught('npm init -y', path.join(root, 'temp-1'))).toBe(true);
    expect(caught('echo $x', path.join(root, 'temp-1', 'src'))).toBe(true);
    expect(caught('npm init -y', path.join(root, 'src'))).toBe(false);
  });
});

describe('ファイル', () => {
  test('相対の書き方でも、フルパスでも、同じに見分ける', () => {
    expect(file('temp-1/server.js')).toBe(true);
    expect(file('./src/../temp-1/server.js')).toBe(true);
    expect(file(path.join(root, 'temp-1', 'server.js'))).toBe(true);
    expect(file('Temp-1/server.js')).toBe(true);
  });
  test('ワークスペースそのものと、似た名前のフォルダは当たらない', () => {
    expect(file(path.join(beside, 'server.js'))).toBe(false);
    expect(file('temp-10/server.js')).toBe(false);
    expect(file('src/temp-1/server.js')).toBe(false);
    expect(file('temp-1.md')).toBe(false);
  });
  // 「x:/a.txt」は、Windowsではドライブの指定になる。ないドライブでも、止まらずに答える
  test.runIf(process.platform === 'win32')('ないドライブのファイルは、当たらない', () => {
    const free = Array.from('ZYXWVUTSRQ').find((d) => !drives().includes(`${d}:\\`)) ?? 'Z';
    expect(file(`${free}:/a.txt`)).toBe(false);
    expect(file(`${free}:/temp-1/a.txt`)).toBe(false);
  });
  prop.prop([words])('別の名前のフォルダは、どんな名前でも当たらない', (name) => {
    expect(file(`x${name.replaceAll(/[/\\]/g, '')}/a.txt`)).toBe(false);
  });
});

describe('判断', () => {
  const ways: [string, Partial<Scope>][] = [
    ['自動承認がオフ', { auto: false }],
    ...(['known', 'work', 'most'] as const).map((w): [string, Partial<Scope>] => [
      `自動承認の範囲が${w}`,
      { auto: true, range: RANGES[w].range },
    ]),
  ];
  const edit = { kind: 'edit', rawInput: { path: 'temp-1/server.js' } };
  const make = { kind: 'execute', rawInput: { command: 'mkdir temp-1' } };
  describe.each(ways)('%s', (_, more) => {
    const on = (tool: object, there: boolean) =>
      judge({ ...tool }, { root, cwd: root, ...more, namesakes: [sake(there)] });
    test('まだないフォルダは、聞かずに断り、任せる先を伝える', () => {
      for (const tool of [edit, make]) {
        const v = on(tool, false);
        expect(v).toMatchObject({ auto: 'reject', stray: { place: 'temp-1' } });
        expect(v.auto === 'reject' ? v.tell : '').toContain('placeを「temp-1」にした作業');
      }
    });
    test('もうあるフォルダは、理由を付けて確認する', () => {
      for (const tool of [edit, make]) {
        const v = on(tool, true);
        expect(v.auto === null ? v.care[0] : '').toContain('同じ名前のフォルダです');
      }
    });
    test('読むことと、ほかのフォルダに書くことは、今までと変わらない', () => {
      const others = [
        { kind: 'read', rawInput: { path: 'temp-1/server.js' } },
        { kind: 'edit', rawInput: { path: 'src/a.js' } },
        { kind: 'execute', rawInput: { command: 'mkdir docs' } },
      ];
      for (const tool of others)
        expect(on(tool, false)).toEqual(judge({ ...tool }, { root, cwd: root, ...more }));
    });
  });
  test('許可のルールで拒否するものは、そのルールの理由のまま断る', () => {
    const rule: Placed = {
      id: '',
      of: 'project',
      capability: 'shell',
      effect: 'deny',
      match: ['mkdir *'],
      exclude: [],
    };
    const v = judge(make, { root, cwd: root, rules: [rule], namesakes: [sake()] });
    expect(v).not.toHaveProperty('stray');
    expect(v.auto).toBe('reject');
  });
});
