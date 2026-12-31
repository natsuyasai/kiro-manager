// 試す場所。WindowsとLinuxの違いを、ここにまとめる。
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WIN } from '../../src/server/common/proc.ts';

/** 使い捨てのフォルダを作る。Windowsの短い名前（RUNNER~1など）は、正式な名前に直してから使う */
export const tempDir = (prefix: string): string =>
  fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), prefix));

/** シナリオに書いた、PC全体の中の場所。Windowsでは、同じ意味の場所に読み替える */
export function systemPath(p: string): string {
  if (!WIN || p.startsWith('//')) return p;
  const windows = process.env['SystemRoot'] ?? 'C:\\Windows';
  const drive = path.parse(windows).root;
  return p === '/'
    ? drive
    : path.join(p.startsWith('/etc') ? windows : drive, p.replace('/etc', ''));
}

/** PCにあるドライブ。Linuxでは、いちばん上のフォルダだけ */
export const drives = (): string[] =>
  WIN
    ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
        .split('')
        .map((d) => `${d}:\\`)
        .filter((d) => fs.existsSync(d))
    : ['/'];

const LOCK =
  "$f=[IO.File]::Open($env:KM_LOCK,'Open','Read','None'); 'ok'; [Console]::In.ReadLine()";

/** ほかのプログラムがファイルを使っていて、消せないようにする。返したものを呼ぶと、使い終わる */
export async function lock(file: string): Promise<() => Promise<void>> {
  if (!WIN) {
    try {
      execFileSync('chattr', ['+i', file], { stdio: 'ignore' });
      return async () => {
        execFileSync('chattr', ['-i', file]);
        await Promise.resolve();
      };
    } catch {
      // 管理者でない時は、その印を付けられない。フォルダに書けなくして、中のファイルを消せなくする
      const dir = path.dirname(file);
      const { mode } = fs.statSync(dir);
      fs.chmodSync(dir, 0o555);
      return async () => {
        fs.chmodSync(dir, mode);
        await Promise.resolve();
      };
    }
  }
  const p = spawn('powershell.exe', ['-NoProfile', '-Command', LOCK], {
    env: { ...process.env, KM_LOCK: file },
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  });
  await once(p.stdout, 'data');
  return async () => {
    const gone = once(p, 'exit');
    p.stdin.end('\n');
    await gone;
  };
}
