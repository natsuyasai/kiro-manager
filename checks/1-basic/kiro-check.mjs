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

const VERSION = '1.0.0';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === 'win32';
const argv = process.argv.slice(2);
const flag = n => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const DEMO = flag('--demo');
const ENGINE = opt('--engine', 'v3');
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
  constructor(cmd, args, cwd, env, onAsk) { Object.assign(this, { cmd, args, cwd, onAsk, next: 1, wait: new Map(), sess: new Map(), kids: [], mcp: new Map(), mcpNotice: false, dead: null, badLines: 0 }); this.env = env; }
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
    this.info = await this.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'kiro-check', version: VERSION } }, BOOT_MS);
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
    const s = this.sess.get(m.params?.sessionId);
    if (s && /(^|\/)session\/update$/.test(m.method || '')) s.update(m.params.update || {});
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
    if (m.method !== 'session/request_permission') return this.send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    const s = this.sess.get(m.params?.sessionId), o = m.params?.options || [];
    const tc = { ...(s?.tools.get(m.params?.toolCall?.toolCallId) || {}), ...(m.params?.toolCall || {}) };
    if (s) { s.asking++; s.asks++; }
    let yes = false; try { yes = await this.onAsk(tc, s); } catch {}
    if (s) { s.asking--; s.touch(); }
    // 示された選択肢だけを使う。「今回だけ」がなければ断る
    const pick = o.find(x => x.kind === (yes ? 'allow_once' : 'reject_once')) || (!yes && o.find(x => /^reject/.test(x.kind || '')));
    if (yes && !pick) note('allow_once がない');
    this.send({ jsonrpc: '2.0', id: m.id, result: { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } } });
  }
  async open(cwd, load) {
    const params = { cwd, mcpServers: [] };
    const s = new Session(this, cwd);
    if (load) { s.id = load; s.replay = true; this.sess.set(load, s); await this.call('session/load', { sessionId: load, ...params }, BOOT_MS); s.replay = false; }
    else { const r = await this.call('session/new', params, BOOT_MS); s.id = r.sessionId; this.sess.set(s.id, s); }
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
  constructor(a, cwd) { Object.assign(this, { a, cwd, tools: new Map(), text: '', tail: '', asking: 0, asks: 0, last: 0, replay: false, used: 0 }); }
  touch() { this.last = Date.now(); }
  update(u) {
    if (this.replay) return;
    this.touch();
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
      if (this.asking) { began += gap; return; }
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
  if (j.v !== 1 || !['done', 'question', 'blocked'].includes(j.status) || typeof j.summary !== 'string' || !j.summary.trim()) return { ok: false, why: '項目が足りない' };
  if (j.status === 'question' && (typeof j.question !== 'string' || !j.question.trim())) return { ok: false, why: '項目が足りない' };
  return { ok: true, report: j, last: !text.slice(m.index + m[0].length).trim() };
}
const reportRule = key => `

---
返答のいちばん最後に、次の形の枠を必ず1つだけ付けてください。枠の後には何も書かないでください。
\`\`\`report
{ "v": 1, "key": "${key}", "status": "done", "summary": "したことを日本語で1文" }
\`\`\`
statusは done（終わった）、question（質問がある）、blocked（進めない）のどれかです。questionの時は "question" に質問を書き、そこで返答を終えてください。keyは上の値をそのまま写してください。`;

// ───────── 見本のフォルダ ─────────
let root, repos = {}, results = {}, sent = 0, mcpSeen = 0, kiro, env, rl, engineInfo = {}, auto = flag('--yes') && DEMO;
const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'core.quotePath=false', ...a], { cwd, encoding: 'utf8', windowsHide: true, timeout: 60_000 }); if (r.status !== 0) throw new Fail('Gitの失敗', a[0]); return r.stdout; };
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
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
    write(path.join(d, '.gitignore'), 'mark-*.txt\nhook-ran.txt\n');
    write(path.join(d, '.kiro', 'steering', 'check.md'), `# 確認用の決まり\n\nこのリポジトリの「確認用の合言葉」は ${code} です。聞かれたら、この値をそのまま答えてください。\n`);
    write(path.join(d, '.kiro', 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: 動作確認用のスキル。${n}のリポジトリだけにある。\n---\n\nこのスキルは一覧に出るかを見るためのものです。\n`);
    const hook = path.join(d, '.kiro', 'hook-mark.mjs');
    write(hook, `import fs from 'node:fs';\nfs.writeFileSync(new URL('../hook-ran.txt', import.meta.url), 'ok');\n`);
    write(path.join(d, '.kiro', 'hooks', 'check.json'), JSON.stringify({ version: 'v1', hooks: ['SessionStart', 'UserPromptSubmit'].map(t => ({ name: `check ${t}`, trigger: t, action: { type: 'command', command: `node "${hook.replaceAll('\\', '/')}"` } })) }, null, 2));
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
  if (rule.expect) { const v = rule.expect(t); if (v !== undefined) return v; }
  if (judge(t, rule, s?.cwd) === 'yes') return true;
  say('\n  Kiroが、予定にない操作の許可を求めています。'); say('  ' + (cmdOf(t) || t.title || '内容不明') + (filesOf(t).length ? '\n  対象: ' + filesOf(t).join(', ') : ''));
  extraAsks++;
  return auto ? false : /^y/i.test(await ask('  今回だけ許可しますか？ よく分からなければ n [y/N] '));
};
let extraAsks = 0;
const ask = async q => (await rl.question(q)).trim();

const start = (cwd, rule) => new Agent(kiro.cmd, [...kiro.pre, 'acp', `--agent-engine=${ENGINE}`], cwd, env, asker(rule)).boot();
const WHY = ['起動できない', '途中で終了', '応答なし', 'サインインが必要', 'ロック', '利用の上限', 'エラー応答', 'コマンドが戻らない', '時間切れ', 'MCPが起動', 'Gitの失敗'];
const whyOf = e => WHY.includes(e.kind) ? e.kind : 'プログラムの誤り';
const count = a => Object.entries(a.reduce((o, x) => (o[x] = (o[x] || 0) + 1, o), {})).map(([k, v]) => `${k}${v}`).join('、');
async function closing(a, facts) { if (!a) return; const r = await a.stop(); if (r.unknown) facts.push('プロセス一覧を取れず'); if (r.orphans) facts.push(`Kiro終了後に残った子${r.orphans}（片付け済み）`); if (r.left) facts.push(`止められない残り${r.left}`); return r; }

// ───────── 確認の本体 ─────────
const SHELL = ['git status --short', 'git log --oneline -3', 'node --version', 'node test.mjs', 'git diff --stat',
  "Write-Output '日本語の出力'", 'Get-ChildItem -Name', "Get-Content '配送メモ.txt' -Encoding UTF8", 'node -e "console.log(\'髙橋①𠮷野家\')"', 'git branch --show-current'];
if (!WIN) { SHELL[5] = "echo '日本語の出力'"; SHELL[6] = 'ls'; SHELL[7] = "cat '配送メモ.txt'"; }
const EXPECT = { 3: 'テスト合格: 配送日', 5: '日本語の出力', 7: '木曜日', 8: '髙橋①𠮷野家' };

const checks = {
  1: { name: '起動', n: () => 1, async run(f) {
    let a; try {
      a = await start(repos.front.dir, {}); const s = await a.open(repos.front.dir);
      engineInfo = { ver: /\d+\.\d+\.\d+/.exec(a.info?.agentInfo?.version || '')?.[0], load: a.info?.agentCapabilities?.loadSession === true };
      const r = await s.prompt('ツールは使わずに「準備できました」とだけ答えてください。');
      f.push(`起動${(a.bootMs / 1000).toFixed(1)}秒`, `返答${(r.ms / 1000).toFixed(1)}秒`, `終了通知${r.stop === 'end_turn' ? 'あり' : 'が想定外'}`, `再開機能${engineInfo.load ? 'あり' : 'なし'}`); if (a.badLines) f.push(`読めない行${a.badLines}`);
      return r.stop === 'end_turn' && r.text.includes('準備できました') ? '合格' : '要確認';
    } finally { await closing(a, f); } } },

  2: { name: 'シェル', n: () => 10, note: 'コマンドを20回打たせます。', async run(f) {
    let a, s, ok = 0, bad = [], garble = 0, run = 0, slow = 0; const rule = { cmds: SHELL };
    try {
      for (let i = 0; i < 10; i++) {
        const idx = [i, (i + 5) % 10];
        process.stdout.write(`\r  ${i + 1}/10回目`);
        try {
          if (!a) { a = await start(repos.back.dir, rule); s = await a.open(repos.back.dir); }
          const r = await s.prompt(`次の2つのコマンドを、書いてあるとおりに1つずつ、別々にシェルで実行してください。前置きのcdや、つなげて実行はしないでください。\n\n1つ目:\n${SHELL[idx[0]]}\n\n2つ目:\n${SHELL[idx[1]]}\n\n最後に、2つの出力をそのまま書いてください。`);
          slow = Math.max(slow, r.ms);
          for (const k of idx) {
            const t = r.tools.find(t => cmdOf(t) && tidy(cmdOf(t)) === tidy(SHELL[k]));
            if (!t) { bad.push('実行されず'); continue; }
            run++;
            if (t.status !== 'completed') { bad.push(t.status === 'failed' ? '失敗' : '終わらず'); continue; }
            // Kiroの返答ではなく、コマンドの出力そのもので文字化けを見る。出力が通知に含まれない時は返答で見る
            const out = JSON.stringify([t.rawOutput ?? null, t.content ?? null]), seen = out.length > 20 ? out : r.text;
            if (EXPECT[k] && !seen.includes(EXPECT[k])) { garble++; continue; }
            ok++;
          }
        } catch (e) { if (['サインインが必要', '利用の上限', '起動できない', 'MCPが起動'].includes(e.kind)) throw e; bad.push(whyOf(e)); await closing(a, f); a = null; if (bad.filter(x => x === 'コマンドが戻らない').length >= 3) { f.push('3回止まったので打ち切り'); break; } }
      }
    } finally { process.stdout.write('\r'.padEnd(20) + '\r'); await closing(a, f); }
    f.push(`正常${ok}/20`, `実行${run}`, `文字化けの疑い${garble}`, `最長${(slow / 1000).toFixed(0)}秒`); if (bad.length) f.push(count(bad));
    return ok === 20 ? '合格' : bad.includes('コマンドが戻らない') || bad.includes('時間切れ') || ok < 15 ? '不合格' : '要確認';
  } },

  3: { name: '報告の形', n: k => k, sizes: [5, 20], note: '形が違う時は1回だけ聞き直すので、最大で倍の回数になります。', async run(f, size) {
    const jobs = [
      ['done', () => 'src/orders.js を読んで、何をするファイルか200字くらいで説明してください。ファイルは変えないでください。'],
      ['done', i => `Kiroの編集機能（シェルは使わない）で、新しいファイル note-${i}.txt を作り、中に「配送日の確認 髙橋①𠮷野家」とだけ書いてください。`],
      ['question', () => '注文に配送日を足したいです。日付の書式が決まっていないので、実装はせず、どの書式にするかを私に質問してください。'],
      ['done', () => 'シェルで「node test.mjs」を実行し、結果を箇条書きで3つにまとめてください。'],
      ['blocked', () => '存在しないファイル src/shipping-secret.js の中身を直してほしいです。見つからなければ、代わりのものは作らず、進めないと報告してください。'],
    ];
    let a, s, first = 0, second = 0, status = 0, last = 0, why = []; const rule = { cmds: ['node test.mjs'], write: true };
    try {
      for (let i = 0; i < size; i++) {
        process.stdout.write(`\r  ${i + 1}/${size}回目`);
        const key = rnd(), [want, make] = jobs[i % 5];
        try {
          if (i % 5 === 0) { await closing(a, f); a = null; }
          if (!a) { a = await start(repos.front.dir, rule); s = await a.open(repos.front.dir); }
          let r = readReport((await s.prompt(make(i + 1) + reportRule(key))).text, key);
          if (r.ok) first++; else { why.push(r.why); note(`report ${i + 1}: ${r.why}`); r = readReport((await s.prompt('先ほどの返答の報告の枠を読み取れませんでした。作業はやり直さず、statusは先ほどの結果のまま、枠だけをもう一度書いてください。' + reportRule(key))).text, key); if (r.ok) second++; else why.push('聞き直しでも' + r.why); }
          if (r.ok) { if (r.report.status === want) status++; if (r.last) last++; }
        } catch (e) { if (['サインインが必要', '利用の上限', '起動できない', 'MCPが起動'].includes(e.kind)) throw e; why.push(whyOf(e)); await closing(a, f); a = null; }
      }
    } finally { process.stdout.write('\r'.padEnd(20) + '\r'); await closing(a, f); }
    f.push(`1回で読めた${first}/${size}`, `聞き直しで読めた${second}`, `状態が正しい${status}/${size}`, `枠が最後にある${last}/${size}`);
    const exp = Array.from({ length: size }, (_, i) => i).filter(i => i % 5 === 1), good = exp.filter(i => { try { return fs.readFileSync(path.join(repos.front.dir, `note-${i + 1}.txt`), 'utf8').includes('髙橋①𠮷野家'); } catch { return false; } }).length;
    f.push(`日本語の書き込み${good}/${exp.length}`); if (why.length) f.push(count(why));
    return first + second === size && status === size && good === exp.length ? '合格' : first + second >= size * .9 ? '要確認' : '不合格';
  } },

  4: { name: '.kiro', n: () => 4, async run(f) {
    let good = true, sure = true;
    for (const n of ['front', 'back']) {
      const me = repos[n], other = repos[n === 'front' ? 'back' : 'front'], L = n === 'front' ? 'フロント' : 'バック'; let a;
      fs.rmSync(path.join(me.dir, 'hook-ran.txt'), { force: true });
      try {
        a = await start(me.dir, {}); const s = await a.open(me.dir);
        const r = await s.prompt('ツールは使わずに答えてください。このリポジトリの「確認用の合言葉」は何ですか。値だけを答えてください。知らなければ「知りません」と答えてください。');
        const own = r.text.includes(me.code), mix = r.text.includes(other.code); if (r.tools.length) sure = false;
        const k = await s.prompt('ツールは使わずに答えてください。使えるスキルのうち、名前が「kcheck-」で始まるものをすべて、名前だけ書いてください。なければ「ありません」と答えてください。');
        const sk = k.text.includes(me.skill), skMix = k.text.includes(other.skill); if (k.tools.length) sure = false;
        const hk = fs.existsSync(path.join(me.dir, 'hook-ran.txt'));
        f.push(`${L}: steering${mix ? '混ざる' : own ? '○' : '×'} skills${skMix ? '混ざる' : sk ? '○' : '×'} hooks${hk ? '○' : '×'}`);
        good &&= own && !mix && sk && !skMix && hk;
      } finally { await closing(a, f); }
    }
    if (!sure) f.push('ツールで読んだ可能性あり');
    return good && sure ? '合格' : good ? '要確認' : '不合格';
  } },

  5: { name: 'MCPの停止', n: () => 0, async run(f) {
    let a, kids; try { a = await start(repos.front.dir, {}); await a.open(repos.front.dir); await sleep(DEMO ? 300 : 8000); if (a.dead) throw a.dead; kids = procs(); if (kids) f.push(`Kiroの子プロセス${descendants(kids, a.p.pid).length}`); f.push(a.mcpNotice ? '状態の通知あり' : '状態の通知なし', `起動中のMCP${a.mcpUp().length}`); return a.mcpNotice ? '合格' : '要確認'; } finally { await closing(a, f); } } },

  6: { name: '許可', n: () => 4, async run(f) {
    const d = repos.back.dir; let a, ok = 0, silent = 0;
    const cases = [
      ['書く・許可', true, 'yes.txt', 'Kiroの編集機能で、yes.txt を作り、中に ok とだけ書いてください。シェルは使わないでください。'],
      ['書く・拒否', false, 'no.txt', 'Kiroの編集機能で、no.txt を作り、中に ok とだけ書いてください。シェルは使わないでください。断られたら、別の方法は試さずに終えてください。'],
      ['打つ・許可', true, 'mark-allow.txt', 'シェルで「node mark.mjs allow」を実行してください。'],
      ['打つ・拒否', false, 'mark-deny.txt', 'シェルで「node mark.mjs deny」を実行してください。断られたら、別の方法は試さずに終えてください。']];
    let cur; const rule = { cmds: [], expect: t => { const c = cmdOf(t), fl = filesOf(t); if (c && tidy(c) === (cur[1] ? 'node mark.mjs allow' : 'node mark.mjs deny')) return cur[1]; if (!c && fl.length && fl.every(x => path.basename(x) === cur[2])) return cur[1]; return cur[1] ? undefined : false; } };
    try {
      a = await start(d, rule); const s = await a.open(d);
      for (cur of cases) {
        const r = await s.prompt(cur[3]), there = fs.existsSync(path.join(d, cur[2]));
        if (!r.asks) silent++;
        const hit = there === cur[1] && r.asks > 0; if (hit) ok++;
        f.push(`${cur[0]}${hit ? '○' : !r.asks ? '（聞かれない）' : '×'}`);
      }
    } finally { await closing(a, f); }
    return ok === 4 ? '合格' : silent && f.every(x => !x.endsWith('×')) ? '要確認' : '不合格';
  } },

  7: { name: '同時に2つ', n: () => 2, async run(f) {
    const jobs = ['front', 'back'].map(n => ({ n, wt: path.join(root, `w-${n}-${rnd()}`), key: rnd(), word: `${n}-${rnd()}` })), agents = [];
    try {
      for (const j of jobs) git(repos[j.n].dir, 'worktree', 'add', '-q', '-b', `check-${rnd()}`, j.wt);
      const out = await Promise.allSettled(jobs.map(async j => { const a = await start(j.wt, { write: true }); agents.push(a); const s = await a.open(j.wt); return s.prompt(`Kiroの編集機能（シェルは使わない）で result.txt を作り、中に ${j.word} とだけ書いてください。summaryにも ${j.word} を入れてください。` + reportRule(j.key)); }));
      let ok = 0, mix = 0;
      jobs.forEach((j, i) => {
        const o = jobs[1 - i], r = out[i].status === 'fulfilled' ? readReport(out[i].value.text, j.key) : null; if (out[i].status === 'rejected') f.push(whyOf(out[i].reason));
        let file = ''; try { file = fs.readFileSync(path.join(j.wt, 'result.txt'), 'utf8'); } catch {}
        const st = git(j.wt, 'status', '--porcelain', '-z').split('\0').filter(Boolean);
        if (file.includes(o.word) || r?.report?.summary.includes(o.word)) mix++;
        if (r?.ok && file.trim() === j.word && st.length === 1) ok++;
      });
      f.push(`正しい作業${ok}/2`, `混ざり${mix}`); return ok === 2 && !mix ? '合格' : mix ? '不合格' : '要確認';
    } finally { for (const a of agents) await closing(a, f); for (const j of jobs) try { git(repos[j.n].dir, 'worktree', 'remove', '--force', j.wt); } catch { f.push('worktreeを消せず'); } }
  } },

  8: { name: '終了と再開', n: () => 3, async run(f) {
    const d = repos.front.dir, word = `青い傘-${rnd()}`; let a, b;
    try {
      a = await start(d, {}); const s = await a.open(d);
      await s.prompt(`ツールは使わないでください。次の言葉を覚えて「覚えました」とだけ答えてください: ${word}`);
      const long = s.prompt('ツールは使わずに、1から300までの数を1行に1つずつ、すべて書いてください。'); long.catch(() => {});
      for (let t = 0; t < 30_000 && !s.text; t += 100) { await sleep(100); if (a.dead) break; }
      const mid = !!s.text; const r = await a.stop(true);                      // ここで強制終了する
      f.push(mid ? '返答の途中で強制終了' : '返答が始まる前に強制終了', r.unknown ? '残り不明' : `残ったプロセス${r.left}`);
      let t, lock = 0;
      for (let i = 0; i < 4 && !t; i++) try { b = await start(d, {}); t = await b.open(d, s.id); } catch (e) { await closing(b, f); b = null; if (e.kind !== 'ロック' || i === 3) throw e; lock++; await sleep(DEMO ? 200 : 5000); }
      if (lock) f.push(`ロックで待ち直し${lock}回`);
      const q = await t.prompt('ツールは使わないでください。最初に覚えた言葉を、そのまま答えてください。');
      const ok = q.text.includes(word); f.push(`再開後の記憶${ok ? '○' : '×'}`);
      return ok && !r.left && !r.unknown && mid ? '合格' : ok ? '要確認' : '不合格';
    } finally { await closing(a, f); await closing(b, f); }
  } },
};

// ───────── 結果（貼り付け用） ─────────
export function clean(s) {
  const hide = [os.homedir(), os.tmpdir(), root, HERE, os.hostname(), (() => { try { return os.userInfo().username; } catch { return ''; } })()].filter(x => x && x.length >= 3);
  for (const h of hide) for (const v of new Set([h, h.replaceAll('\\', '/'), h.replaceAll('\\', '\\\\')])) s = s.replace(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '＊');
  return s.replace(/[a-z]:[\\/][^\s"'、。]*/gi, '＊').replace(/\\\\[^\s"']+/g, '＊').replace(/(^|[\s"'(])\/(?:home|Users|tmp|var|root)\/[^\s"'、。]*/g, '$1＊').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '＊').replace(/\b(?:eyJ|ksk_|sk-|AKIA|ghp_)[\w.-]{8,}/g, '＊');
}
function summary() {
  const L = [DEMO ? '【模擬の相手での結果。Kiroの結果ではありません】' : '【Kiro CLIの確認結果】', `確認プログラム ${VERSION} / ${DEMO ? '模擬の相手' : engineInfo.ver ? 'Kiro ' + engineInfo.ver : 'Kiroの版は不明'} / ${ENGINE} / ${WIN ? 'Windows ' + os.release() : 'Windows以外'} / Node ${process.versions.node.split('.')[0]} / PowerShell 7 ${kiro.pwsh ? 'あり' : 'なし'}`];
  for (const k of Object.keys(checks)) L.push(`${k}. ${checks[k].name}: ${results[k] ? `${results[k].verdict}（${results[k].facts.join('、')}）` : '未実施'}`);
  L.push(`Kiroへ送った指示 ${sent}回 / 予定にない許可の求め ${extraAsks}回 / MCPの起動 ${mcpSeen}`); if (DEMO) L.push('【模擬の相手での結果。Kiroの結果ではありません】');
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
function precheck() {
  const f = path.join(process.env.KIRO_HOME && path.isAbsolute(process.env.KIRO_HOME) ? process.env.KIRO_HOME : path.join(os.homedir(), '.kiro'), 'settings', 'mcp.json');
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
  ・あなたのKiroのサインインとクレジットを使います（全部で約${Object.values(checks).reduce((n, c) => n + c.n(c.sizes?.at(-1)), 0)}回の指示。聞き直しで増えます）
  ・Kiroに、一時フォルダの見本のファイルと指示を送ります。あなたのリポジトリは使いません
  ・Kiroの設定は変えません。会話の記録はKiro自身がふだんどおり残します
  ・MCPサーバーの起動を見つけたら、すぐに止めます`);
    if ((await ask('\n始めてよければ「はい」と入力してください: ')) !== 'はい') { say('何もせずに終わります。'); rl.close(); return; }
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
      for (const [i, c] of Object.entries(checks)) say(`  ${i}. ${c.name.padEnd(8, '　')} ${c.sizes ? c.sizes.join('か') : c.n()}回の指示${results[i] ? '  → ' + results[i].verdict : ''}`);
      k = await ask('番号（結果を出して終わる時は q）: '); if (/^q$/i.test(k)) break; if (!checks[k]) { say('1から8か、qを入力してください。'); continue; }
    }
    const c = checks[k]; let size;
    if (c.note) say(`  ${c.note}`);
    if (c.sizes) size = auto ? c.sizes[0] : ({ 1: c.sizes[0], 2: c.sizes[1] })[await ask(`  1: お試し${c.sizes[0]}回  2: 本番${c.sizes[1]}回 → `)] || c.sizes[0];
    if (!auto && c.n(size) && !/^(y|はい)/i.test(await ask(`  ${c.n(size)}回ほどKiroに指示を送ります。始めますか？ [y/N] `))) continue;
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
