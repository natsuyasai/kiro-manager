// プロセスの一覧と後片付け。番号は使い回されるので、番号・開始時刻・名前の3つがそろったものだけを同じとみなす。
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { asJson } from './json.ts';

export const WIN = process.platform === 'win32';
const SYSTEM = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
const LIST =
  "Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ i=$_.ProcessId; p=$_.ParentProcessId; n=$_.Name; s=$(if($_.CreationDate){[string]$_.CreationDate.ToFileTimeUtc()}else{'0'}) } } | ConvertTo-Json -Compress";
const PS_ARGS = ['-eo', 'pid=,ppid=,stat=,lstart=,comm='];

/** 大文字と小文字を区別しないWindowsでも、同じ場所かどうかを比べられる形 */
export const foldPath = (p: string): string => (WIN ? p.toLowerCase() : p);

export interface Proc {
  pid: number;
  ppid: number;
  start: string;
  name: string;
}

export interface RunResult {
  code: number | null;
  out: Buffer;
  err: Buffer;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** この時間で終わらなければ止める */
  ms?: number;
}

export async function run(cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
  return await new Promise((resolve) => {
    const p = spawn(cmd, args, {
      windowsHide: true,
      shell: false,
      cwd: o.cwd,
      env: o.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => err.push(d));
    let late: NodeJS.Timeout | undefined;
    const giveUp = (): void => {
      killTree(p.pid);
      // 止めても終わらないものを、いつまでも待たない
      late = setTimeout(() => end(-1), 1000);
    };
    const timer = o.ms === undefined ? undefined : setTimeout(giveUp, o.ms);
    const end = (code: number | null): void => {
      clearTimeout(timer);
      clearTimeout(late);
      resolve({ code, out: Buffer.concat(out), err: Buffer.concat(err) });
    };
    p.on('error', (e) => {
      err.push(Buffer.from(e.message));
      end(-1);
    });
    p.on('close', end);
  });
}

export function parseWinProcs(json: string): Proc[] {
  const v: unknown = JSON.parse(json === '' ? '[]' : json);
  return (Array.isArray(v) ? v : [v])
    .map(asJson)
    .filter((p) => typeof p['i'] === 'number')
    .map((p) => ({
      pid: Number(p['i']),
      ppid: Number(p['p']),
      start: String(p['s']),
      name: String(p['n']),
    }));
}

export function parsePs(text: string): Proc[] {
  return text
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((a) => a.length > 8 && a[2]?.startsWith('Z') === false)
    .map((a) => ({
      pid: Number(a[0]),
      ppid: Number(a[1]),
      start: a.slice(3, 8).join(' '),
      name: a.slice(8).join(' '),
    }));
}

/** 動いているものの一覧。取れなければnull */
export async function procs(): Promise<Proc[] | null> {
  const r = WIN
    ? await run(
        path.join(SYSTEM, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', LIST],
        { ms: 30_000 },
      )
    : await run('ps', PS_ARGS);
  if (r.code !== 0) return null;
  try {
    return WIN ? parseWinProcs(r.out.toString()) : parsePs(r.out.toString());
  } catch {
    return null;
  }
}

/** 番号がrootのものから生まれた、すべての子。親が先に並ぶ */
export function descendants(all: readonly Proc[], root: number, byTime: boolean = WIN): Proc[] {
  const byPid = new Map(all.map((p) => [p.pid, p]));
  const seen = new Set([root]);
  const out: Proc[] = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of all) {
      if (seen.has(p.pid) || !seen.has(p.ppid)) continue;
      const parent = byPid.get(p.ppid);
      // 親より古い子は、番号の使い回しによる別物
      if (byTime && parent !== undefined && BigInt(p.start) < BigInt(parent.start)) continue;
      seen.add(p.pid);
      out.push(p);
      grew = true;
    }
  }
  return out;
}

export const same = (a: Proc, b: Proc): boolean =>
  a.pid === b.pid && a.start === b.start && a.name === b.name;

/** 子も含めて止める */
export function killTree(pid: number | undefined): void {
  if (pid === undefined || pid === 0) return;
  if (WIN) {
    spawnSync(path.join(SYSTEM, 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      timeout: 20_000,
    });
    return;
  }
  const r = spawnSync('ps', PS_ARGS, { encoding: 'utf8' });
  for (const target of [...descendants(parsePs(r.stdout), pid).map((p) => p.pid), pid]) {
    try {
      process.kill(target, 'SIGKILL');
    } catch {
      // すでに終わっている
    }
  }
}
