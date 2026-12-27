import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as K from './kiro-check.mjs';
let bad = 0; const is = (n, c, x = '') => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + n + (c ? '' : '  ' + x)); };
// 部品
const w = K.parseWinProcs('[{"i":10,"p":1,"n":"kiro-cli.exe","s":"133800000000000001"},{"i":11,"p":10,"n":"pwsh.exe","s":"133800000000000002"},{"i":12,"p":10,"n":"old.exe","s":"100"}]');
is('Windows一覧の読み取り', w.length === 3 && w[0].start === '133800000000000001'); is('1件だけの一覧', K.parseWinProcs('{"i":1,"p":0,"n":"a","s":"1"}').length === 1);
is('子の一覧', K.descendants(w, 10).some(p => p.pid === 11));
is('MCP設定の数', K.countMcp('{"mcpServers":{"a":{},"b":{"disabled":true}}}') === 1 && K.countMcp('{"mcpServers":{}}') === 0 && K.countMcp('// x\n{') === -1);
const c = K.clean(`C:\\Users\\山田 太郎\\x C:\\work\\repo\\a.js \\\\srv\\share D:/a/b me@example.invalid /home/bob/x ${os.homedir()} eyJabcdefghijkl`);
is('伏せ字', !/work|srv|example|bob|eyJ|a\.js/.test(c), c);
const rep = (o, k = 'k') => K.readReport('前\n```report\n' + JSON.stringify(o) + '\n```\n', k);
is('枠の検査', rep({ v: 1, key: 'k', status: 'done', summary: 'x' }).ok && !rep({ v: 1, key: 'k', status: 'question', summary: 'x' }).ok && !rep({ v: 2, key: 'k', status: 'done', summary: 'x' }).ok && !rep([]).ok);
is('CRLFの枠', K.readReport('```report\r\n{"v":1,"key":"k","status":"done","summary":"x"}\r\n```', 'k').ok);
is('許可: 別コマンドは聞く', K.judge({ kind: 'execute', rawInput: { command: 'git status; del x' } }, { cmds: ['git status'] }) === 'ask' && K.judge({ kind: 'execute', rawInput: { command: 'git  status' } }, { cmds: ['git status'] }) === 'yes');
// 通し
const T = [
  ['split', '1,2,3,6,7', { 1: '合格', 2: '合格', 3: '合格', 6: '合格', 7: '合格' }],
  ['noise,trailing,orphan', '1,3', { 1: '合格', 3: '合格' }, /残った子1（片付け済み）/],
  ['missing', '3', { 3: '合格' }, /聞き直しで読めた5.*枠がない5/], ['malformed', '3', { 3: '合格' }, /JSONが壊れている5/], ['wrongkey', '3', { 3: '合格' }, /合言葉が違う5/], ['fence', '3', { 3: '合格' }, /枠の印が違う5/],
  ['missing,noretry', '3', { 3: '不合格' }, /聞き直しでも/], ['garble', '2,3', { 2: '不合格', 3: '合格' }, /文字化け/],
  ['hang,orphan', '2', { 2: '不合格' }, /3回止まった/], ['hangonce', '2', { 2: '不合格' }, /コマンドが戻らない1/], ['crash', '3', { 3: '不合格' }, /途中で終了/],
  ['nosteer', '4', { 4: '不合格' }], ['mix', '4', { 4: '不合格' }, /混ざる/], ['nohook', '4', { 4: '不合格' }, /hooks×/],
  ['mcp', '1,5', { 1: '不合格', 5: '不合格' }, /MCPの起動 1/], ['nomcpnotice', '5', { 5: '要確認' }],
  ['ignorereject', '6', { 6: '不合格' }], ['noask', '6', { 6: '要確認' }, /聞かれない/], ['othercmd', '2', { 2: '不合格' }, /予定にない許可の求め 20回/], ['outside', '7', { 7: '要確認' }, /許可の求め 2回/],
  ['forget', '8', { 8: '不合格' }], ['lock', '8', { 8: '合格' }, /待ち直し1回/], ['stubborn,orphan', '1,8', { 1: '合格', 8: '合格' }], ['signedout', '1', { 1: '不合格' }, /サインインが必要/], ['credit', '2', { 2: '不合格' }, /利用の上限/],
];
const run = (args, env, input) => new Promise(ok => { const p = spawn(process.execPath, ['kiro-check.mjs', ...args], { env: { ...process.env, KCHECK_HANG_MS: '1500', KCHECK_TURN_MS: '15000', KCHECK_GRACE_MS: '700', ...env } }); let o = ''; p.stdout.on('data', d => { o += d; for (const [q, a] of input || []) if (o.includes(q) && !input.done?.has(q)) { (input.done ??= new Set()).add(q); p.stdin.write(a + '\n'); } }); p.stderr.on('data', d => o += d); p.on('exit', code => ok({ o, code })); });
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-'));
const out = await Promise.all(T.map(async ([b, only, want, re], i) => { const tmp = path.join(base, String(i)); fs.mkdirSync(tmp); const r = await run(['--demo', '--yes', '--only', only], { KCHECK_BAD: b, TMPDIR: tmp, KT: base }); return [b, want, re, r, fs.readdirSync(tmp)]; }));
for (const [b, want, re, r, left] of out) {
  const s = r.o.split('貼り付けて')[1] || ''; const okv = Object.entries(want).every(([k, v]) => new RegExp(`^${k}\\. [^:]+: ${v}（`, 'm').test(s));
  is(`場合「${b}」`, okv && (!re || re.test(s)) && !left.length && !/secret/.test(s) && (s.match(/模擬の相手での結果/g) || []).length === 2 && !/止められない/.test(s), s + '\n残り:' + left);
}
// 本番の入口（kiro-cliの代わりに、模擬の相手を呼ぶ見せかけの実行ファイル）
const fake = path.join(base, 'kiro-cli'); fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> ${base}/args\n[ -n "$KIRO_AGENT_CONFIG_DIR" ] && echo cfg >> ${base}/args\nexec ${process.execPath} ${process.cwd()}/practice-agent.mjs\n`, { mode: 0o755 });
const home = path.join(base, 'home'); fs.mkdirSync(home + '/.kiro/settings', { recursive: true }); const tmp = path.join(base, 'rt'); fs.mkdirSync(tmp);
let r = await run(['--kiro', fake], { HOME: home, TMPDIR: tmp }, [['入力してください: ', 'はい'], ['番号（', '1'], ['始めますか', 'y'], ['→ 合格', 'q']]);
is('本番の入口', r.code === 0 && /【Kiro CLIの確認結果】/.test(r.o) && !/模擬/.test(r.o) && /1\. 起動: 合格/.test(r.o) && /2\. シェル: 未実施/.test(r.o) && !fs.readdirSync(tmp).length, r.o);
is('渡す引数', fs.readFileSync(base + '/args', 'utf8') === 'acp --agent-engine=v3\ncfg\n');
r = await run(['--kiro', fake], { HOME: home, TMPDIR: tmp }, [['入力してください: ', 'y']]); is('「はい」と答えなければ始めない', /何もせずに/.test(r.o) && !fs.readdirSync(tmp).length);
fs.writeFileSync(home + '/.kiro/settings/mcp.json', '{"mcpServers":{"a":{"command":"x"}}}'); r = await run(['--kiro', fake], { HOME: home, TMPDIR: tmp }); is('MCP設定があれば止める', /ここで止めます/.test(r.o) && r.code === 2);
is('設定を変えていない', fs.readFileSync(home + '/.kiro/settings/mcp.json', 'utf8') === '{"mcpServers":{"a":{"command":"x"}}}' && fs.readdirSync(home + '/.kiro').length === 1);
// 途中で中止
{ const p = spawn(process.execPath, ['kiro-check.mjs', '--demo', '--yes', '--only', '2'], { env: { ...process.env, KCHECK_BAD: 'hang,orphan,stubborn', TMPDIR: tmp, KT: base }, stdio: ['pipe', 'ignore', 'ignore'] }); await new Promise(r => setTimeout(r, 1500)); p.kill('SIGINT'); await new Promise(r => p.on('exit', r)); is('途中で中止しても片付く', !fs.readdirSync(tmp).length); }
await new Promise(r => setTimeout(r, 500));
let left = 0; for (const d of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x) && +x !== process.pid)) try { if (fs.readFileSync(`/proc/${d}/environ`, 'utf8').includes('KT=' + base) ) left++; } catch {}
is('プロセスを残さない', left === 0, String(left)); fs.rmSync(base, { recursive: true }); console.log(bad ? `\n${bad}件失敗` : '\nすべて合格'); process.exit(bad ? 1 : 0);
