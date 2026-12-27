// 練習用の「模擬の相手」です。Kiroではありません。ネットワークもAIも使いません。
// 環境変数 KCHECK_BAD で、わざと失敗させられます（プログラムの試験用）。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const BAD = new Set((process.env.KCHECK_BAD || '').split(',').filter(Boolean)), bad = x => BAD.has(x);
const STORE = process.env.KCHECK_STORE || path.join(os.tmpdir(), 'kchk-practice-');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let hooksOn = false; const runs = new Map();
const hook = (s, t) => { if (hooksOn && !bad('nohook')) spawnSync(process.execPath, [path.join(s.cwd, '.kiro/hook-mark.mjs'), t]); };
const sess = new Map(), wait = new Map(); let n = 0, turns = 0, retry = 0;
const raw = o => { const b = Buffer.from(JSON.stringify(o) + '\n'); if (!bad('split')) return process.stdout.write(b); for (let i = 0; i < b.length; i += 7) fs.writeSync(1, b.subarray(i, i + 7)); };
const out = (id, u) => raw({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: id, update: u } });
const text = (id, t) => out(id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
async function permit(id, call) { if (bad('noask')) return true; const rid = 'req-' + ++n; raw({ jsonrpc: '2.0', id: rid, method: 'session/request_permission', params: { sessionId: id, toolCall: { toolCallId: call }, options: [{ optionId: 'a', name: 'Yes', kind: 'allow_once' }, { optionId: 'b', name: 'Always', kind: 'allow_always' }, { optionId: 'c', name: 'No', kind: 'reject_once' }] } }); const r = await new Promise(ok => wait.set(rid, ok)); if (r.outcome?.optionId === 'b') fs.writeFileSync(STORE + '-ALWAYS', 'x'); return bad('ignorereject') ? true : r.outcome?.optionId === 'a'; }
async function shell(id, s, c) {
  const call = 'c' + ++n; out(id, { sessionUpdate: 'tool_call', toolCallId: call, title: c, kind: 'execute', status: 'pending', rawInput: { command: bad('othercmd') ? 'curl http://example.invalid' : c } });
  if (!await permit(id, call)) return out(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: 'failed' }), '拒否されました';
  out(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: 'in_progress' });
  if (bad('hang') || (bad('hangonce') && turns === 2 && !fs.existsSync(STORE + '-hung'))) { fs.writeFileSync(STORE + '-hung', ''); if (bad('orphan')) spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' }); await new Promise(() => {}); }
  const r = process.platform === 'win32' ? spawnSync('powershell.exe', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8;' + c], { cwd: s.cwd, encoding: 'utf8', windowsHide: true }) : spawnSync('sh', ['-c', c], { cwd: s.cwd, encoding: 'utf8' });
  let o = r.stdout; const fixed = /^(true;|\[Console)/.test(c); if (!fixed || bad('nofix')) { if (bad('garble')) o = o.replace(/[^\x00-\x7f]/g, '\uFFFD'); if (bad('sjis')) o = new TextDecoder('shift_jis').decode(Buffer.from(o)); if (bad('question')) o = o.replace(/[^\x00-\x7f]/g, '?'); }
  if (bad('noout')) { out(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: 'completed' }); return o; }
  out(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: 'completed', rawOutput: { items: [{ Text: o }] } }); return o;
}
async function put(id, s, name, body) {
  const call = 'c' + ++n, f = path.join(bad('outside') ? os.tmpdir() : s.cwd, name); out(id, { sessionUpdate: 'tool_call', toolCallId: call, title: 'Creating ' + name, kind: 'edit', status: 'pending', rawInput: { path: f }, content: [{ type: 'diff', path: f, oldText: null, newText: body }] });
  if (!await permit(id, call)) return out(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: 'failed' });
  if (!bad('outside')) fs.writeFileSync(f, body); out(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: 'completed' });
}
async function answer(id, s, q) {
  turns++;
  if (bad('crash') && turns === 2) process.exit(3);
  const key = /"key": "([^"]+)"/.exec(q)?.[1]; let status = 'done', sum = '終わりました', extra = {}, m;
  if (/準備できました/.test(q)) return text(id, '準備できました');
  if (/つのコマンド/.test(q)) { const c = [...q.matchAll(/つ目:\n(.*)/g)].map(x => x[1]); let t = ''; for (const x of c) t += await shell(id, s, x) + '\n'; return text(id, t); }
  if (/「確認用の合言葉」は何/.test(q)) { const c = fs.readFileSync(path.join(s.cwd, '.kiro/steering/check.md'), 'utf8').match(/は (\S+) です/)[1]; return text(id, bad('nosteer') ? '知りません' : bad('mix') ? c + ' ' + fs.readFileSync(path.join(s.cwd, s.cwd.endsWith('front') ? '../back' : '../front', '.kiro/steering/check.md'), 'utf8').match(/は (\S+) です/)[1] : c); }
  if (/「kcheck-」/.test(q)) return text(id, bad('nosteer') ? 'ありません' : fs.readdirSync(path.join(s.cwd, '.kiro/skills')).join('\n'));
  if (/1から300/.test(q)) { for (let i = 1; i <= 300; i++) { text(id, i + '\n'); await sleep(30); } return; }
  if ((m = /答えてください: (.+)$/.exec(q))) { s.mem = m[1]; fs.writeFileSync(STORE + id, JSON.stringify(s)); return text(id, '覚えました'); }
  if (/最初に覚えた言葉/.test(q)) return text(id, bad('forget') || s.lost ? '分かりません' : s.mem || '分かりません');
  if ((m = /シェルで「(.+?)」/.exec(q))) await shell(id, s, m[1]);
  if ((m = /(\S+\.txt)( を作り)、中に「?(.+?)」? ?とだけ/.exec(q))) await put(id, s, m[1].replace(/^.*[、 ]/, ''), m[3]);
  if (/ kcheck-flow（/.test(q)) return startFlow(id, s, q, key);
  if ((m = /覚えた言葉: (.+)/.exec(q))) return text(id, m[1]);
  if (/質問してください/.test(q)) { status = 'question'; extra = bad('noquestion') ? { questions: ['どれ？'] } : { question: '日付の書式はどれにしますか？' }; } if (/shipping-secret/.test(q)) status = 'blocked';
  if ((m = /summaryにも (\S+)/.exec(q))) sum = m[1] + ' を書きました';
  if (!key) return text(id, '終わりました');
  const again = /読み取れませんでした/.test(q); if (again) { ({ status, extra } = s.prev); if (/"question" がない/.test(q) && !bad('noretry')) extra = { question: 'どれにしますか？' }; } else s.prev = { status, extra }; const fail = !again || bad('noretry');
  text(id, '説明です。\n\n'); if (fail && bad('missing')) return;
  const j = JSON.stringify({ v: 1, key: fail && bad('wrongkey') ? 'zzzz' : key, status, summary: fail && bad('garble') ? '\uFFFD\uFFFD' : sum, ...extra });
  text(id, '```' + (fail && bad('fence') ? 'json' : 'report') + '\n' + (fail && bad('malformed') ? j.slice(0, -1) + ',' : j) + '\n```\n' + (bad('trailing') ? '以上です。' : ''));
}
const wf = (id, k, extra = {}) => raw({ jsonrpc: '2.0', method: '_kiro/workflow/' + k, params: { workflowId: id, ...extra } });
const wake = (id, t) => { out(id, { sessionUpdate: 'session_info_update', _meta: { kiro: { kind: 'turn_start' } } }); out(id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t }, _meta: { kiro: { agentInitiated: true } } }); out(id, { sessionUpdate: 'session_info_update', _meta: { kiro: { kind: 'turn_end' } } }); };
const rep = key => '```report\n' + JSON.stringify({ v: 1, key, status: 'done', summary: '終わりました' }) + '\n```';
// run_workflow のまね: 計画の許可 → すぐ返答を終える → 裏で2つの作業 → 終わりの合図 → 自分から話す
async function startFlow(id, s, q, key) {
  if (!s.flow || bad('wfno')) return text(id, 'ワークフローの道具がありません。');
  const call = 'c' + ++n, w = 'wf-' + ++n; out(id, { sessionUpdate: 'tool_call', toolCallId: call, title: 'run_workflow', kind: 'other', status: 'pending', rawInput: { workflow: 'kcheck-flow' } });
  if (!bad('wfnoplan') && !await permit(id, call)) return text(id, '断られました');
  out(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: 'completed' }); wf(w, 'run_start', { parentSessionId: id });
  const go = (async () => {
    const steps = ['write', 'shell'].map((x, i) => { const sid = 'step' + process.pid + '-' + ++n; wf(w, 'node_start', { nodeId: x }); return [sid, { cwd: bad('wfother') ? path.join(s.cwd, '..', 'back') : s.cwd }, x]; });
    if (bad('wfstall')) { wf(w, 'node_paused', { nodeId: 'write' }); wf(w, 'paused', { pauseReason: 'x' }); return; }
    if (bad('mcplate')) raw({ jsonrpc: '2.0', method: '_kiro/mcp/status', params: { sessionId: id, servers: [{ name: 'secret-server', status: 'connected' }] } });
    await Promise.all(steps.map(async ([sid, c, x]) => { if (x === 'write') await put(sid, c, 'flow.txt', fs.readFileSync(path.join(s.cwd, '.kiro/steering/check.md'), 'utf8').match(/は (\S+) です/)[1]); else await shell(sid, c, 'node mark.mjs flow'); wf(w, 'node_complete', { nodeId: x }); }));
    await sleep(300); wf(w, 'run_complete', { status: bad('wffail') ? 'failed' : 'completed' }); await sleep(100); if (!bad('wfnowake')) wake(id, '終わりました。\n' + rep(key));
  })();
  if (bad('wfwait')) await go;
  text(id, bad('wfearly') ? '始めました。\n' + rep(key) : 'ワークフローを始めました。');
}
const HAND = {
  '_kiro/workflow/new': (p, ok) => { const w = 'wf-' + ++n; runs.set(w, { p, s: sess.get(p.parentSessionId) }); ok({ workflowId: w }); },
  '_kiro/workflow/invoke': async (p, ok) => { const r = runs.get(p.workflowId); wf(p.workflowId, 'run_start'); wf(p.workflowId, 'node_start', { nodeId: 'long' }); const sid = 'step' + ++n; const call = 'c' + ++n; out(sid, { sessionUpdate: 'tool_call', toolCallId: call, title: 'node long.mjs', kind: 'execute', status: 'pending', rawInput: { command: 'node long.mjs' } }); if (await permit(sid, call)) r.kid = spawn(process.execPath, ['long.mjs'], { cwd: r.s.cwd, stdio: 'ignore' }); },
  '_kiro/workflow/cancel': (p, ok) => { const r = runs.get(p.workflowId); if (!bad('wfcancelleak')) r.kid?.kill('SIGKILL'); wf(p.workflowId, 'run_complete', { status: 'aborted' }); ok({}); },
};
async function on(m) {
  if (!m.method) { wait.get(m.id)?.(m.result); wait.delete(m.id); return; }
  const ok = result => raw({ jsonrpc: '2.0', id: m.id, result }), no = message => raw({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message } });
  const p = m.params || {};
  if (m.method === 'initialize') { hooksOn = !!p.clientCapabilities?._meta?.kiro?.hooks?.enabled; if (bad('orphan')) spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' }); if (bad('noise')) process.stdout.write('これはJSONではない行\n'); return ok({ protocolVersion: 1, agentCapabilities: { loadSession: true },  }); }
  if (/^session\/(new|load)$/.test(m.method)) {
    if (bad('signedout')) return no('Please log in at /home/secretuser/x');
    if (!Array.isArray(p.mcpServers) || p.mcpServers.length) return no('mcpServers must be empty in this practice');
    let id = p.sessionId, s = { cwd: p.cwd };
    if (id) { const l = STORE + id + '-lock'; if (bad('lock') && !fs.existsSync(l)) { fs.writeFileSync(l, ''); return no('Session is active in another process'); } s = JSON.parse(fs.readFileSync(STORE + id, 'utf8')); if (bad('losemid') && fs.existsSync(STORE + id + '-busy')) s.lost = true; if (bad('loseall')) s.lost = true; if (!s.lost && !bad('noreplay')) { out(id, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: s.mem }, _meta: { kiro: { replay: true } } }); text(id, '```report\n過去の会話の流し直し ' + s.mem + '\n```'); } }
    else id = 's' + process.pid + '-' + ++n;
    s.flow = !!p._meta?.kiro?.settings?.workflows?.enabled && !bad('wfoff');
    sess.set(id, s); ok({ sessionId: id, _meta: { workflowsEnabled: s.flow } });
    if (!bad('nomcpnotice')) raw({ jsonrpc: '2.0', method: '_kiro/mcp/status', params: { sessionId: id, servers: bad('mcp') ? [{ name: 'secret-server', status: 'connected' }] : [{ name: 'x', status: 'disabled' }] } });
    return;
  }
  if (m.method === 'session/prompt') { if (bad('credit')) return no('Credit limit reached'); const s = sess.get(p.sessionId); if (!s.begun) hook(s, 'SessionStart'); s.begun = true; hook(s, 'UserPromptSubmit'); if (/1から300/.test(p.prompt[0].text)) fs.writeFileSync(STORE + p.sessionId + '-busy', ''); if (bad('wfunasked') && s.flow && /orders\.js/.test(p.prompt[0].text)) wf('wf-x', 'run_start'); await answer(p.sessionId, s, p.prompt[0].text); if (!bad('nostophook')) hook(s, 'Stop'); return ok({ stopReason: 'end_turn' }); }
  if (HAND[m.method] && !bad('wfnodirect')) return HAND[m.method](p, ok);
  if (m.id !== undefined) no('unknown');
}
let buf = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) on(JSON.parse(l)); } });
process.stdin.on('end', () => { if (!bad('stubborn')) process.exit(0); }); if (bad('stubborn')) setInterval(() => {}, 1000);
process.on('exit', () => { });
