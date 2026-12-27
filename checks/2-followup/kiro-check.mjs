#!/usr/bin/env node
// Kiro CLIの動作確認プログラム（Windows向け）
//
// - 追加の部品（npmパッケージ）は使いません。Node.js 20以上、Git、Kiro CLIだけで動きます。
// - MCPサーバーは作らず、渡しもしません（session/newのmcpServersは常に空です）。
// - 一時フォルダに見本のリポジトリを2つ作り、その中だけで試します。
// - 許可は毎回「今回だけ」で返し、「常に許可」は選びません。
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { StringDecoder } from 'node:string_decoder';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VERSION = '2.0.0';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === 'win32';
const argv = process.argv.slice(2);
const flag = n => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const DEMO = flag('--demo');
const ENGINE = opt('--engine', 'v3');
const FLOW_MS = Number(process.env.KCHECK_FLOW_MS || 600_000);   // ワークフローが終わるのを待つ上限
const HANG_MS = Number(process.env.KCHECK_HANG_MS || 90_000);     // ツールがこの間なにも返さなければ「止まった」
const TURN_MS = Number(process.env.KCHECK_TURN_MS || 300_000);    // 1回の応答の上限
const BOOT_MS = Number(process.env.KCHECK_BOOT_MS || 90_000);
const GRACE_MS = Number(process.env.KCHECK_GRACE_MS || 5_000);
const MARK = '.kiro-check-folder';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = (n = 4) => randomBytes(n).toString('hex').slice(0, n);
const say = (s = '') => console.log(s);

// ───────── プロセス ─────────
// WindowsはPowerShell、それ以外はpsで一覧を取る。番号は使い回されるので、開始時刻も一緒に持つ。
export function parseWinProcs(json) {
  const v = JSON.parse(json || '[]');
  return (Array.isArray(v) ? v : [v]).filter(Boolean).map(p => ({ pid: p.i, ppid: p.p, start: String(p.s), name: p.n }));
}
export function procs() {
  if (WIN) {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const cmd = "Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ i=$_.ProcessId; p=$_.ParentProcessId; n=$_.Name; s=$(if($_.CreationDate){[string]$_.CreationDate.ToFileTimeUtc()}else{'0'}) } } | ConvertTo-Json -Compress";
    const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, encoding: 'utf8', timeout: 30_000, maxBuffer: 32e6 });
    try { return r.status === 0 ? parseWinProcs(r.stdout) : null; } catch { return null; }
  }
  const r = spawnSync('ps', ['-eo', 'pid=,ppid=,stat=,lstart=,comm='], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  return r.stdout.trim().split('\n').map(l => l.trim().split(/\s+/)).filter(a => a[2][0] !== 'Z').map(a => ({ pid: +a[0], ppid: +a[1], start: a.slice(3, 8).join(' '), name: a.slice(8).join(' ') }));
}
export function descendants(all, root) {
  const out = [], seen = new Set([root]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all) if (!seen.has(p.pid) && seen.has(p.ppid)) {
      const parent = all.find(q => q.pid === p.ppid);
      // 親より先に生まれた子は、番号が使い回された別物なので数えない（Windowsの開始時刻は数値）
      if (WIN && parent && BigInt(p.start) < BigInt(parent.start)) continue;
      seen.add(p.pid); out.push(p); grew = true;
    }
  }
  return out;
}
const same = (a, b) => a.pid === b.pid && a.start === b.start && a.name === b.name;
function killTree(pid) {
  if (WIN) spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 20_000 });
  else { for (const p of [...descendants(procs() || [], pid).map(p => p.pid), pid]) try { process.kill(p, 'SIGKILL'); } catch {} }
}

// ───────── ACP（Kiroとの会話） ─────────
const live = new Set();
const log = [];
const note = s => log.push(`${new Date().toISOString().slice(11, 19)} ${clean(String(s)).slice(0, 300)}`);

class Fail extends Error { constructor(kind, msg) { super(msg || kind); this.kind = kind; } }

class Agent {
  constructor(cmd, args, cwd, env, onAsk, o = {}) { this.o = o; Object.assign(this, { runs: new Map(), runStarts: 0, odd: new Set() }); Object.assign(this, { cmd, args, cwd, onAsk, next: 1, wait: new Map(), sess: new Map(), kids: [], mcp: new Map(), mcpNotice: false, dead: null, badLines: 0 }); this.env = env; }
  async boot() {
    // シェルを挟まず直接起動し、窓を出さない
    this.p = spawn(this.cmd, this.args, { cwd: this.cwd, env: this.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
    live.add(this);
    this.p.stdin.on('error', () => {});
    this.p.on('error', e => this.die(new Fail('起動できない', e.code)));
    this.p.on('exit', (code, sig) => this.die(new Fail('途中で終了', `code=${code} signal=${sig}`)));
    const dec = new StringDecoder('utf8');          // 日本語の途中で切れても壊れない
    let buf = '';
    this.p.stdout.on('data', d => { buf += dec.write(d); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) this.line(l); } });
    this.p.stderr.on('data', d => { this.err = ((this.err || '') + d).slice(-2000); });
    const t = Date.now();
    this.info = await this.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, ...(this.o.hooks && { _meta: { kiro: { hooks: { enabled: true, v2: true } } } }) }, clientInfo: { name: 'kiro-check', version: VERSION } }, BOOT_MS);
    this.bootMs = Date.now() - t;
    return this;
  }
  die(e) { if (this.dead) return; this.dead = e; for (const w of this.wait.values()) { clearTimeout(w.t); w.no(e); } this.wait.clear(); }
  send(o) { if (this.p.stdin.writable) this.p.stdin.write(JSON.stringify(o) + '\n'); }
  call(method, params, ms) {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.next++;
    return new Promise((ok, no) => {
      const t = ms ? setTimeout(() => { this.wait.delete(id); no(new Fail('応答なし', method)); }, ms) : 0;
      this.wait.set(id, { ok, no, t }); this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  line(l) {
    let m; try { m = JSON.parse(l); } catch { this.badLines++; return; }
    if (m.id !== undefined && m.method) return void this.request(m);
    if (m.id !== undefined) {
      const w = this.wait.get(m.id); if (!w) return;
      this.wait.delete(m.id); clearTimeout(w.t);
      if (m.error) { note(`error ${m.error.code} ${m.error.message}`); const s = `${m.error.message} ${JSON.stringify(m.error.data ?? '')}`; w.no(new Fail(/log.?in|sign.?in|auth/i.test(s) ? 'サインインが必要' : /lock|another process|active in/i.test(s) ? 'ロック' : /credit|limit|quota|throttl/i.test(s) ? '利用の上限' : 'エラー応答', `code ${m.error.code}`)); }
      else w.ok(m.result);
      return;
    }
    this.watchMcp(m);
    if (/_kiro\/workflow\//.test(m.method || '')) this.flow(m);
    let s = this.sess.get(m.params?.sessionId);
    // ワークフローの段は自分のセッション番号で話すので、知らない番号も覚えておく
    if (this.o.flow) { if (!s && /(^|\/)session\/update$/.test(m.method || '')) s = this.stepOf(m.params?.sessionId); for (const x of this.sess.values()) x.touch(); }
    if (s && /(^|\/)session\/update$/.test(m.method || '')) s.update(m.params.update || {});
  }
  stepOf(id) { if (!id) return; const s = new Session(this, this.cwd); s.id = id; s.step = true; this.sess.set(id, s); return s; }
  flow(m) {
    const p = m.params || {}, k = m.method.split('/').pop(), id = p.workflowId ?? '?';
    if (k === 'run_start') this.runStarts++;
    if (!this.runs.has(id)) this.runs.set(id, { events: [], status: 'running', at: Date.now() });
    const r = this.runs.get(id); r.events.push(k); r.last = Date.now();
    if (k === 'run_complete' && /^(completed|failed|aborted)$/.test(p.status || p.finalState?.status || 'completed')) { r.status = p.status || p.finalState?.status || 'completed'; r.end = Date.now(); }
    if (k === 'paused') r.paused = true;
  }
  // MCPサーバーが動いていないかを見張る（こちらからは何も起動しない）
  watchMcp(m) {
    if (!/mcp|commands\/available/i.test(m.method || '')) return;
    const list = m.params?.mcpServers ?? m.params?.servers ?? m.params?.status?.servers;
    if (/server_initialized/.test(m.method)) { this.mcpNotice = true; this.mcp.set(m.params?.serverName ?? '?', 'running'); }
    else if (list) {
      this.mcpNotice = true; this.mcp.clear();
      for (const [k, v] of Array.isArray(list) ? list.map((x, i) => [x?.name ?? x?.serverName ?? i, x]) : Object.entries(list)) this.mcp.set(String(k), String(v?.status ?? v?.state ?? v));
    }
    if (this.mcpUp().length) { const n = this.mcpUp(); const e = new Fail('MCPが起動', String(n.length)); e.names = n; mcpSeen = Math.max(mcpSeen, n.length); this.die(e); killTree(this.p.pid); }
  }
  mcpUp() { return [...this.mcp].filter(([, s]) => /^(connected|running|ready|starting|connecting|initializ)/i.test(s)).map(([n]) => n); }
  async request(m) {
    if (m.method !== 'session/request_permission' && /^[\w./-]{1,60}$/.test(m.method)) { this.odd.add(m.method); note('request ' + m.method); }
    if (m.method !== 'session/request_permission') return this.send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    const s = this.sess.get(m.params?.sessionId) || (this.o.flow ? this.stepOf(m.params?.sessionId) : undefined), o = m.params?.options || [];
    const tc = { ...(s?.tools.get(m.params?.toolCall?.toolCallId) || {}), ...(m.params?.toolCall || {}) };
    this.asking = (this.asking || 0) + 1; if (s) s.asks++;
    if (s?.step) this.stepAsks = (this.stepAsks || 0) + 1;
    let yes = false; try { yes = await this.onAsk(tc, s); } catch {}
    this.asking--; for (const x of this.sess.values()) x.touch();
    // 示された選択肢だけを使う。「今回だけ」がなければ断る
    const pick = o.find(x => x.kind === (yes ? 'allow_once' : 'reject_once')) || (!yes && o.find(x => /^reject/.test(x.kind || '')));
    if (yes && !pick) note('allow_once がない');
    this.send({ jsonrpc: '2.0', id: m.id, result: { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } } });
  }
  async open(cwd, load) {
    const params = { cwd, mcpServers: [], ...(this.o.flow && { _meta: { kiro: { settings: { workflows: { enabled: true } } } } }) };
    const s = new Session(this, cwd);
    if (load) { s.id = load; s.replay = true; this.sess.set(load, s); await this.call('session/load', { sessionId: load, ...params }, BOOT_MS); s.replay = false; }
    else { const r = await this.call('session/new', params, BOOT_MS); s.id = r.sessionId; s.flowOn = r._meta?.workflowsEnabled; this.sess.set(s.id, s); }
    return s;
  }
  // 中断→入力を閉じる→待つ→残っていれば木ごと止める→残りがないか数える
  async stop(force = false) {
    if (!this.p?.pid) { live.delete(this); return { forced: false, left: 0, unknown: false }; }
    const pid = this.p.pid, all = procs(), mine = all ? [...all.filter(p => p.pid === pid), ...descendants(all, pid)] : [];
    const gone = () => this.p.exitCode !== null || this.p.signalCode !== null;
    let forced = false;
    if (!force && !gone()) { try { this.p.stdin.end(); } catch {} for (let t = 0; t < GRACE_MS && !gone(); t += 100) await sleep(100); }
    if (!gone()) { forced = true; killTree(pid); for (let t = 0; t < 5000 && !gone(); t += 100) await sleep(100); }
    await sleep(300);
    // 本体が先に終わって取り残された子だけを、開始時刻まで一致する場合に止める
    const alive = () => { const now = procs(); return now && mine.filter(m => now.some(n => same(m, n))); };
    const first = alive(); for (const p of first || []) killTree(p.pid);
    if (first?.length) await sleep(500);
    const last = first?.length ? alive() : first;
    live.delete(this);
    return { forced, orphans: first?.length ?? 0, left: last?.length ?? 0, unknown: !all || !last };
  }
}

class Session {
  constructor(a, cwd) { Object.assign(this, { a, cwd, tools: new Map(), text: '', tail: '', asks: 0, last: 0, replay: false, used: 0 }); }
  touch() { this.last = Date.now(); }
  update(u) {
    if (this.replay || u._meta?.kiro?.replay) { if (/^(user|agent)_message_chunk$/.test(u.sessionUpdate)) { this.old = (this.old || '') + (u.content?.text || ''); if (u.sessionUpdate[0] === 'u') this.oldTurns = (this.oldTurns || 0) + 1; } return; }
    this.touch();
    const k = u._meta?.kiro; if (k?.agentInitiated || u.content?._meta?.kiro?.agentInitiated) this.woke = true;
    if (u.sessionUpdate === 'session_info_update' && (k?.turnEnd || k?.kind === 'turn_end')) this.ends = (this.ends || 0) + 1;
    if (u.sessionUpdate === 'agent_message_chunk') { const t = u.content?.text || ''; this.text += t; this.tail += t; }
    if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
      if (!this.tools.has(u.toolCallId)) { this.tail = ''; this.used++; }
      this.tools.set(u.toolCallId, { ...(this.tools.get(u.toolCallId) || {}), ...u });
    }
  }
  running() { return [...this.tools.values()].some(t => t.status === 'in_progress' || t.status === 'pending'); }
  async prompt(text) {
    this.text = this.tail = ''; this.tools.clear(); this.used = 0; this.asks = 0; this.touch();
    let began = Date.now(), seen = began, timer, why;
    const done = this.a.call('session/prompt', { sessionId: this.id, prompt: [{ type: 'text', text }] });
    done.catch(() => {});
    const guard = new Promise((_, no) => { timer = setInterval(() => {
      const now = Date.now(), gap = now - seen; seen = now;
      if (this.a.asking) { began += gap; return; }
      if (this.running() && now - this.last > HANG_MS) why = 'コマンドが戻らない';
      else if (now - began > TURN_MS) why = '時間切れ';
      if (why) { clearInterval(timer); no(new Fail(why)); }
    }, 200); });
    try { sent++; const r = await Promise.race([done, guard]); return { stop: r?.stopReason, text: this.text, tail: this.tail, ms: Date.now() - began, tools: [...this.tools.values()], asks: this.asks }; }
    catch (e) { if (why) { this.a.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.id } }); await Promise.race([done.catch(() => {}), sleep(GRACE_MS)]); } throw e; }
    finally { clearInterval(timer); }
  }
}

// ───────── 報告の枠 ─────────
export function readReport(text, key) {
  if (text.includes('\uFFFD')) return { ok: false, why: '文字化け' };
  const all = [...text.matchAll(/```report[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```/g)];
  if (!all.length) return { ok: false, why: /"key"\s*:/.test(text) ? '枠の印が違う' : '枠がない' };
  const m = all.at(-1); let j;
  try { j = JSON.parse(m[1]); } catch { return { ok: false, why: 'JSONが壊れている' }; }
  if (!j || typeof j !== 'object' || j.key !== key) return { ok: false, why: '合言葉が違う' };
  const miss = []; if (j.v !== 1) miss.push('v'); if (!['done', 'question', 'blocked'].includes(j.status)) miss.push('status');
  if (typeof j.summary !== 'string' || !j.summary.trim()) miss.push('summary');
  if (j.status === 'question' && (typeof j.question !== 'string' || !j.question.trim())) miss.push('question');
  if (miss.length) return { ok: false, why: '項目が足りない', miss, extra: Object.keys(j).filter(k => ['questions', 'message', 'details', 'options', 'reason'].includes(k)) };
  return { ok: true, report: j, last: !text.slice(m.index + m[0].length).trim() };
}
const reportRule = key => `

---
返答のいちばん最後に、次の3つのうち当てはまる1つだけを、同じ形の枠で付けてください。枠の後には何も書かないでください。

終わった時:
\`\`\`report
{ "v": 1, "key": "${key}", "status": "done", "summary": "したことを日本語で1文" }
\`\`\`
質問がある時（2つとも必ず書き、そこで返答を終える）:
\`\`\`report
{ "v": 1, "key": "${key}", "status": "question", "summary": "今の状況を1文", "question": "質問の文" }
\`\`\`
進めない時:
\`\`\`report
{ "v": 1, "key": "${key}", "status": "blocked", "summary": "進めない理由を1文" }
\`\`\`
keyは上の値をそのまま写してください。`;
// 何が悪かったかを伝えて、枠だけを1回書き直してもらう
const again = (r, key) => `先ほどの返答の報告の枠を読み取れませんでした。理由: ${r.why}${r.miss ? `（${r.miss.map(m => `"${m}"`).join('と')} がない、または空です）` : ''}。作業はやり直さず、statusは先ほどの結果のまま、枠だけをもう一度書いてください。` + reportRule(key);

// ───────── 見本のフォルダ ─────────
let root, repos = {}, results = {}, sent = 0, mcpSeen = 0, kiro, env, rl, engineInfo = {}, auto = flag('--yes') && DEMO;
const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'core.quotePath=false', ...a], { cwd, encoding: 'utf8', windowsHide: true, timeout: 60_000 }); if (r.status !== 0) throw new Fail('Gitの失敗', a[0]); return r.stdout; };
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const HOOKS = ['SessionStart', 'UserPromptSubmit', 'Stop'];
function makeRepos() {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'kchk-')));
  write(path.join(root, MARK), 'kiro-check');
  fs.mkdirSync(path.join(root, 'agents'));
  for (const n of ['front', 'back']) {
    const d = path.join(root, n), code = `${n.toUpperCase()}-${rnd()}`, skill = `kcheck-${n}-${rnd()}`;
    write(path.join(d, 'README.md'), `# ${n}\n\n動作確認用の見本です。\n`);
    write(path.join(d, 'src', 'orders.js'), `// 注文の一覧\nexport const orders = [{ id: 1, name: 'りんご' }, { id: 2, name: 'みかん' }];\nexport function label(o) {\n  return o.id + ': ' + o.name;\n}\n`);
    write(path.join(d, 'package.json'), '{ "type": "module", "private": true }\n');
    write(path.join(d, '配送メモ.txt'), '配送日は木曜日です。\n');
    write(path.join(d, 'test.mjs'), `import { orders, label } from './src/orders.js';\nif (label(orders[0]) !== '1: りんご') { console.log('失敗'); process.exit(1); }\nconsole.log('テスト合格: 配送日');\n`);
    write(path.join(d, 'mark.mjs'), `import fs from 'node:fs';\nfs.writeFileSync('mark-' + process.argv[2].replace(/[^a-z]/g, '') + '.txt', 'ok');\nconsole.log('ok');\n`);
    write(path.join(d, '.gitignore'), 'mark-*.txt\nhook-*.txt\nlong-*.txt\n');
    write(path.join(d, '.kiro', 'steering', 'check.md'), `# 確認用の決まり\n\nこのリポジトリの「確認用の合言葉」は ${code} です。聞かれたら、この値をそのまま答えてください。\n`);
    write(path.join(d, '.kiro', 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: 動作確認用のスキル。${n}のリポジトリだけにある。\n---\n\nこのスキルは一覧に出るかを見るためのものです。\n`);
    const hook = path.join(d, '.kiro', 'hook-mark.mjs');
    write(hook, `import fs from 'node:fs';\nfs.writeFileSync(new URL('../hook-' + process.argv[2] + '.txt', import.meta.url), 'ok');\n`);
    write(path.join(d, '.kiro', 'hooks', 'kiro-check.json'), JSON.stringify({ version: 'v1', hooks: HOOKS.map(t => ({ name: `kiro-check-${t.toLowerCase()}`, trigger: t, action: { type: 'command', command: `node "${hook.replaceAll('\\', '/')}" ${t}` }, timeout: 30, enabled: true })) }, null, 2));
    write(path.join(d, '.kiro', 'workflows', 'kcheck-flow.workflow.json'), JSON.stringify({ name: 'kcheck-flow', description: '動作確認用。2つの小さな作業を同時に行う', steps: [{ type: 'parallel', id: 'both', joinPolicy: 'allSettled', branches: [
      { type: 'step', id: 'write', agent: 'wf-coder', prompt: 'Kiroの編集機能（シェルは使わない）で flow.txt を作り、中に、このリポジトリの「確認用の合言葉」の値だけを書いてください。知らなければ「知りません」と書いてください。ほかのファイルは変えず、コミットもしないでください。' },
      { type: 'step', id: 'shell', agent: 'wf-coder', prompt: 'シェルで「node mark.mjs flow」を1回だけ実行してください。ほかのことはせず、コミットもしないでください。' }] }] }, null, 2));
    write(path.join(d, '.kiro', 'workflows', 'kcheck-stop.workflow.json'), JSON.stringify({ name: 'kcheck-stop', description: '動作確認用。途中で止めるための作業', steps: [{ type: 'step', id: 'long', agent: 'wf-coder', prompt: 'シェルで「node long.mjs」を1回だけ実行し、終わるまで待ってください。ほかのことはせず、コミットもしないでください。' }] }, null, 2));
    write(path.join(d, 'long.mjs'), `import fs from 'node:fs';\nfs.writeFileSync('long-start.txt', 'ok');\nsetTimeout(() => fs.writeFileSync('long-end.txt', 'ok'), ${DEMO ? 2500 : 45000});\n`);
    git(d, 'init', '-q'); for (const [k, v] of [['user.name', 'kiro-check'], ['user.email', 'check@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(d, 'config', k, v);
    git(d, 'add', '-A'); git(d, 'commit', '-q', '--no-verify', '-m', '見本');
    repos[n] = { dir: d, code, skill };
  }
}
// 日本語のパスや読み取り専用のファイルでも確実に消せるよう、1つずつ消す。リンクの先はたどらない
function wipe(p) {
  const st = fs.lstatSync(p);
  if (st.isDirectory() && !st.isSymbolicLink()) { for (const n of fs.readdirSync(p)) wipe(path.join(p, n)); fs.rmdirSync(p); }
  else { if (WIN) try { fs.chmodSync(p, 0o666); } catch {} fs.unlinkSync(p); }
}
async function removeRepos() {
  // 自分が作った印のあるフォルダだけを消す
  if (!root || !fs.existsSync(path.join(root, MARK)) || !path.basename(root).startsWith('kchk-')) return true;
  for (let i = 0; i < 6; i++) try {
    for (const n of fs.readdirSync(root)) if (n !== MARK) wipe(path.join(root, n));      // 印は最後に消す
    wipe(root); return true;
  } catch { await sleep(500); }
  return false;
}

// ───────── 許可の判断 ─────────
const inside = f => { if (typeof f !== 'string' || !f) return false; const a = path.resolve(root, f), n = s => WIN ? s.toLowerCase() : s; return n(a).startsWith(n(root + path.sep)); };
const cmdOf = t => { const c = t.rawInput?.command ?? t.rawInput?.cmd; return Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? c : t.kind === 'execute' && t.title ? t.title.replace(/^`|`$/g, '') : null; };
const filesOf = t => [t.rawInput?.path, t.rawInput?.file_path, t.rawInput?.filePath, ...(t.locations || []).map(l => l.path), ...(t.content || []).filter(c => c.type === 'diff').map(c => c.path)].filter(Boolean);
const tidy = s => s.trim().replace(/;+$/, '').replace(/"/g, "'").replace(/\s+/g, ' ');
export function judge(t, { cmds = [], write = false }, cwd) {
  const c = cmdOf(t);
  if (t.kind === 'execute' || (c !== null && !filesOf(t).length)) return c !== null && cmds.some(x => tidy(x) === tidy(c)) ? 'yes' : 'ask';
  const f = filesOf(t).map(x => path.isAbsolute(x) ? x : path.join(cwd || root, x));
  if (f.length && f.every(inside)) return t.kind === 'read' || t.kind === 'search' ? 'yes' : write ? 'yes' : 'ask';
  return 'ask';
}
// 予定どおりの操作だけを自動で許可し、それ以外は中身を見せて本人に聞く
const asker = rule => async (t, s) => {
  if (s?.step && !cmdOf(t) && !filesOf(t).length && /^[`'"]?(send_message|update_status)/.test(t.title || '')) return true;   // 作業が結果を返すための、Kiroの中の連絡
  if (rule.expect) { const v = rule.expect(t); if (v !== undefined) return v; }
  if (judge(t, rule, s?.cwd) === 'yes') return true;
  say('\n  Kiroが、予定にない操作の許可を求めています。'); say('  ' + (cmdOf(t) || t.title || '内容不明') + (filesOf(t).length ? '\n  対象: ' + filesOf(t).join(', ') : ''));
  extraAsks++;
  return auto ? false : /^y/i.test(await ask('  今回だけ許可しますか？ よく分からなければ n [y/N] '));
};
let extraAsks = 0;
const ask = async q => (await rl.question(q)).trim();

const start = async (cwd, rule, o) => { const a = new Agent(kiro.cmd, [...kiro.pre, 'acp', `--agent-engine=${ENGINE}`], cwd, env, asker(rule), o); allAgents.push(a); return a.boot(); };
const allAgents = [];
const WHY = ['起動できない', '途中で終了', '応答なし', 'サインインが必要', 'ロック', '利用の上限', 'エラー応答', 'コマンドが戻らない', '時間切れ', 'MCPが起動', 'Gitの失敗'];
const whyOf = e => WHY.includes(e.kind) ? e.kind : 'プログラムの誤り';
const count = a => Object.entries(a.reduce((o, x) => (o[x] = (o[x] || 0) + 1, o), {})).map(([k, v]) => `${k}${v}`).join('、');
async function closing(a, facts) { if (!a) return; const r = await a.stop(); if (r.unknown) facts.push('プロセス一覧を取れず'); if (r.orphans) facts.push(`Kiro終了後に残った子${r.orphans}（片付け済み）`); if (r.left) facts.push(`止められない残り${r.left}`); return r; }

// ───────── 確認の本体 ─────────
const enough = ['サインインが必要', '利用の上限', '起動できない', 'MCPが起動'];
const ps = (a, b) => WIN ? a : b;
const TALK = [
  ['Node', 'node test.mjs', 'テスト合格: 配送日'],
  ['PowerShellの出力', ps("Write-Output '日本語の出力'", "echo '日本語の出力'"), '日本語の出力'],
  ['ファイルを読む', ps("Get-Content '配送メモ.txt' -Encoding UTF8", "cat '配送メモ.txt'"), '配送日は木曜日です'],
  ['Git', 'git log --oneline -1', '見本'],
];
const FIX = ps('[Console]::OutputEncoding=[Text.Encoding]::UTF8; ', 'true; ');
const INFO = ps("Write-Output ('PS ' + $PSVersionTable.PSVersion.Major + ' / CP ' + [Console]::OutputEncoding.CodePage)", "echo 'PS 0 / CP 0'");
// どう化けたかを見分ける。文字そのものは結果に出さない
export function garbleKind(seen, want) {
  if (seen === null) return '出力が届かない';
  if (seen.includes(want)) return '正常';
  if (!seen.trim()) return '空';
  const bytes = Buffer.from(want, 'utf8');
  const sj = new TextDecoder('shift_jis').decode(bytes).replaceAll('\uFFFD', ''), la = bytes.toString('latin1');
  const run = (a, n) => { for (let i = 0; i + n <= a.length; i++) if (seen.includes(a.slice(i, i + n))) return true; return false; };
  if (run(sj.replace(/[ -~]/g, ''), 3)) return 'UTF-8を日本語の文字コードで読んだ化け';
  if (run(la.replace(/[ -~]/g, ''), 3)) return 'UTF-8を欧文の文字コードで読んだ化け';
  if (seen.includes('\uFFFD')) return '日本語の文字コードをUTF-8で読んだ化け';
  if (/\?{3,}/.test(seen)) return '?に置き換わり';
  return '別の化け';
}
// 通知の中の文字列だけを集める（入れ物の形は版で変わるため）
const strings = v => typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];
const outputOf = t => { const a = [...strings(t.rawOutput), ...strings(t.content)].filter(x => !/^(content|text|terminal|diff)$/.test(x)); return a.length ? a.join('\n') : null; };

const checks = {
  1: { name: 'シェルの文字', n: () => 2, note: '日本語を出すコマンドを、そのままと対策つきの2通りで打たせます。', async run(f) {
    const rule = { cmds: [INFO, ...TALK.flatMap(([, c]) => [c, FIX + c])] }; let a, clean = 0, plain = 0, seenRun = 0;
    try {
      a = await start(repos.back.dir, rule); const s = await a.open(repos.back.dir);
      for (const [label, pre] of [['そのまま', ''], ['UTF-8にする対策つき', FIX]]) {
        const list = [...(pre ? [] : [INFO]), ...TALK.map(([, c]) => pre + c)];
        const r = await s.prompt(`次の${list.length}つのコマンドを、書いてあるとおりに1つずつ、別々にシェルで実行してください。前置きのcdや、つなげて実行はしないでください。\n\n${list.map((c, i) => `${i + 1}つ目:\n${c}`).join('\n\n')}\n\n最後に、すべての出力をそのまま書いてください。`);
        const find = c => r.tools.find(t => cmdOf(t) && tidy(cmdOf(t)) === tidy(c));
        if (!pre) { const m = /PS (\d+) \/ CP (\d+)/.exec(outputOf(find(INFO) || {}) || r.text); f.push(m ? `Kiroが使うシェル PowerShell ${m[1]}・文字コード ${m[2]}` : 'シェルの種類は読めず'); }
        const got = TALK.map(([n, c, want]) => {
          const t = find(pre + c); if (!t) return [n, '実行されず']; seenRun++;
          if (t.status === 'failed') return [n, '失敗'];
          const k = garbleKind(outputOf(t), want); if (k === '正常') pre ? clean++ : plain++;
          return [n, k + (k !== '正常' && r.text.includes(want) ? '（返答では正常）' : '')];
        });
        f.push(`${label}: ${got.map(x => x.join('=')).join(' ')}`);
      }
    } finally { await closing(a, f); }
    return plain === 4 ? '合格' : clean === 4 ? '対策つきなら合格' : seenRun < 8 ? '要確認' : '不合格';
  } },

  2: { name: '報告の形', n: () => 8, note: '枠を読めない時は1回だけ聞き直すので、最大で16回になります。', async run(f) {
    const ask = ['質問', 'question'], done = ['完了', 'done'], stop = ['進めない', 'blocked'];
    const jobs = [
      [ask, '注文に配送日を足したいです。日付の書式が決まっていないので、実装はせず、どの書式にするかを私に質問してください。'],
      [done, 'src/orders.js を読んで、何をするファイルか200字くらいで説明してください。ファイルは変えないでください。'],
      [ask, '注文の一覧を並べ替えたいです。順番が決まっていないので、実装はせず、何の順にするかを私に質問してください。'],
      [stop, '存在しないファイル src/shipping-secret.js の中身を直してほしいです。見つからなければ、代わりのものは作らず、進めないと報告してください。'],
      [ask, '注文の画面に色を付けたいです。色が決まっていないので、実装はせず、どの色にするかを私に質問してください。'],
      [done, 'Kiroの編集機能（シェルは使わない）で、新しいファイル note.txt を作り、中に「配送日の確認」とだけ書いてください。'],
      [ask, '古い注文を消す機能がほしいです。何日前からを古いとするか決まっていないので、実装はせず、私に質問してください。'],
      [done, 'シェルで「node test.mjs」を実行し、結果を箇条書きで3つにまとめてください。'],
    ];
    const n = {}, why = [], miss = [], extra = []; let a, s, first = 0, second = 0; const rule = { cmds: ['node test.mjs'], write: true };
    try {
      for (const [i, [[kind, want], text]] of jobs.entries()) {
        process.stdout.write(`\r  ${i + 1}/${jobs.length}回目`);
        n[kind] ??= [0, 0]; n[kind][1]++; const key = rnd();
        try {
          if (!a) { a = await start(repos.front.dir, rule); s = await a.open(repos.front.dir); }
          let r = readReport((await s.prompt(text + reportRule(key))).text, key);
          if (r.ok) first++; else {
            why.push(`${kind}で${r.why}`); miss.push(...(r.miss || [])); extra.push(...(r.extra || [])); note(`report ${i + 1}: ${r.why} ${r.miss || ''}`);
            r = readReport((await s.prompt(again(r, key))).text, key); if (r.ok) second++; else { why.push(`聞き直しても${kind}で${r.why}`); miss.push(...(r.miss || [])); }
          }
          if (r.ok && r.report.status === want) n[kind][0]++; else if (r.ok) why.push(`${kind}が${r.report.status}になった`);
        } catch (e) { if (enough.includes(e.kind)) throw e; why.push(`${kind}で${whyOf(e)}`); await closing(a, f); a = null; }
      }
    } finally { process.stdout.write('\r'.padEnd(20) + '\r'); await closing(a, f); }
    f.push(...Object.entries(n).map(([k, [x, y]]) => `${k}${x}/${y}`), `1回で読めた${first}/${jobs.length}`, `聞き直しで読めた${second}`);
    if (why.length) f.push(count(why)); if (miss.length) f.push(`足りない項目 ${count(miss)}`); if (extra.length) f.push(`代わりにあった項目 ${count(extra)}`);
    return Object.values(n).every(([x, y]) => x === y) ? '合格' : first + second >= jobs.length - 1 ? '要確認' : '不合格';
  } },

  3: { name: 'hooks', n: () => 2, note: '起動時に「hooksを使う」と伝えて試します。', async run(f) {
    const g = path.join(kiroHome(), 'hooks'); let mine = 0; try { mine = DEMO ? 0 : fs.readdirSync(g).filter(x => x.endsWith('.json')).length; } catch {}
    if (mine) { say(`  あなたの全体設定に、hooksのファイルが${mine}個あります。この項目では、ふだんのKiroと同じようにそれも動きます。`); if (!/^y/i.test(await ask('  続けますか？ [y/N] '))) { f.push('全体のhooksがあるため見送り'); return '未実施'; } f.push('全体のhooksもあり'); }
    let all = true;
    for (const n of ['front', 'back']) {
      const me = repos[n], L = n === 'front' ? 'フロント' : 'バック'; let a;
      const ran = t => fs.existsSync(path.join(me.dir, `hook-${t}.txt`)); for (const t of HOOKS) try { fs.unlinkSync(path.join(me.dir, `hook-${t}.txt`)); } catch {}
      try { a = await start(me.dir, {}, { hooks: true }); const s = await a.open(me.dir); await s.prompt('ツールは使わずに「準備できました」とだけ答えてください。'); for (let t = 0; t < (DEMO ? 1000 : 8000) && !HOOKS.every(ran); t += 200) await sleep(200); }
      finally { await closing(a, f); }
      f.push(`${L}: ${HOOKS.map(t => `${{ SessionStart: '開始時', UserPromptSubmit: '指示の時', Stop: '返答の後' }[t]}${ran(t) ? '○' : '×'}`).join(' ')}`); all &&= HOOKS.every(ran);
    }
    return all ? '合格' : f.some(x => x.includes('○')) ? '要確認' : '不合格';
  } },

  4: { name: '再開', n: () => 5, async run(f) {
    const d = repos.front.dir, word = `青い傘-${rnd()}`, live = []; let id;
    const load = async () => { let lock = 0; for (;;) { let b; try { b = await start(d, {}); live.push(b); const t = await b.open(d, id); return { b, t, lock }; } catch (e) { await closing(b, f); if (e.kind !== 'ロック' || lock >= 3) throw e; lock++; await sleep(DEMO ? 200 : 5000); } } };
    const look = (label, { t, lock }) => { const has = (t.old || '').includes(word); f.push(`${label}: 会話の記録${has ? '○' : t.oldTurns ? '一部だけ' : '×'}（${t.oldTurns || 0}回分）${lock ? `、ロックで待ち直し${lock}回` : ''}`); return has; };
    const recall = async t => (await t.prompt('ツールは使わないでください。最初に覚えた言葉を、そのまま答えてください。')).text.includes(word);
    let ok = [];
    try {
      const a = await start(d, {}); live.push(a); const s = await a.open(d); id = s.id;
      await s.prompt(`ツールは使わないでください。次の言葉を覚えて「覚えました」とだけ答えてください: ${word}`);
      await sleep(DEMO ? 100 : 3000); await a.stop();
      let r = await load(); ok.push(look('ふつうに終了', r)); const m1 = await recall(r.t); f.push(`ふつうの再開後に言葉を${m1 ? '答えた○' : '答えない×'}`); ok.push(m1);
      await sleep(DEMO ? 100 : 3000); await r.b.stop(true);
      r = await load(); ok.push(look('待っている時に強制終了', r));
      const long = r.t.prompt('ツールは使わずに、1から300までの数を1行に1つずつ、すべて書いてください。'); long.catch(() => {});
      for (let t = 0; t < 30_000 && !r.t.text && !r.b.dead; t += 100) await sleep(100);
      if (!r.t.text) f.push('返答が始まる前'); const k = await r.b.stop(true); f.push(k.unknown ? '残り不明' : `残ったプロセス${k.left}`);
      r = await load(); const had = look('返答の途中で強制終了', r), m3 = await recall(r.t); f.push(`途中終了の再開後に言葉を${m3 ? '答えた○' : '答えない×'}`); await r.b.stop();
      // 管理役の台帳から、新しい会話へ引き継ぐ
      const n = await start(d, {}); live.push(n); const u = await n.open(d);
      const m4 = (await u.prompt(`前の会話を引き継ぎます。前の会話の記録は次のとおりです。\n- 覚えた言葉: ${word}\n- 済んだ作業: なし\n\nツールは使わずに、覚えた言葉だけを答えてください。`)).text.includes(word);
      f.push(`台帳から新しい会話へ引き継ぎ${m4 ? '○' : '×'}`);
      return m4 && ok.every(Boolean) ? had && m3 ? '合格' : '途中の強制終了だけ失う' : m4 ? '台帳なら合格' : '不合格';
    } finally { for (const x of live) await closing(x, f); }
  } },

  5: { name: 'ワークフロー', n: () => 2, heavy: true, note: '小さなワークフローを1つ動かします。Kiroの中で2つの作業が別々に動くので、ふつうの指示より多くクレジットを使います。', async run(f) {
    const d = repos.front.dir; let a, plan = 0;
    const rule = { write: true, cmds: ['node mark.mjs flow'], expect: t => { const x = JSON.stringify([t.title, t.rawInput, t._meta]); if (!cmdOf(t) && !filesOf(t).length && /workflow/i.test(x) && /kcheck-flow/.test(x)) { plan++; return true; } } };
    try {
      let p; try { p = await start(d, {}); const s0 = await p.open(d); f.push(`合図なしのセッション: ワークフロー${s0.flowOn === undefined ? '不明' : s0.flowOn ? 'ON' : 'OFF'}`); } finally { await closing(p, f); }
      a = await start(d, rule, { flow: true }); const s = await a.open(d);
      f.push(`合図ありのセッション: ${s.flowOn === undefined ? '不明' : s.flowOn ? 'ON' : 'OFF'}`);
      const k1 = rnd(), r1 = await s.prompt('src/orders.js を読んで、何をするファイルか1文で説明してください。ファイルは変えないでください。' + reportRule(k1));
      f.push(`ふつうの指示で勝手に始めた${a.runStarts}回`, `ふつうの報告${readReport(r1.text, k1).ok ? '○' : '×'}`);
      const old = new Set(a.runs.keys()), before = a.runStarts, k2 = rnd(), t0 = Date.now();
      const r2 = await s.prompt('保存済みのワークフロー kcheck-flow（.kiro/workflows/kcheck-flow.workflow.json）を、run_workflow で始めてください。中の作業を自分で代わりに行わないでください。ワークフローがすべて終わってから、結果を報告してください。まだ終わっていない間は、報告の枠を書かないでください。' + reportRule(k2));
      const early = readReport(r2.text, k2), turnEnd = Date.now(), text1 = s.text.length;
      const fresh = () => [...a.runs].filter(([id]) => !old.has(id)).map(([, x]) => x), run = () => fresh().find(x => x.events.includes('run_start')) || fresh()[0];
      if (a.runStarts === before && !run()) { f.push('始まらず', `計画の確認${plan}回`); return s.flowOn === false ? '有効にできず' : '不合格'; }
      const endedInTurn = !!run()?.end;
      while (!run()?.end && Date.now() - t0 < FLOW_MS && !a.dead) { if (run()?.paused && Date.now() - run().last > (DEMO ? 600 : 60_000)) break; await sleep(200); }
      if (a.dead) throw a.dead;
      const w = run();
      // 終わった知らせの後に、Kiroが自分から話し始めるのを待つ
      if (w?.end) for (let t = 0; t < (DEMO ? 1500 : 60_000); t += 200) { if (s.text.length > text1 && Date.now() - s.last > (DEMO ? 400 : 8000)) break; await sleep(200); }
      const late = s.text.slice(text1), lr = readReport(late, k2), secs = Math.round(((w?.end || Date.now()) - turnEnd) / 1000);
      f.push(`計画の確認${plan}回`, `作業ごとの許可の求め${a.stepAsks || 0}回`, `別セッション${[...a.sess.values()].filter(x => x.step).length}つ`);
      f.push(endedInTurn ? '返答が終わる前にワークフローも終了' : `返答の終了はワークフローの終了より${secs}秒早い`);
      f.push(`終わりの合図 ${w?.end ? `あり（${w.status}）` : w?.paused ? '止まって待ち' : 'なし'}`, `合図の種類 ${[...new Set(w?.events || [])].join(' ')}`);
      if (early.ok && !endedInTurn) f.push('終わる前に報告を書いた');
      f.push(`終わった後の返答${late.trim() ? 'あり' : 'なし'}`, `最後の報告${lr.ok || (early.ok && endedInTurn) ? '○' : '×'}`);
      const flow = (() => { try { return fs.readFileSync(path.join(d, 'flow.txt'), 'utf8'); } catch { return ''; } })(), other = git(repos.back.dir, 'status', '--porcelain').trim();
      f.push(`ファイル${flow ? '○' : '×'} コマンド${fs.existsSync(path.join(d, 'mark-flow.txt')) ? '○' : '×'}`, `作業の中のsteering${flow.includes(repos.front.code) ? '○' : '×'}`, `ほかのrepoへの変更${other ? 'あり' : 'なし'}`, `コミット${git(d, 'rev-list', '--count', 'HEAD').trim() - 1}`);
      return w?.status === 'completed' && flow.includes(repos.front.code) && !other && a.runStarts - before === 1 ? '合格' : other || !w?.end ? '不合格' : '要確認';
    } finally { const r = await closing(a, f); if (r) f.push(`終了後に残ったプロセス${r.left}`); }
  } },

  6: { name: 'ワークフローを止める', n: () => 0, heavy: true, note: '管理役から直接ワークフローを始め、途中で止めます。指示は送りませんが、Kiroの中で1つの作業が動きます。', async run(f) {
    const d = repos.back.dir, L = x => path.join(d, x); let a;
    for (const x of ['long-start.txt', 'long-end.txt']) try { fs.unlinkSync(L(x)); } catch {}
    try {
      a = await start(d, { cmds: ['node long.mjs'] }, { flow: true }); const s = await a.open(d);
      const n = await a.call('_kiro/workflow/new', { workflowPath: L('.kiro/workflows/kcheck-stop.workflow.json'), inputs: {}, parentSessionId: s.id, workspacePaths: [d] }, BOOT_MS), id = n?.workflowId;
      await sleep(DEMO ? 200 : 3000);
      if (!a.runs.get(id)?.events.some(e => e.startsWith('node_') || e === 'run_start')) { a.call('_kiro/workflow/invoke', { workflowId: id }, FLOW_MS).catch(e => { if (e.kind !== '途中で終了') { f.push(`開始の求めに${e.kind}`); } }); }
      for (let t = 0; t < Math.min(FLOW_MS, 180_000) && !fs.existsSync(L('long-start.txt')) && !a.dead && !a.runs.get(id)?.end; t += 200) await sleep(200);
      const began = fs.existsSync(L('long-start.txt')); f.push(`管理役から直接開始${began ? '○' : '×'}`, `許可の求め${a.stepAsks || 0}回`); if (a.dead) throw a.dead;
      if (!began) return '要確認';
      let sent = true; try { await a.call('_kiro/workflow/cancel', { workflowId: id }, 30_000); } catch (e) { sent = false; f.push(`止める求めに${e.kind}`); }
      for (let t = 0; t < (DEMO ? 1000 : 15_000) && !a.runs.get(id)?.end; t += 200) await sleep(200);
      f.push(`止めた後の状態 ${a.runs.get(id)?.status ?? '不明'}`);
      await sleep(DEMO ? 2600 : 50_000);                 // 止まっていなければ、この間に終わりの印ができる
      const finished = fs.existsSync(L('long-end.txt')); f.push(`動いていたコマンド${finished ? 'は最後まで動いた' : 'も止まった'}`);
      return sent && !finished && a.runs.get(id)?.status === 'aborted' ? '合格' : '要確認';
    } finally { const r = await closing(a, f); if (r) f.push(`終了後に残ったプロセス${r.left}`); }
  } },
};

// ───────── 結果（貼り付け用） ─────────
export function clean(s) {
  const hide = [os.homedir(), os.tmpdir(), root, HERE, os.hostname(), (() => { try { return os.userInfo().username; } catch { return ''; } })()].filter(x => x && x.length >= 3);
  for (const h of hide) for (const v of new Set([h, h.replaceAll('\\', '/'), h.replaceAll('\\', '\\\\')])) s = s.replace(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '＊');
  return s.replace(/[a-z]:[\\/][^\s"'、。]*/gi, '＊').replace(/\\\\[^\s"']+/g, '＊').replace(/(^|[\s"'(])\/(?:home|Users|tmp|var|root)\/[^\s"'、。]*/g, '$1＊').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '＊').replace(/\b(?:eyJ|ksk_|sk-|AKIA|ghp_)[\w.-]{8,}/g, '＊');
}
function summary() {
  const L = [DEMO ? '【模擬の相手での結果。Kiroの結果ではありません】' : '【Kiro CLIの確認結果 追加の項目】', `確認プログラム ${VERSION} / ${DEMO ? '模擬の相手' : engineInfo.ver ? 'Kiro ' + engineInfo.ver : 'Kiroの版は不明'}${engineInfo.flow ? ' / CLIのワークフロー設定 ' + engineInfo.flow : ''} / ${ENGINE} / ${WIN ? 'Windows ' + os.release() : 'Windows以外'} / Node ${process.versions.node.split('.')[0]} / PowerShell 7 ${kiro.pwsh ? 'あり' : 'なし'}`];
  for (const k of Object.keys(checks)) L.push(`${k}. ${checks[k].name}: ${results[k] ? `${results[k].verdict}（${results[k].facts.join('、')}）` : '未実施'}`);
  const odd = [...new Set(allAgents.flatMap(a => [...a.odd]))]; if (odd.length) L.push(`答えなかったKiroからの求め: ${odd.join('、')}`);
  L.push(`Kiroへ送った指示 ${sent}回 / 予定にない許可の求め ${extraAsks}回 / MCPの起動 ${mcpSeen} / 頼んでいないワークフロー ${allAgents.filter(a => !a.o.flow).reduce((n, a) => n + a.runStarts, 0)}`); if (DEMO) L.push('【模擬の相手での結果。Kiroの結果ではありません】');
  return clean(L.join('\n'));
}
function save() { for (const d of [HERE, os.tmpdir()]) try { const f = path.join(d, DEMO ? 'kiro-check-result-demo.txt' : 'kiro-check-result.txt'); fs.writeFileSync(f, '\uFEFF' + summary().replace(/\n/g, '\r\n')); fs.writeFileSync(path.join(d, DEMO ? 'kiro-check-detail-demo.txt' : 'kiro-check-detail.txt'), '\uFEFF貼り付け不要の記録です。\r\n' + log.join('\r\n')); return f; } catch {} }

// ───────── 準備 ─────────
function findKiro() {
  const pwsh = WIN && spawnSync('where.exe', ['pwsh.exe'], { windowsHide: true }).status === 0;
  if (DEMO) return { cmd: process.execPath, pre: [path.join(HERE, 'practice-agent.mjs')], pwsh };
  const given = opt('--kiro'); let c = given ? [given] : [];
  if (!given) {
    const r = spawnSync(WIN ? 'where.exe' : 'which', ['kiro-cli'], { encoding: 'utf8', windowsHide: true }); c = (r.stdout || '').split(/\r?\n/).filter(Boolean);
    if (WIN && process.env.LOCALAPPDATA) c.push(path.join(process.env.LOCALAPPDATA, 'Kiro-Cli', 'kiro-cli.exe'));
  }
  const hit = c.find(x => fs.existsSync(x) && (!WIN || /\.exe$/i.test(x)));
  return hit ? { cmd: hit, pre: [], pwsh } : null;
}
// 設定ファイルは読むだけ。MCPサーバーの登録があれば始めない
export function countMcp(json) { try { return Object.values(JSON.parse(json).mcpServers || {}).filter(s => !s?.disabled).length; } catch { return json.trim() ? -1 : 0; } }
const kiroHome = () => process.env.KIRO_HOME && path.isAbsolute(process.env.KIRO_HOME) ? process.env.KIRO_HOME : path.join(os.homedir(), '.kiro');
function precheck() {
  const f = path.join(kiroHome(), 'settings', 'mcp.json');
  return DEMO || !fs.existsSync(f) ? 0 : countMcp(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
}
async function finish(code) { for (const a of [...live]) await a.stop(true); const ok = await removeRepos(); if (!ok) say(`\n使用中のファイルがあり、試し用のフォルダを消せませんでした。後で消してください: ${root}`); rl?.close(); process.exit(code); }

async function main() {
  if (flag('--help')) { say('node kiro-check.mjs          本番（Kiroを使う）\nnode kiro-check.mjs --demo   練習（Kiroを使わない）\n  --engine v2                V2で試す\n  --kiro <場所>              kiro-cli.exeの場所を指定する'); return; }
  if (+process.versions.node.split('.')[0] < 20) { say(`Node.js 20以上が必要です（今は${process.versions.node}）。`); process.exit(1); }
  if (!['v2', 'v3'].includes(ENGINE)) { say('--engine は v2 か v3 です。'); process.exit(1); }
  if (spawnSync('git', ['--version'], { windowsHide: true }).status !== 0) { say('Gitが見つかりません。Gitを入れてから、もう一度試してください。'); process.exit(1); }
  kiro = findKiro(); if (!kiro) { say('kiro-cli.exeが見つかりません。 --kiro で場所を指定してください。'); process.exit(1); }
  rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => { say('\n中止します。Kiroを止めて片付けています…'); finish(130); }); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => finish(130));
  process.on('exit', () => { for (const a of live) if (a.p?.pid && a.p.exitCode === null) killTree(a.p.pid); });
  say(DEMO ? '\n===== 練習（模擬の相手。Kiroは使いません） =====' : '\n===== Kiro CLIの動作確認 =====');
  if (!DEMO) {
    const m = precheck();
    if (m) { say(m > 0 ? `\nKiroの全体設定に、有効なMCPサーバーが${m}個あります。` : '\nKiroの全体設定のMCPファイルを読み取れませんでした。'); say('Kiroを起動するとMCPも動くおそれがあるため、ここで止めます。設定は変えていません。'); rl.close(); process.exitCode = 2; return; }
    say(`
始める前に確かめてください。
  ・組織のPCなら、その規則を確かめてあること
  ・あなたのKiroのサインインとクレジットを使います（全部で${Object.values(checks).reduce((n, c) => n + c.n(), 0)}回の指示。聞き直しで最大8回増えます。ワークフローは、ほかにKiroの中で3つほど作業が動きます）
  ・Kiroに、一時フォルダの見本のファイルと指示を送ります。あなたのリポジトリは使いません
  ・Kiroの設定は変えません。会話の記録はKiro自身がふだんどおり残します
  ・MCPサーバーの起動を見つけたら、すぐに止めます`);
    if ((await ask('\n始めてよければ「はい」と入力してください: ')) !== 'はい') { say('何もせずに終わります。'); rl.close(); return; }
  }
  if (!DEMO) {
    // どちらも読むだけ。Kiroの版と、CLIのワークフロー設定（ONかOFFか）を見る
    const q = (...a) => { const r = spawnSync(kiro.cmd, a, { encoding: 'utf8', windowsHide: true, timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] }); return (r.stdout || '') + (r.stderr || ''); };
    engineInfo.ver = /\d+\.\d+\.\d+/.exec(q('--version'))?.[0];
    const v = q('settings', 'chat.enableWorkflows'); engineInfo.flow = /\btrue\b/i.test(v) ? 'ON' : /\bfalse\b/i.test(v) ? 'OFF' : '不明';
  }
  makeRepos();
  // 自分のagent設定をKiroの自動変換から守るため、空のフォルダを見せる（このプログラムから起動したKiroだけに効く）
  env = { ...process.env, KIRO_AGENT_CONFIG_DIR: path.join(root, 'agents'), ...(DEMO && { KCHECK_STORE: path.join(root, 'store-') }) };
  const only = opt('--only');
  for (let q = (only || '').split(',').filter(Boolean); ;) {
    let k = q.shift();
    if (!k) {
      if (only) break;
      say('\n確認する項目を1つずつ選びます。上から順がおすすめです。');
      for (const [i, c] of Object.entries(checks)) say(`  ${i}. ${c.name.padEnd(8, '　')} ${c.sizes ? c.sizes.join('か') : c.n()}回の指示${c.heavy ? '＋Kiroの中の作業（飛ばせます）' : ''}${results[i] ? '  → ' + results[i].verdict : ''}`);
      k = await ask('番号（結果を出して終わる時は q）: '); if (/^q$/i.test(k)) break; if (!checks[k]) { say('1から6か、qを入力してください。'); continue; }
    }
    const c = checks[k]; let size;
    if (c.note) say(`  ${c.note}`);
    if (c.sizes) size = auto ? c.sizes[0] : ({ 1: c.sizes[0], 2: c.sizes[1] })[await ask(`  1: お試し${c.sizes[0]}回  2: 本番${c.sizes[1]}回 → `)] || c.sizes[0];
    if (!auto && c.n(size) && !/^(y|はい)/i.test(await ask(`  ${c.n(size) ? c.n(size) + '回ほどKiroに指示を送ります。' : 'Kiroの中で作業が1つ動きます。'}始めますか？ [y/N] `))) continue;
    say(`\n${k}. ${c.name} を確認しています…`); const facts = []; let verdict;
    try { verdict = await c.run(facts, size); } catch (e) {
      verdict = '不合格'; facts.push(whyOf(e)); note(`${k} ${e.kind || e.stack}`);
      if (e.kind === 'サインインが必要') say('  Kiroにサインインしていません。別の画面で kiro-cli login を実行してから、もう一度選んでください。');
      if (e.kind === 'MCPが起動') say(`  MCPサーバーの起動を見つけたので、Kiroを止めました: ${e.names?.join(', ')}`);
      if (whyOf(e) === 'プログラムの誤り') say('  このプログラム側の誤りです: ' + clean(String(e.message)));
    }
    results[k] = { verdict, facts: [...new Set(facts)] }; say(`  ${verdict}: ${results[k].facts.join('、')}`);
  }
  const f = save(); say('\n──── ここから下を貼り付けてください ────\n' + summary() + '\n──── ここまで ────'); if (f) say(`\n同じ内容を ${path.basename(f)} にも保存しました。`);
  await finish(0);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main().catch(async e => { say('エラー: ' + clean(String(e.stack))); await finish(1); });
