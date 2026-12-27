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
  ['split', '1,2,3,4,5', { 1: '合格', 2: '合格', 3: '合格', 4: '合格', 5: '合格' }],
  ['noise,trailing,orphan', '2', { 2: '合格' }, /残った子1（片付け済み）/],
  // 起こりうる失敗のまね
  ['sjis', '1', { 1: '対策つきなら合格' }, /そのまま: Node=UTF-8を日本語の文字コードで読んだ化け/], ['garble', '1', { 1: '対策つきなら合格' }, /日本語の文字コードをUTF-8で読んだ化け/], ['question', '1', { 1: '対策つきなら合格' }, /\?に置き換わり/],
  ['sjis,nofix', '1', { 1: '不合格' }], ['noout', '1', { 1: '不合格' }, /出力が届かない（返答では正常）/],
  ['noquestion', '2', { 2: '合格' }, /質問4\/4.*聞き直しで読めた4.*質問で項目が足りない4.*足りない項目 question4.*代わりにあった項目 questions4/], ['noquestion,noretry', '2', { 2: '不合格' }, /質問0\/4、完了3\/3.*聞き直しても質問で/],
  ['nohook', '3', { 3: '不合格' }, /開始時× 指示の時× 返答の後×/], ['nostophook', '3', { 3: '要確認' }, /返答の後×/],
  ['losemid', '4', { 4: '途中の強制終了だけ失う' }, /途中で強制終了: 会話の記録×（0回分）.*答えない×/], ['loseall', '4', { 4: '台帳なら合格' }], ['noreplay', '4', { 4: '台帳なら合格' }, /答えた○/], ['lock', '4', { 4: '合格' }, /待ち直し1回/],
  // 報告
  ['missing', '2', { 2: '合格' }, /聞き直しで読めた8/], ['malformed', '2', { 2: '合格' }, /JSONが壊れている/], ['missing,noretry', '2', { 2: '不合格' }], ['crash', '2', { 2: '不合格' }, /途中で終了/],
  // ワークフロー
  ['wfoff', '5', { 5: '有効にできず' }, /合図ありのセッション: OFF/], ['wfno', '5', { 5: '不合格' }, /始まらず/], ['wfstall', '5', { 5: '不合格' }, /止まって待ち/], ['wfearly', '5', { 5: '合格' }, /終わる前に報告を書いた/], ['wfwait', '5', { 5: '合格' }, /返答が終わる前にワークフローも終了/],
  ['wfnowake', '5', { 5: '合格' }, /終わった後の返答なし、最後の報告×/], ['wfother', '5', { 5: '不合格' }, /ほかのrepoへの変更あり/], ['wffail', '5', { 5: '要確認' }, /failed/], ['wfunasked', '5', { 5: '合格' }, /勝手に始めた1回/], ['wfnoplan', '5', { 5: '合格' }, /計画の確認0回/], ['mcplate', '5', { 5: '不合格' }, /MCPが起動/],
  ['wfcancelleak', '6', { 6: '要確認' }, /最後まで動いた/], ['wfnodirect', '6', { 6: '不合格' }, /エラー応答/], ['stubborn,orphan', '4,6', { 4: '合格', 6: '合格' }],
  // 共通
  ['hang,orphan', '1', { 1: '不合格' }, /コマンドが戻らない/], ['mcp', '2', { 2: '不合格' }, /MCPの起動 1/], ['othercmd', '1', { 1: '要確認' }, /予定にない許可の求め 9回/], ['signedout', '3', { 3: '不合格' }, /サインインが必要/], ['credit', '2', { 2: '不合格' }, /利用の上限/],
];
const run = (args, env, input) => new Promise(ok => { const p = spawn(process.execPath, ['kiro-check.mjs', ...args], { env: { ...process.env, KCHECK_HANG_MS: '1500', KCHECK_TURN_MS: '15000', KCHECK_GRACE_MS: '700', KCHECK_FLOW_MS: '9000', ...env } }); let o = ''; p.stdout.on('data', d => { o += d; for (const [q, a] of input || []) if (o.includes(q) && !input.done?.has(q)) { (input.done ??= new Set()).add(q); p.stdin.write(a + '\n'); } }); p.stderr.on('data', d => o += d); p.on('exit', code => ok({ o, code })); });
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-'));
const out = await Promise.all(T.map(async ([b, only, want, re], i) => { const tmp = path.join(base, String(i)); fs.mkdirSync(tmp); const r = await run(['--demo', '--yes', '--only', only], { KCHECK_BAD: b, TMPDIR: tmp, KT: base }); return [b, want, re, r, fs.readdirSync(tmp)]; }));
for (const [b, want, re, r, left] of out) {
  const s = r.o.split('貼り付けて')[1] || ''; const okv = Object.entries(want).every(([k, v]) => new RegExp(`^${k}\\. [^:]+: ${v}（`, 'm').test(s));
  is(`場合「${b}」`, okv && (!re || re.test(s)) && !left.length && !/secret/.test(s) && (s.match(/模擬の相手での結果/g) || []).length === 2 && !/止められない/.test(s), s + '\n残り:' + left);
}
// 本番の入口（kiro-cliの代わりに、模擬の相手を呼ぶ見せかけの実行ファイル）
const fake = path.join(base, 'kiro-cli'); fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> ${base}/args\n[ -n "$KIRO_AGENT_CONFIG_DIR" ] && echo cfg >> ${base}/args\ncase "$1" in --version) echo 'kiro-cli 9.9.9'; exit;; settings) echo true; exit;; esac\nexec ${process.execPath} ${process.cwd()}/practice-agent.mjs\n`, { mode: 0o755 });
const home = path.join(base, 'home'); fs.mkdirSync(home + '/.kiro/settings', { recursive: true }); const tmp = path.join(base, 'rt'); fs.mkdirSync(tmp);
let r = await run(['--kiro', fake], { HOME: home, TMPDIR: tmp }, [['入力してください: ', 'はい'], ['番号（', '1'], ['始めますか', 'y'], ['→ 合格', 'q']]);
is('本番の入口', r.code === 0 && /【Kiro CLIの確認結果 追加の項目】/.test(r.o) && !/模擬/.test(r.o) && /Kiro 9\.9\.9 \/ CLIのワークフロー設定 ON/.test(r.o) && /1\. シェルの文字: 合格/.test(r.o) && /2\. 報告の形: 未実施/.test(r.o) && !fs.readdirSync(tmp).length, r.o);
is('渡す引数', fs.readFileSync(base + '/args', 'utf8') === '--version\nsettings chat.enableWorkflows\nacp --agent-engine=v3\ncfg\n');
r = await run(['--kiro', fake], { HOME: home, TMPDIR: tmp }, [['入力してください: ', 'y']]); is('「はい」と答えなければ始めない', /何もせずに/.test(r.o) && !fs.readdirSync(tmp).length);
fs.writeFileSync(home + '/.kiro/settings/mcp.json', '{"mcpServers":{"a":{"command":"x"}}}'); r = await run(['--kiro', fake], { HOME: home, TMPDIR: tmp }); is('MCP設定があれば止める', /ここで止めます/.test(r.o) && r.code === 2);
is('設定を変えていない', fs.readFileSync(home + '/.kiro/settings/mcp.json', 'utf8') === '{"mcpServers":{"a":{"command":"x"}}}' && fs.readdirSync(home + '/.kiro').length === 1);
// 途中で中止
{ const p = spawn(process.execPath, ['kiro-check.mjs', '--demo', '--yes', '--only', '1'], { env: { ...process.env, KCHECK_BAD: 'hang,orphan,stubborn', TMPDIR: tmp, KT: base }, stdio: ['pipe', 'ignore', 'ignore'] }); await new Promise(r => setTimeout(r, 1500)); p.kill('SIGINT'); await new Promise(r => p.on('exit', r)); is('途中で中止しても片付く', !fs.readdirSync(tmp).length); }
await new Promise(r => setTimeout(r, 500));
let left = 0; for (const d of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x) && +x !== process.pid)) try { if (fs.readFileSync(`/proc/${d}/environ`, 'utf8').includes('KT=' + base) ) left++; } catch {}
is('プロセスを残さない', left === 0, String(left)); fs.rmSync(base, { recursive: true }); console.log(bad ? `\n${bad}件失敗` : '\nすべて合格'); process.exit(bad ? 1 : 0);
