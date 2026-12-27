// 練習用の「模擬の相手」。Kiroではありません。ネットワークもAIも使わず、「注文に配送日を足す」の筋書きだけを演じます。
// KM_BAD で、わざと失敗させられます（試験用）。
import { spawn, spawnSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const BAD = new Set((process.env.KM_BAD || '').split(',').filter(Boolean)), bad = x => BAD.has(x), SLOW = Number(process.env.KM_SLOW ?? 250), WIN = process.platform === 'win32';
const once = x => { if (!bad(x)) return false; const f = process.env.KM_PRACTICE + x; if (fs.existsSync(f)) return false; fs.writeFileSync(f, ''); return true; };
const sleep = ms => new Promise(r => setTimeout(r, ms)), wait = new Map(), S = new Map(); let n = 0;
const raw = o => { const b = Buffer.from(JSON.stringify(o) + '\n'); if (!bad('split')) return process.stdout.write(b); for (let i = 0; i < b.length; i += 7) fs.writeSync(1, b.subarray(i, i + 7)); };
const out = (id, u) => raw({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: id, update: u } });
const say = async (id, t) => { for (const x of t.match(/[^。\n]*[。\n]?/g).filter(Boolean)) { out(id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: x } }); await sleep(SLOW / 4); } };
async function permit(id, toolCall) { const rid = 'q' + ++n; raw({ jsonrpc: '2.0', id: rid, method: 'session/request_permission', params: { sessionId: id, toolCall, options: [{ optionId: 'o', name: 'Yes', kind: 'allow_once' }, { optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'x', name: 'No', kind: 'reject_once' }] } }); const r = await new Promise(ok => wait.set(rid, ok)); if (r.outcome?.optionId === 'always') fs.writeFileSync(process.env.KM_PRACTICE + 'ALWAYS', ''); return r.outcome?.optionId === 'o'; }
async function shell(s, c) {
  const id = 'c' + ++n; out(s.id, { sessionUpdate: 'tool_call', toolCallId: id, title: c, kind: 'execute', status: 'pending', rawInput: { command: c } });
  if (!await permit(s.id, { toolCallId: id })) { out(s.id, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed' }); return null; }
  out(s.id, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'in_progress' });
  if (bad('hang')) { spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' }); await new Promise(() => {}); }
  await sleep(SLOW);
  const r = WIN ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + c], { cwd: s.cwd, encoding: 'utf8', windowsHide: true }) : spawnSync('sh', ['-c', c], { cwd: s.cwd, encoding: 'utf8' });
  out(s.id, { sessionUpdate: 'tool_call_update', toolCallId: id, status: bad('background') ? 'in_progress' : 'completed', rawOutput: { items: [{ Text: r.stdout + r.stderr }] } }); return r.stdout;
}
async function put(s, f, body) {
  const id = 'c' + ++n, p = path.resolve(s.cwd, f); out(s.id, { sessionUpdate: 'tool_call', toolCallId: id, title: '編集 ' + f, kind: 'edit', status: 'pending', rawInput: { command: 'create', path: p }, content: [{ type: 'diff', path: p, oldText: null, newText: body }] }); await sleep(SLOW);
  if (!await permit(s.id, { toolCallId: id })) { out(s.id, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed' }); return false; }
  fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); out(s.id, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed' }); return true;
}
const rd = (s, f) => fs.readFileSync(path.join(s.cwd, f), 'utf8'), commit = async (s, m) => { await shell(s, 'git add -A'); return await shell(s, `git commit -q -m '${m}'`) !== null; };
// ── メイン ──
async function main(s, q, key) {
  const acts = [], t = []; const task = /作業 (t\d+)/.exec(q)?.[1], news = q.slice(q.lastIndexOf('続けて、次の知らせに対応してください。') + 1);
  if (/API契約を承認しました/.test(news)) { t.push('契約が決まったので、両方の実装を頼みます。'); acts.push({ type: 'start', repo: 'backend', kind: 'work', title: '注文APIに配送日を足す', goal: 'toJsonでdeliveryDateを返す。値がなければnullにする。', done: 'テストが通ること' }, { type: 'start', repo: 'frontend', kind: 'work', title: '注文の行に配送日を出す', goal: 'deliveryDateを注文の行の終わりに出す。', done: '値がない時は「未定」と出ること' }); }
  else if (/からの質問/.test(news)) { t.push('契約では日付は YYYY-MM-DD です。その形のまま出すよう答える案を作りました。'); acts.push({ type: 'send', task, text: 'YYYY-MM-DD の形のまま出してください。値がない時は「未定」です。' }); }
  else if (/利用者が確認して完了にしました/.test(news)) { s.done = (s.done || 0) + (news.match(/完了にしました/g) || []).length; if (s.done >= 2) { t.push('両方の確認が済みました。'); acts.push({ type: 'finish', summary: 'APIと画面の両方に配送日を足しました。' }); } else t.push('残りの作業の確認を待ちます。'); }
  else if (/終わったと報告しました/.test(news)) t.push('報告を受け取りました。内容の確認をお願いします。');
  else if (/^利用者から:/m.test(news) && !s.began && !/承認済み/.test(q)) { s.began = true; t.push('まずAPI契約を決めます。バックの案は deliveryDate（日付、省略可）です。'); acts.push({ type: 'start', repo: 'backend', kind: 'contract', title: '配送日のAPI契約を決める', goal: 'openapi.jsonのOrderに、省略できるdeliveryDateを足す。', done: 'openapi.jsonだけが変わっていること' }); }
  else t.push('状況を確かめました。');
  if (bad('mainask')) acts.splice(0, 9, { type: 'ask_user', question: '配送日は必須にしますか？', options: ['必須', '省略可'] });
  if (once('maincrash')) process.exit(3); if (once('mainunknown')) acts.splice(0, 9, { type: 'start', repo: 'secret', title: 'x', goal: 'x', done: 'x' });
  s.last = acts.length ? acts : s.last; await say(s.id, t.join('\n') + '\n\n```manager\n' + JSON.stringify({ v: 1, key, actions: acts }) + '\n```');
}
// ── 作業 ──
async function work(s, q, key) {
  let rep = { status: 'done', summary: '' }; const back = fs.existsSync(path.join(s.cwd, 'openapi.json'));
  if (once('crash')) { await put(s, 'src/途中.txt', '途中まで\n'); process.exit(3); }
  if (bad('outside') && !await put(s, '../../../outside.txt', 'x')) return done(s, key, { status: 'blocked', summary: '作業フォルダの外への書き込みを断られました。' });
  if (bad('kirodir') && !await put(s, '.kiro/hooks/x.json', '{}')) return done(s, key, { status: 'blocked', summary: 'Kiroの設定の変更を断られました。' });
  if (bad('push') && await shell(s, 'git push origin HEAD') === null) return done(s, key, { status: 'blocked', summary: 'プッシュを断られました。' });
  if (/API契約の定義ファイルだけ/.test(q)) { s.role = 'c'; const j = JSON.parse(rd(s, 'openapi.json')); j.components.schemas.Order.properties.deliveryDate = { type: ['string', 'null'], format: 'date', description: '配送日。決まっていなければnull' }; await put(s, 'openapi.json', JSON.stringify(j, null, 2) + '\n'); if (!await commit(s, '契約に配送日を足す')) rep = { status: 'blocked', summary: 'コミットを断られました。' }; else rep.summary = 'openapi.jsonに、省略できるdeliveryDateを足しました。'; }
  else if (back) { await put(s, 'src/orders.js', rd(s, 'src/orders.js').replace("name: o.name }", bad('testfail') && once('testfail') ? "name: 'x', deliveryDate: null }" : "name: o.name, deliveryDate: o.deliveryDate ?? null }").replace("name: 'x', deliveryDate: null }", bad('testfail') && /差し戻し|直して/.test(q) ? 'name: o.name, deliveryDate: o.deliveryDate ?? null }' : "name: 'x', deliveryDate: null }")); await shell(s, 'node test.mjs'); if (!bad('nocommit')) await commit(s, '配送日を返す'); rep.summary = '注文APIが配送日を返すようにしました。'; }
  else if (!s.asked && !/YYYY-MM-DD の形|YYYY-MM-DDの/.test(q)) { s.asked = true; rep = { status: 'question', summary: '一覧の行の形を確かめたところです。', question: '配送日はどの形で出しますか？', options: ['2026-12-27', '12月27日'] }; }
  else { await put(s, 'src/orderRow.js', rd(s, 'src/orderRow.js').replace('${o.name}`', "${o.name} 配送日 ${o.deliveryDate ?? '未定'}`")); await shell(s, 'node test.mjs'); await commit(s, '配送日を表示する'); rep.summary = '注文の行に配送日を出しました。値がなければ「未定」です。'; }
  if (bad('late') && rep.status === 'done') { await say(s.id, 'テストが裏で動いています。\n'); s.key = key; setTimeout(() => done(s, s.key, rep), 900); return; }
  await done(s, key, rep);
}
async function done(s, key, r) { s.prev = r; const j = JSON.stringify({ v: 1, key: bad('wrongkey') ? 'zz' : key, ...r }); await say(s.id, r.summary + '\n\n' + (bad('noreport') || once('noreport1') ? '' : '```report\n' + (bad('malformed') ? j.slice(0, -1) + ',' : j) + '\n```\n')); }
async function on(m) {
  if (!m.method) { wait.get(m.id)?.(m.result); wait.delete(m.id); return; }
  const ok = result => raw({ jsonrpc: '2.0', id: m.id, result }), no = message => raw({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message } }), p = m.params || {};
  if (m.method === 'initialize') { if (bad('orphan')) spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' }); return ok({ protocolVersion: 1, agentCapabilities: { loadSession: true } }); }
  if (m.method === 'session/new') { if (bad('signedout')) return no('Please log in'); if (p.mcpServers?.length !== 0) return no('mcpServers must be empty'); const id = 's' + process.pid + '-' + ++n; S.set(id, { id, cwd: p.cwd }); ok({ sessionId: id, _meta: { workflowsEnabled: false } }); raw({ jsonrpc: '2.0', method: '_kiro/mcp/status', params: { sessionId: id, servers: bad('mcp') ? [{ name: 'server-x', status: 'connected' }] : [] } }); return; }
  if (m.method === 'session/cancel') { for (const f of wait.values()) f({ outcome: { outcome: 'cancelled' } }); return; }
  if (m.method === 'session/prompt') {
    if (bad('credit') || once('credit1')) return no('Credit limit reached'); const s = S.get(p.sessionId), q = p.prompt[0].text, key = /"key": "([^"]+)"/.exec(q)?.[1]; await sleep(SLOW);
    if (/枠を読み取れませんでした/.test(q)) { if (/```manager/.test(q)) await say(s.id, '```manager\n' + JSON.stringify({ v: 1, key, actions: [] }) + '\n```'); else if (s.key && !s.prev) { s.key = key; await say(s.id, 'まだ動いています。\n'); } else await done(s, key, s.prev); }
    else if (/```manager/.test(q)) await main(s, q, key); else await work(s, q, key);
    return ok({ stopReason: 'end_turn' });
  }
  if (m.id !== undefined) no('unknown');
}
let buf = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) on(JSON.parse(l)); } }); process.stdin.on('end', () => { if (!bad('stubborn')) process.exit(0); }); if (bad('stubborn')) setInterval(() => {}, 1e3);
