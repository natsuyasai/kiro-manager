// プロセスの一覧と後片付け。番号は使い回されるので、番号・開始時刻・名前の3つがそろったものだけを同じとみなす。
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
export const WIN = process.platform === 'win32';
const SYS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const LIST = "Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ i=$_.ProcessId; p=$_.ParentProcessId; n=$_.Name; s=$(if($_.CreationDate){[string]$_.CreationDate.ToFileTimeUtc()}else{'0'}) } } | ConvertTo-Json -Compress";

export function run(cmd, args, o = {}) {
  return new Promise(ok => {
    const p = spawn(cmd, args, { windowsHide: true, shell: false, ...o, stdio: [o.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    const a = [], b = []; let t;
    p.stdout.on('data', d => a.push(d)); p.stderr.on('data', d => b.push(d));
    if (o.input !== undefined) { p.stdin.on('error', () => {}); p.stdin.end(o.input); }
    if (o.ms) t = setTimeout(() => killTree(p.pid), o.ms);
    const end = code => { clearTimeout(t); ok({ code, out: Buffer.concat(a), err: Buffer.concat(b) }); };
    p.on('error', e => { b.push(Buffer.from(String(e.code || e.message))); end(-1); }); p.on('close', end);
  });
}
export function parseWinProcs(json) {
  const v = JSON.parse(json || '[]');
  return (Array.isArray(v) ? v : [v]).filter(Boolean).map(p => ({ pid: p.i, ppid: p.p, start: String(p.s), name: p.n }));
}
const parsePs = s => s.trim().split('\n').map(l => l.trim().split(/\s+/)).filter(a => a.length > 8 && a[2][0] !== 'Z').map(a => ({ pid: +a[0], ppid: +a[1], start: a.slice(3, 8).join(' '), name: a.slice(8).join(' ') }));
export async function procs() {
  const r = WIN ? await run(path.join(SYS, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', LIST], { ms: 30_000 }) : await run('ps', ['-eo', 'pid=,ppid=,stat=,lstart=,comm=']);
  if (r.code !== 0) return null;
  try { return WIN ? parseWinProcs(r.out.toString()) : parsePs(r.out.toString()); } catch { return null; }
}
export function descendants(all, root) {
  const out = [], seen = new Set([root]);
  for (let grew = true; grew;) { grew = false; for (const p of all) if (!seen.has(p.pid) && seen.has(p.ppid)) {
    const parent = all.find(q => q.pid === p.ppid);
    if (WIN && parent && BigInt(p.start) < BigInt(parent.start)) continue;      // 親より古い子は、番号の使い回しによる別物
    seen.add(p.pid); out.push(p); grew = true; } }
  return out;
}
export const same = (a, b) => a.pid === b.pid && a.start === b.start && a.name === b.name;
export function killTree(pid) {
  if (!pid) return;
  if (WIN) return void spawnSync(path.join(SYS, 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 20_000 });
  const r = spawnSync('ps', ['-eo', 'pid=,ppid=,stat=,lstart=,comm='], { encoding: 'utf8' });
  for (const p of [...descendants(parsePs(r.stdout || ''), pid).map(p => p.pid), pid]) try { process.kill(p, 'SIGKILL'); } catch {}
}
