// ターミナルで起動するシェルの決め方と、渡す環境変数。
import fs from 'node:fs';
import path from 'node:path';
import { WIN } from '../common/proc.ts';

export interface Shell {
  /** 画面に出す名前 */
  name: string;
  file: string;
  args: string[];
}

/** ストアから入れたPowerShellの入口は、existsSyncではないことになる */
const isThere = (file: string): boolean =>
  fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

type Env = Readonly<Record<string, string | undefined>>;

function winShells(env: Env): Shell[] {
  const system = path.win32.join(env['SystemRoot'] ?? 'C:\\Windows', 'System32');
  const newer = [
    ...(env['PATH'] ?? env['Path'] ?? '').split(';'),
    path.win32.join(env['ProgramFiles'] ?? 'C:\\Program Files', 'PowerShell', '7'),
  ]
    .map((d) => d.replaceAll('"', '').trim())
    .filter((d) => path.win32.isAbsolute(d))
    .map((d) => path.win32.join(d, 'pwsh.exe'));
  const old = path.win32.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return [
    ...newer.map((file) => ({ name: 'PowerShell 7', file, args: ['-NoLogo'] })),
    { name: 'Windows PowerShell', file: old, args: ['-NoLogo'] },
    { name: 'cmd', file: path.win32.join(system, 'cmd.exe'), args: [] },
  ];
}

/** 使うシェル。PowerShell 7があればそれを、なければWindowsに初めから入っているものを使う */
export function findShell(
  env: Env = process.env,
  win = WIN,
  there: (file: string) => boolean = isThere,
): Shell | null {
  const file = env['SHELL'] ?? '/bin/sh';
  const all = win ? winShells(env) : [{ name: path.basename(file), file, args: [] }];
  return all.find((s) => there(s.file)) ?? null;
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
