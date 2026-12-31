// ターミナルで起動できるシェルの探し方と、渡す環境変数。
import fs from 'node:fs';
import path from 'node:path';
import { run, WIN } from '../common/proc.ts';

export interface Shell {
  /** 画面に出す名前。選ぶ時の目印にも使うので、重ならない */
  name: string;
  file: string;
  args: string[];
}

/** ストアから入れたPowerShellの入口は、existsSyncではないことになる */
const isThere = (file: string): boolean =>
  fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

type Env = Readonly<Record<string, string | undefined>>;
const inWin = (...parts: string[]): string => path.win32.join(...parts);
const systemOf = (env: Env): string => inWin(env['SystemRoot'] ?? 'C:\\Windows', 'System32');

function winShells(env: Env): Shell[] {
  const system = systemOf(env);
  const programs = env['ProgramFiles'] ?? 'C:\\Program Files';
  const folders = (env['PATH'] ?? env['Path'] ?? '')
    .split(';')
    .map((d) => d.replaceAll('"', '').trim())
    .filter((d) => path.win32.isAbsolute(d));
  const local = env['LOCALAPPDATA'];
  // PATHにあるのは、Gitのフォルダの中のcmd。System32のbash.exeはWSLの入口なので、PATHからは探さない
  const gits = [
    ...folders
      .filter((d) => /[\\/]git[\\/](?:cmd|bin)[\\/]?$/i.test(d))
      .map((d) => path.win32.dirname(path.win32.resolve(d))),
    inWin(programs, 'Git'),
    ...(local === undefined ? [] : [inWin(local, 'Programs', 'Git')]),
  ];
  return [
    ...[...folders, inWin(programs, 'PowerShell', '7')].map((d) => ({
      name: 'PowerShell 7',
      file: inWin(d, 'pwsh.exe'),
      args: ['-NoLogo'],
    })),
    {
      name: 'Windows PowerShell',
      file: inWin(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: ['-NoLogo'],
    },
    { name: 'cmd', file: inWin(system, 'cmd.exe'), args: [] },
    ...gits.map((d) => ({
      name: 'Git Bash',
      file: inWin(d, 'bin', 'bash.exe'),
      args: ['--login', '-i'],
    })),
  ];
}

const otherShells = (env: Env): Shell[] =>
  [env['SHELL'] ?? '/bin/sh', '/bin/bash', '/bin/zsh', '/usr/bin/fish', '/bin/sh'].map((file) => ({
    name: path.posix.basename(file),
    file,
    args: [],
  }));

/** このPCにあるシェル。初めのものを、選ばない時に使う。同じ名前のものは、先に見つけた方だけにする */
export function findShells(
  env: Env = process.env,
  win = WIN,
  there: (file: string) => boolean = isThere,
): Shell[] {
  const names = new Set<string>();
  return (win ? winShells(env) : otherShells(env)).filter((s) => {
    if (names.has(s.name) || !there(s.file)) return false;
    names.add(s.name);
    return true;
  });
}

/** 登録の一覧から、入っているLinuxを取り出す。Docker Desktopが自分のために入れたものは除く */
export function linuxes(listed: string): string[] {
  const names = [...listed.matchAll(/^\s*DistributionName\s+REG_SZ\s+([\w.-]+)\s*$/gm)];
  return [...new Set(names.map((m) => m[1] ?? ''))].filter((n) => !n.startsWith('docker-desktop'));
}

/** WSLのLinux。wsl.exeはLinuxがなくても初めからあるので、入っているものを調べる */
export async function findLinuxes(env: Env = process.env, win = WIN): Promise<Shell[]> {
  if (!win) return [];
  const system = systemOf(env);
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss';
  const r = await run(inWin(system, 'reg.exe'), ['query', key, '/s', '/v', 'DistributionName'], {
    ms: 5000,
  });
  return linuxes(r.out.toString()).map((name) => ({
    name: `WSL: ${name}`,
    file: inWin(system, 'wsl.exe'),
    args: ['-d', name],
  }));
}

/** ターミナルを開けなかった理由。Linuxで部品をまだ作っていない時は、できることを添える */
export function whyNot(why: string, win = WIN): string {
  const missing = !win && /node-pty|pty\.node|native module/i.test(why);
  return missing
    ? 'ターミナルの部品が、まだありません。C++のコンパイラー、make、python3 を入れてから、もう一度 ./update.sh を実行してください'
    : why;
}

/** このアプリだけの設定は、渡さない */
export function shellEnv(env: Env = process.env): Record<string, string> {
  const kept = Object.entries(env).filter(
    (e): e is [string, string] => e[1] !== undefined && !e[0].startsWith('KM_'),
  );
  return { ...Object.fromEntries(kept), COLORTERM: 'truecolor' };
}
