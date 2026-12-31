import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { TermScreen } from '../../src/server/terminal/screen.ts';
import { findShells, linuxes, shellEnv, whyNot } from '../../src/server/terminal/shells.ts';
import { termSize, winBuild } from '../../src/shared/term.ts';
import type { TermEvent, TermView } from '../../src/shared/types.ts';
import { termNames } from '../../src/ui/detail/term-names.ts';

const WIN = {
  SystemRoot: 'C:\\Windows',
  ProgramFiles: 'C:\\Program Files',
  Path: 'C:\\Windows\\System32;"C:\\Tools\\ps";相対',
};
const shellWith = (...files: string[]): string | undefined =>
  findShells(WIN, true, (f) => files.includes(f))[0]?.file;
const names = (env: Record<string, string>): string[] =>
  findShells(env, false, () => true).map((s) => s.name);
const bash = (path: string, ...files: string[]): string | undefined =>
  findShells({ ...WIN, Path: path }, true, (f) => files.includes(f)).find(
    (s) => s.name === 'Git Bash',
  )?.file;
const OLD = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const CMD = 'C:\\Windows\\System32\\cmd.exe';

const of = (id: string, name: string, shell = 'pwsh'): TermView => ({
  id,
  name,
  project: 'j1',
  place: null,
  dir: '',
  shell,
  over: null,
});
const screen = (): { s: TermScreen; replies: string[]; holds: boolean[] } => {
  const [replies, holds] = [[] as string[], [] as boolean[]];
  const s = new TermScreen({
    cols: 80,
    rows: 24,
    reply: (t) => replies.push(t),
    hold: (on) => holds.push(on),
  });
  return { s, replies, holds };
};
const watch = async (s: TermScreen): Promise<TermEvent[]> => {
  const got: TermEvent[] = [];
  await new Promise<void>((begun) => {
    s.watch((e) => {
      got.push(e);
      if (e.kind === 'start') begun();
    });
  });
  return got;
};
const settle = async (s: TermScreen): Promise<void> => {
  await watch(s);
};

describe('起動するシェル', () => {
  test('PATHのPowerShell 7、いつもの場所のPowerShell 7、Windows PowerShell、cmdの順に探す', () => {
    const [inPath, usual] = [
      'C:\\Tools\\ps\\pwsh.exe',
      'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
    ];
    expect(shellWith(CMD, OLD, usual, inPath)).toBe(inPath);
    expect(shellWith(CMD, OLD, usual)).toBe(usual);
    expect(shellWith(CMD, OLD)).toBe(OLD);
    expect(shellWith(CMD)).toBe(CMD);
    expect(shellWith()).toBeUndefined();
  });
  test('Windowsのほかでは、利用者のシェルを使う', () => {
    expect(names({ SHELL: '/opt/zsh' })).toEqual(['zsh', 'bash', 'fish', 'sh']);
    expect(names({})[0]).toBe('sh');
  });
  test('Git Bashは、PATHのGit、いつもの場所のGitの順に探し、WSLのbashとは間違えない', () => {
    const [own, usual] = ['D:\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\bin\\bash.exe'];
    expect(bash('D:\\Git\\cmd', own, usual)).toBe(own);
    expect(bash('D:\\Git\\cmd\\', own)).toBe(own);
    expect(bash('C:\\Windows\\System32', usual)).toBe(usual);
    expect(bash('C:\\Windows\\System32', 'C:\\Windows\\System32\\bash.exe')).toBeUndefined();
  });
  test('WSLは、入っているLinuxだけを挙げる', () => {
    const key = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{1}';
    const line = (name: string): string =>
      `\r\n${key}\r\n    DistributionName    REG_SZ    ${name}\r\n`;
    const all = ['Ubuntu-24.04', 'docker-desktop', 'docker-desktop-data', 'Debian'].map(line);
    expect(linuxes(`${all.join('')}\r\nEnd of search: 4 match(es) found.\r\n`)).toEqual([
      'Ubuntu-24.04',
      'Debian',
    ]);
    expect(linuxes('')).toEqual([]);
  });
  test('Linuxで部品がない時は、できることを伝える。ほかの理由とWindowsでは、そのまま', () => {
    const missing = "Cannot find module 'node-pty'";
    expect(whyNot(missing, false)).toContain('./update.sh');
    expect(whyNot('Failed to load native module: pty.node', false)).toContain('python3');
    expect(whyNot(missing, true)).toBe(missing);
    expect(whyNot('終了コード 1', false)).toBe('終了コード 1');
  });
  test('このアプリの設定は渡さず、ほかは渡す', () => {
    expect(shellEnv({ KM_HOME: 'x', PATH: 'y', EMPTY: undefined })).toEqual({
      PATH: 'y',
      COLORTERM: 'truecolor',
    });
  });
});

describe('ターミナルの大きさと名前', () => {
  prop.prop([fc.integer(), fc.integer()])('使える大きさに収める', (cols, rows) => {
    const size = termSize(cols, rows);
    expect(size.cols).toBeGreaterThanOrEqual(10);
    expect(size.cols).toBeLessThanOrEqual(500);
    expect(size.rows).toBeGreaterThanOrEqual(2);
    expect(size.rows).toBeLessThanOrEqual(300);
    expect(termSize(size.cols, size.rows)).toEqual(size);
  });
  test('Windowsの版から、ビルドの番号を取り出す', () => {
    expect(winBuild('10.0.26100')).toBe(26100);
    expect(winBuild('')).toBeNull();
  });
  test('同じフォルダの2つ目からは、番号を付ける', () => {
    const names = termNames([of('n1', 'api'), of('n2', 'web'), of('n3', 'api')], 'pwsh');
    expect([...names.values()]).toEqual(['api', 'web', 'api（2）']);
  });
  test('いつもと違うシェルなら、その名前も付ける', () => {
    const terms = [of('n1', 'api'), of('n2', 'api', 'cmd'), of('n3', 'api', 'cmd')];
    expect([...termNames(terms, 'pwsh').values()]).toEqual(['api', 'api cmd', 'api cmd（2）']);
  });
});

describe('覚えている画面', () => {
  prop.prop([
    fc.array(fc.constantFrom('あ', 'x', '\r\n', '\u001B[31m', '\u001B[0m'), { maxLength: 40 }),
    fc.nat(40),
  ])('どこから見始めても、初めから見ていた画面と同じになる', async (parts, at) => {
    const { s } = screen();
    for (const p of parts.slice(0, at)) s.write(p);
    const late = watch(s);
    for (const p of parts.slice(at)) s.write(p);
    const got = await late;
    await settle(s);
    const { s: again } = screen();
    for (const e of got) if (e.kind === 'start' || e.kind === 'out') again.write(e.text);
    const textOf = async (x: TermScreen): Promise<string> => {
      const [first] = await watch(x);
      return first?.kind === 'start' ? first.text : '';
    };
    expect(await textOf(again)).toBe(await textOf(s));
  });
  test('端末への問い合わせには、画面がなくても1回だけ答える', async () => {
    const { s, replies } = screen();
    s.write('ab\u001B[6n\u001B]11;?\u001B\\');
    await settle(s);
    expect(replies).toEqual(['\u001B[1;3R', '\u001B]11;rgb:1717/1919/1e1e\u001B\\']);
  });
  test('出力が速すぎる時は待たせ、書き終わったら続けさせる', async () => {
    const { s, holds } = screen();
    for (let i = 0; i < 30; i++) s.write('x'.repeat(50_000));
    expect(holds).toEqual([true]);
    await settle(s);
    expect(holds).toEqual([true, false]);
  });
  test('閉じた後に届いた文字は、捨てる', async () => {
    const { s } = screen();
    const got = await watch(s);
    s.dispose();
    s.write('遅れた');
    expect(got).toHaveLength(1);
  });
});
