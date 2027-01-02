import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test, vi } from 'vitest';
import {
  gitRefusal,
  lookGit,
  plainPath,
  projectRefusal,
  realAhead,
  realDir,
  refusal,
  rootRefusal,
  storeRefusal,
  suggestCommands,
  systemDirs,
  within,
} from '../../src/server/projects/place.ts';
import { tempDir } from '../support/places.ts';
import type { Grounds } from '../../src/server/projects/place.ts';
import { fileName, relPath } from './arbitraries.ts';

const win = path.win32;
const G: Grounds = {
  home: 'C:\\Users\\me',
  system: ['C:\\Windows', 'C:\\Program Files'],
  own: ['C:\\Users\\me\\AppData\\Local\\kiro-manager', 'C:\\Users\\me\\kw'],
  root: 'D:\\tool\\projects',
  projects: [
    { name: 'EC', dir: 'D:\\tool\\projects\\EC' },
    { name: '店', dir: 'E:\\work\\shop' },
  ],
  places: [{ name: '資料室', dir: 'F:\\docs' }],
};
const at = (...p: string[]): string => win.join(...p);

describe('使わせない場所（Linuxの書き方）', () => {
  const g: Grounds = {
    ...G,
    home: '/home/me',
    system: ['/etc'],
    own: [],
    root: '/p',
    projects: [],
    places: [],
  };
  test.each([
    ['/', 'いちばん上のフォルダ（/）は使えません'],
    ['/etc/x', 'システムのフォルダは使えません'],
    ['work', '/ から始まるパスを入力してください'],
  ])('「%s」を断る文に、Windowsのことを書かない', (dir, why) => {
    const said = refusal(dir, g, path.posix);
    expect(said).toContain(why);
    expect(said).not.toMatch(/Windows|ドライブ|C:/);
  });
});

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
    '既定のフォルダとプロジェクトの、中は使える。それを含むフォルダは使えない',
    (name, rel) => {
      expect(refusal(at(G.root, name, rel), G, win)).toBeNull();
      for (const { dir } of G.projects) {
        expect(refusal(at(dir, rel), G, win)).toBeNull();
        expect(refusal(dir, G, win)).toBeNull();
        expect(refusal(win.dirname(dir), G, win)).not.toBeNull();
      }
    },
  );
  test.each([
    ['C:\\', 'ドライブ全体'],
    ['d:/', 'ドライブ全体'],
    ['C:\\Users\\me', 'ユーザーフォルダ全体'],
    ['C:\\Users', 'ユーザーフォルダ全体'],
    ['C:\\Users\\me\\AppData\\Local', 'このアプリ'],
    ['D:\\tool\\projects', '既定のフォルダ'],
    ['D:\\tool', '既定のフォルダ'],
    ['E:\\WORK', 'プロジェクト「店」のフォルダを含んで'],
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
  const dir = tempDir('kmr-');
  fs.symlinkSync(dir, path.join(dir, 'link'));
  fs.writeFileSync(path.join(dir, 'f'), '');
  expect(realDir(path.join(dir, 'link'))).toBe(dir);
  expect(realDir(path.join(dir, 'f'))).toBeNull();
  expect(realDir(path.join(dir, 'ない'))).toBeNull();
  fs.rmSync(dir, { recursive: true });
});

const suggest = (files: Record<string, string>): { prepare: string; test: string } => {
  const dir = tempDir('kms-');
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), body);
  const r = suggestCommands(dir);
  fs.rmSync(dir, { recursive: true });
  return r;
};

describe('プロジェクトのフォルダと、既定のフォルダ（Windowsの書き方）', () => {
  prop.prop([relPath])('プロジェクトどうしは、上にも下にも重ねられない', (rel) => {
    for (const { dir, name } of G.projects) {
      for (const d of [dir, dir.toUpperCase(), at(dir, rel)])
        expect(projectRefusal(d, G, win)).toContain(`プロジェクト「${name}」`);
      expect(projectRefusal(win.dirname(dir), G, win)).not.toBeNull();
      expect(rootRefusal(at(dir, rel), G, win)).toContain(`プロジェクト「${name}」`);
    }
  });
  prop.prop([relPath])('登録したワークスペースの中には、どれも置けない', (rel) => {
    const inner = at('F:\\docs', rel);
    for (const why of [
      projectRefusal(inner, G, win),
      rootRefusal(inner, G, win),
      storeRefusal(inner, G, win),
    ])
      expect(why).toContain('ワークスペース「資料室」');
    // プロジェクトのフォルダそのものを、ワークスペースにしていることがある
    expect(projectRefusal('F:\\DOCS', G, win)).toBeNull();
    expect(storeRefusal('F:\\', G, win)).toContain('含んでいます');
    expect(storeRefusal(at('F:\\docs2', rel), G, win)).toBeNull();
  });
  prop.prop([relPath])('ふつうのフォルダは、名前の初めが同じでも使える', (rel) => {
    for (const d of [at('C:\\work', rel), 'E:\\work\\shop2', at(G.root, 'x')]) {
      expect(projectRefusal(d, G, win)).toBeNull();
      expect(rootRefusal(d, G, win)).toBeNull();
    }
  });
  prop.prop([relPath])(
    'ワークスペースに使えない理由のうち、広すぎる所と設定の中は、プロジェクトでも断る',
    (rel) => {
      const bad = ['C:\\', G.home, at(G.system[0] ?? '', rel), at(G.own[0] ?? '', rel), G.root];
      for (const d of [...bad, '\\\\server\\x', 'work', at('C:\\a', '.git', rel)])
        expect(projectRefusal(d, G, win)).not.toBeNull();
    },
  );
  test('既定のフォルダには、ドライブ全体とユーザーフォルダも使える', () => {
    expect(rootRefusal('D:\\', G, win)).toBeNull();
    expect(rootRefusal(G.home, G, win)).toBeNull();
    for (const d of ['C:\\Windows\\a', G.own[0] ?? '', '\\\\server\\x', '', 'C:\\a\\.kiro'])
      expect(rootRefusal(d, G, win), d).not.toBeNull();
  });
});

test('まだないフォルダは、上のほうのリンクをたどった場所で考える', () => {
  const dir = tempDir('kma-');
  fs.mkdirSync(path.join(dir, 'a'));
  fs.symlinkSync(path.join(dir, 'a'), path.join(dir, 'link'));
  expect(realAhead(path.join(dir, 'link', 'x', 'y'))).toBe(path.join(dir, 'a', 'x', 'y'));
  fs.rmSync(dir, { recursive: true });
});

test('エクスプローラーでコピーしたパスの「"」を外す', () => {
  expect(plainPath(' "C:\\work\\a b" ')).toBe('C:\\work\\a b');
  expect(plainPath('C:\\work')).toBe('C:\\work');
});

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

describe('Gitが読むのを断ったリポジトリ', () => {
  test('所有者が違うと断られた時は、理由と、Gitが言う許可のしかたを伝える', () => {
    const err = [
      "fatal: detected dubious ownership in repository at 'C:/work/app'",
      'To add an exception for this directory, call:',
      '',
      '\tgit config --global --add safe.directory C:/work/app',
    ].join('\n');
    const why = gitRefusal(err);
    expect(why).toContain('所有者が、今のユーザーと違います');
    expect(why).toContain('「git config --global --add safe.directory C:/work/app」');
    expect(gitRefusal('fatal: detected dubious ownership in repository')).toContain(
      'safe.directory',
    );
  });

  test('ほかの理由の時は、Gitの知らせを短くして添える', () => {
    const why = gitRefusal(`fatal: bad config line 1\n in file .git/config\n${'x'.repeat(500)}`);
    expect(why).toContain('Gitの知らせ: fatal: bad config line 1 in file .git/config');
    expect(why.length).toBeLessThan(400);
    expect(gitRefusal('')).not.toContain('Gitの知らせ');
  });

  test('所有者が違うとGitが断るリポジトリを、黙ってGitなしのフォルダにしない', async () => {
    const dir = tempDir('kmg-');
    const repo = path.join(dir, 'repo');
    const sub = path.join(repo, 'src');
    fs.mkdirSync(sub, { recursive: true });
    execFileSync('git', ['init', '-q', repo]);
    const empty = path.join(dir, 'gitconfig');
    fs.writeFileSync(empty, '');
    expect(await lookGit(path.join(dir))).toEqual({ git: null, why: '' });
    vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', '1');
    vi.stubEnv('GIT_CONFIG_GLOBAL', empty);
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    try {
      for (const at of [repo, sub]) {
        const seen = await lookGit(at);
        expect(seen.git).toBeNull();
        expect(seen.no).toContain('所有者が、今のユーザーと違います');
      }
    } finally {
      vi.unstubAllEnvs();
      fs.rmSync(dir, { recursive: true });
    }
  });
});
