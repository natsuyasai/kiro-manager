import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  realDir,
  refusal,
  suggestCommands,
  systemDirs,
  within,
} from '../../src/server/projects/place.ts';
import type { Grounds } from '../../src/server/projects/place.ts';
import { fileName, relPath } from './arbitraries.ts';

const win = path.win32;
const G: Grounds = {
  home: 'C:\\Users\\me',
  system: ['C:\\Windows', 'C:\\Program Files'],
  own: ['C:\\Users\\me\\AppData\\Local\\kiro-manager', 'C:\\Users\\me\\kw'],
  root: 'D:\\tool\\projects',
  project: 'D:\\tool\\projects\\EC',
};
const at = (...p: string[]): string => win.join(...p);

describe('使わせない場所（Windowsの書き方）', () => {
  prop.prop([relPath, fc.constantFrom('C:\\work', 'D:\\資料', 'C:\\Users\\me\\src', 'E:\\a')])(
    'ふつうのフォルダは、深さや名前によらず使える',
    (rel, top) => {
      expect(refusal(at(top, rel), G, win)).toBeNull();
    },
  );
  prop.prop([relPath, fc.constantFrom(...G.system, ...G.own, 'C:\\WINDOWS', 'c:\\program files')])(
    'Windowsと、このアプリのフォルダの中は、大文字と小文字を変えても使えない',
    (rel, top) => {
      expect(refusal(at(top, rel), G, win)).not.toBeNull();
      expect(refusal(at(top, rel).toUpperCase(), G, win)).not.toBeNull();
      expect(refusal(`${top}\\x\\..\\${rel}`, G, win)).not.toBeNull();
    },
  );
  prop.prop([fileName, relPath])(
    'ほかのプロジェクトのフォルダは使えない。自分の中は使える',
    (name, rel) => {
      fc.pre(name.toLowerCase() !== 'ec');
      expect(refusal(at(G.root, name, rel), G, win)).toContain('プロジェクトの保存先');
      expect(refusal(at(G.project, rel), G, win)).toBeNull();
    },
  );
  test.each([
    ['C:\\', 'ドライブ全体'],
    ['d:/', 'ドライブ全体'],
    ['C:\\Users\\me', 'ユーザーフォルダ全体'],
    ['C:\\Users', 'ユーザーフォルダ全体'],
    ['C:\\Users\\me\\AppData\\Local', 'このアプリ'],
    ['D:\\tool\\projects', 'プロジェクトの保存先'],
    ['D:\\tool', 'プロジェクトの保存先'],
    ['\\\\server\\share\\x', 'ネットワーク'],
    ['//server/share', 'ネットワーク'],
    ['work\\a', 'から始まるパス'],
    ['C:work', 'から始まるパス'],
    ['C:\\work\\.git\\hooks', '.git の中'],
    ['C:\\Users\\me\\.SSH', '.SSH の中'],
    ['C:\\work\\a\\.kiro', '.kiro の中'],
  ])('%s は使えない', (dir, why) => {
    expect(refusal(dir, G, win)).toContain(why);
  });
  test('名前の途中が同じだけなら、中とみなさない', () => {
    expect(within('C:\\Windows', 'C:\\Windows2', win)).toBe(false);
    expect(within('C:\\a', 'C:\\a\\..b', win)).toBe(true);
    expect(within('C:\\a', 'C:\\a', win)).toBe(true);
    expect(within('C:\\a', 'D:\\a', win)).toBe(false);
    expect(within('', 'C:\\a', win)).toBe(false);
    expect(refusal('C:\\Windows2\\x', G, win)).toBeNull();
  });
});

test('このPCのシステムのフォルダが入っている', () => {
  expect(systemDirs({}).length).toBeGreaterThan(2);
});

test('本当の場所。フォルダでなければnull', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kmr-')));
  fs.symlinkSync(dir, path.join(dir, 'link'));
  fs.writeFileSync(path.join(dir, 'f'), '');
  expect(realDir(path.join(dir, 'link'))).toBe(dir);
  expect(realDir(path.join(dir, 'f'))).toBeNull();
  expect(realDir(path.join(dir, 'ない'))).toBeNull();
  fs.rmSync(dir, { recursive: true });
});

const suggest = (files: Record<string, string>): { prepare: string; test: string } => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kms-'));
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), body);
  const r = suggestCommands(dir);
  fs.rmSync(dir, { recursive: true });
  return r;
};

describe('コマンドの案', () => {
  const pkg = '{"scripts":{"test":"vitest"}}';
  test.each([
    [{}, '', ''],
    [{ 'package.json': pkg }, '', 'npm test'],
    [{ 'package.json': pkg, 'package-lock.json': '' }, 'npm ci', 'npm test'],
    [{ 'package.json': pkg, 'pnpm-lock.yaml': '' }, 'pnpm install --frozen-lockfile', 'pnpm test'],
    [{ 'package.json': pkg, 'yarn.lock': '' }, 'yarn install --frozen-lockfile', 'yarn test'],
    [{ 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\""}}' }, '', ''],
    [{ 'package.json': '{' }, '', ''],
    [{ 'Cargo.toml': '' }, '', 'cargo test'],
    [{ 'go.mod': '' }, '', 'go test ./...'],
  ])('%j', (files, prepare, command) => {
    expect(suggest(files)).toEqual({ prepare, test: command });
  });
});
