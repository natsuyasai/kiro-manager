// Kiro CLIとの会話（ACP）。MCPサーバーは渡さず、起動を見つけたらすぐ止める。
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { procs, descendants, same, killTree } from './proc.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
export class Fail extends Error { constructor(kind, msg) { super(msg || kind); this.kind = kind; } }
const BOOT = Number(process.env.KM_BOOT_MS || 90_000), GRACE = Number(process.env.KM_GRACE_MS || 5_000);

export class Agent {
  constructor(o) { Object.assign(this, { cmd: o.cmd, args: o.args, cwd: o.cwd, env: o.env, hooks: o.hooks, onAsk: o.onAsk, onFlow: o.onFlow || (() => {}), onDead: o.onDead || (() => {}) }); this.next = 1; this.wait = new Map(); this.sess = new Map(); this.mcp = new Map(); this.dead = null; }
  async boot() {
    this.p = spawn(this.cmd, this.args, { cwd: this.cwd, env: this.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
    this.p.stdin.on('error', () => {}); this.p.stderr.resume();
    this.p.on('error', e => this.die(new Fail('Kiroを起動できない', e.code))); this.p.on('exit', code => this.die(new Fail('Kiroが途中で終了した', `code=${code}`)));
    const dec = new StringDecoder('utf8'); let buf = '';
    this.p.stdout.on('data', d => { buf += dec.write(d); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) this.line(l); } });
    this.info = await this.call('initialize', { protocolVersion: 1, clientInfo: { name: 'kiro-manager', version: '1.0.0' }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, ...(this.hooks && { _meta: { kiro: { hooks: { enabled: true, v2: true } } } }) } }, BOOT);
    return this;
  }
  die(e) { if (this.dead) return; this.dead = e; for (const w of this.wait.values()) { clearTimeout(w.t); w.no(e); } this.wait.clear(); this.onDead(e); }
  send(o) { if (this.p.stdin.writable) this.p.stdin.write(JSON.stringify(o) + '\n'); }
  call(method, params, ms) {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.next++;
    return new Promise((ok, no) => { const t = ms ? setTimeout(() => { this.wait.delete(id); no(new Fail('Kiroから応答がない', method)); }, ms) : 0; this.wait.set(id, { ok, no, t }); this.send({ jsonrpc: '2.0', id, method, params }); });
  }
  line(l) {
    let m; try { m = JSON.parse(l); } catch { return; }
    if (m.id !== undefined && m.method) return void this.request(m);
    if (m.id !== undefined) {
      const w = this.wait.get(m.id); if (!w) return; this.wait.delete(m.id); clearTimeout(w.t);
      if (!m.error) return w.ok(m.result);
      const s = `${m.error.message} ${JSON.stringify(m.error.data ?? '')}`;
      return w.no(new Fail(/credit|limit|quota|throttl/i.test(s) ? '利用の上限に達した' : /log.?in|sign.?in|auth/i.test(s) ? 'Kiroのサインインが必要' : /denied by|not allowed|policy|administrator/i.test(s) ? '管理者の規則で止められた' : 'Kiroがエラーを返した', String(m.error.message).slice(0, 300)));
    }
    this.watchMcp(m);
    if (/_kiro\/workflow\//.test(m.method || '')) this.onFlow(m.method.split('/').pop());
    const s = this.sess.get(m.params?.sessionId);
    if (s && /(^|\/)session\/update$/.test(m.method || '')) s.update(m.params.update || {});
  }
  watchMcp(m) {
    if (!/mcp|commands\/available/i.test(m.method || '')) return;
    const list = m.params?.mcpServers ?? m.params?.servers ?? m.params?.status?.servers;
    if (/server_initialized/.test(m.method)) this.mcp.set(m.params?.serverName ?? '?', 'running');
    else if (list) { this.mcp.clear(); for (const [k, v] of Array.isArray(list) ? list.map((x, i) => [x?.name ?? x?.serverName ?? i, x]) : Object.entries(list)) this.mcp.set(String(k), String(v?.status ?? v?.state ?? v)); }
    const up = [...this.mcp].filter(([, s]) => /^(connected|running|ready|starting|connecting|initializ)/i.test(s)).map(([n]) => n);
    if (up.length) { this.die(new Fail('MCPサーバーの起動を見つけて止めた', up.join(', '))); killTree(this.p.pid); }
  }
  async request(m) {
    if (m.method !== 'session/request_permission') return this.send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    const s = this.sess.get(m.params?.sessionId), o = m.params?.options || [], tc = { ...(s?.tools.get(m.params?.toolCall?.toolCallId) || {}), ...(m.params?.toolCall || {}) };
    let yes = false; if (s) s.asking++;
    try { yes = await this.onAsk(tc, s) === true; } catch {} finally { if (s) { s.asking--; s.last = Date.now(); } }
    // Kiroが示した選択肢のうち「今回だけ」だけを使う。「常に許可」は選ばない。なければ断る
    const pick = o.find(x => x.kind === (yes ? 'allow_once' : 'reject_once')) || (!yes && o.find(x => /^reject/.test(x.kind || '')));
    this.send({ jsonrpc: '2.0', id: m.id, result: { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } } });
  }
  async open(cwd, on) {
    const s = new Session(this, on), r = await this.call('session/new', { cwd, mcpServers: [] }, BOOT);     // ワークフローは有効にしない
    s.id = r.sessionId; this.sess.set(s.id, s); return s;
  }
  async tree() { const all = await procs(); return all ? [...all.filter(p => p.pid === this.p.pid), ...descendants(all, this.p.pid)] : []; }
  // 入力を閉じる→待つ→残っていれば木ごと止める→取り残された子も止める
  stop() { return this.stopping ??= this.#stop(); }
  async #stop() {
    if (!this.p?.pid) return;
    const mine = await this.tree(), gone = () => this.p.exitCode !== null || this.p.signalCode !== null;
    try { this.p.stdin.end(); } catch {}
    for (let t = 0; t < GRACE && !gone(); t += 100) await sleep(100);
    if (!gone()) killTree(this.p.pid);
    const now = await procs(); for (const p of mine.filter(m => now?.some(n => same(m, n)))) killTree(p.pid);
    this.die(new Fail('停止した'));
  }
}
class Session {
  constructor(a, on = () => {}) { Object.assign(this, { a, on, tools: new Map(), text: '', asking: 0, last: 0, turn: false }); }
  update(u) {
    if (u._meta?.kiro?.replay) return;
    this.last = Date.now();
    if (u.sessionUpdate === 'agent_message_chunk') this.text += u.content?.text || '';
    if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') this.tools.set(u.toolCallId, { ...(this.tools.get(u.toolCallId) || {}), ...u });
    this.on(this.turn ? 'live' : 'late');
  }
  running() { return [...this.tools.values()].filter(t => t.status === 'in_progress' || t.status === 'pending'); }
  async prompt(text) {
    if (this.turn) throw new Fail('前の応答が続いている');
    this.text = ''; this.tools.clear(); this.turn = true; this.last = Date.now();
    try { const r = await this.a.call('session/prompt', { sessionId: this.id, prompt: [{ type: 'text', text }] }); return { stop: r?.stopReason, text: this.text, open: this.running().length }; }
    finally { this.turn = false; }
  }
  cancel() { this.a.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.id } }); }
}
