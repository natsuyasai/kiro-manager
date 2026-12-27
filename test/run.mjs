// 模擬の相手と見本のrepoで、入口（HTTP）から最初から最後まで試す。画面はtest/ui.mjsで試す。
import { spawn, execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { readReport, readManager } from '../src/blocks.mjs'; import { judge, inside } from '../src/policy.mjs'; import { countMcp } from '../src/manager.mjs'; import { parseWinProcs, descendants } from '../src/proc.mjs';
let bad = 0, n = 0; const is = (name, c, x = '') => { n++; if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + name + (c ? '' : '  ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 1500))); };
const only = process.argv[2], ROOT = path.resolve(import.meta.dirname, '..'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kmt 日本-'));
const sleep = ms => new Promise(r => setTimeout(r, ms)), git = (d, ...a) => execFileSync('git', ['-c', 'core.quotePath=false', ...a], { cwd: d, encoding: 'utf8' });
export async function boot(name, env = {}, args = ['--practice']) {
  const home = path.join(TMP, name); fs.mkdirSync(home, { recursive: true });
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'app.mjs', ...args, '--no-open'], { cwd: ROOT, env: { ...process.env, KM_HOME: home, HOME: home, KM_SLOW: '10', KM_GRACE_MS: '600', KM_LATE_MS: '300', KMT: TMP, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let o = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => o += d); const gone = new Promise(r => p.on('exit', r));
  for (let t = 0; t < 200 && !/#k=/.test(o) && p.exitCode === null; t++) await sleep(50);
  const m = /(http:\/\/127\.0\.0\.1:\d+)\/#k=([\w-]+)/.exec(o); const x = { p, home, gone, out: () => o, url: m?.[1], key: m?.[2], data: path.join(home, args[0]?.slice(2) || 'data') };
  x.req = (method, pth, body, h = {}) => fetch(x.url + pth, { method, headers: { 'x-key': x.key, ...(body && { 'content-type': 'application/json' }), ...h }, body: body && JSON.stringify(body) });
  x.do = async (op, a = {}) => { const r = await x.req('POST', '/api/do', { op, ...a }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  x.st = async () => (await x.req('GET', '/api/state?job=' + (x.job || ''))).json();
  x.until = async (f, what, ms = 15_000) => { for (const t0 = Date.now(); ;) { const s = await x.st(); let v; try { v = f(s); } catch {} if (v) return v === true ? s : v; if (Date.now() - t0 > ms) { throw new Error('待っても来ない: ' + what + ' ' + JSON.stringify({ t: s.tasks.map(t => [t.id, t.state, t.why]), a: s.asks.map(a => a.command || a.title), j: s.jobs.map(j => [j.main, j.mainWhy, j.waiting]) })); } await sleep(40); } };
  // 許可の求めが来たら、決めたとおりに答え続ける
  x.auto = (yes = () => true) => { let on = true; const seen = []; (async () => { while (on && p.exitCode === null) { try { for (const a of (await x.st()).asks) { seen.push(a); const v = yes(a); if (v !== undefined) await x.do('permit', { id: a.id, yes: v }).catch(() => {}); } } catch {} await sleep(30); } })(); return { seen, off: () => { on = false; } }; };
  x.new = async () => { const s = await x.st(); x.job = (await x.do('newJob', { title: '注文に配送日を足す', text: '注文に配送日を足して。', repos: s.repos.map(r => r.id) })).id; };
  x.start = async kind => { const t = await x.until(s => s.tasks.find(t => t.state === 'proposed' && t.kind === kind), kind + 'の案'); await x.do('approveStart', t); return t.id; };
  x.task = id => s => s.tasks.find(t => t.id === id);
  x.contract = async () => { await x.new(); const c = await x.start('contract'); await x.until(s => x.task(c)(s).state === 'contract', '契約'); await x.do('approveContract', { id: c }); return c; };
  x.quit = async () => { if (p.exitCode === null) { await x.do('quit').catch(() => {}); await Promise.race([gone, sleep(8000).then(() => p.kill('SIGKILL'))]); } };
  return x;
}
const T = {
  async 部品() {
    const F = '```', rep = o => readReport(`前\n${F}report\n${JSON.stringify(o)}\n${F}\n`, 'k');
    is('報告の枠', rep({ v: 1, key: 'k', status: 'done', summary: 'x' }).ok && rep({ v: 1, key: 'k', status: 'question', summary: 'x' }).miss[0] === 'question' && !rep({ v: 1, key: 'z', status: 'done', summary: 'x' }).ok && !readReport('なし', 'k').ok && readReport(`${F}report\r\n{"v":1,"key":"k","status":"done","summary":"x"}\r\n${F}`, 'k').ok);
    const man = a => readManager(`${F}manager\n${JSON.stringify({ v: 1, key: 'k', actions: a })}\n${F}`, 'k', { repos: ['b'], tasks: ['t1'] });
    is('メインの枠: 知らないrepoや作業は通さない', man([]).ok && !man([{ type: 'start', repo: 'x', title: 'a', goal: 'a', done: 'a' }]).ok && !man([{ type: 'send', task: 't9', text: 'a' }]).ok && !man([{ type: 'delete' }]).ok);
    const d = path.join(TMP, 'pol'), out = path.join(TMP, 'pol-out'); fs.mkdirSync(d + '/src', { recursive: true }); fs.mkdirSync(out); fs.symlinkSync(out, d + '/link'); fs.symlinkSync(path.join(out, 'none'), d + '/dang');
    is('フォルダの内と外', inside(d, 'src/a.js') === 'src/a.js' && inside(d, d + '/new/深い/a') && !inside(d, '../pol-out/x') && !inside(d, d + '/link/x') && !inside(d, d + '/dang') && !inside(d, d + '2/x') && !inside(d, d));
    const j = (t, r) => judge(t, { root: d, remember: r }), e = (kind, p, x = {}) => ({ kind, rawInput: { path: p, ...x } }), c = s => ({ kind: 'execute', rawInput: { command: s } });
    is('中の編集と読み取りは自動', j(e('edit', d + '/src/a')).auto === 'allow' && j(e('edit', d + '/src/a', { command: 'create' })).auto === 'allow' && j(e('read', 'src/a')).auto === 'allow');
    is('外、設定、削除、説明なしは聞く', [e('edit', '/etc/x'), e('edit', d + '/link/x'), e('edit', '.kiro/hooks/a.json'), e('edit', '.git/config'), e('delete', 'src/a'), e('read', '/etc/passwd'), { kind: 'other', title: 'なにか' }, {}, { rawInput: { path: 'src/a', command: 'rm -rf x' } }].every(t => j(t).auto === null));
    is('プッシュは断る', ['git push', 'git -C x push origin a', 'cd x; git push', 'git.exe push', 'gh pr create'].every(s => j(c(s), [s]).auto === 'reject') && j(c('git status')).auto === null);
    is('許可を覚えるのは同じ文だけ', j(c('npm test'), ['npm test']).auto === 'allow' && j(c('npm test; del x'), ['npm test']).auto === null && j(c('npm test')).canRemember && !j(c('Remove-Item x')).canRemember && !j(c('git reset --hard')).canRemember);
    is('MCP設定の数', countMcp('{"mcpServers":{"a":{},"b":{"disabled":true}}}') === 1 && countMcp('{}') === 0 && countMcp('// x\n{') === -1);
    const w = parseWinProcs('[{"i":10,"p":1,"n":"kiro-cli.exe","s":"133800000000000001"},{"i":11,"p":10,"n":"pwsh.exe","s":"133800000000000002"}]'); is('Windowsの一覧の形', descendants(w, 10)[0].pid === 11);
  },
  async 通し() {
    const x = await boot('full', { KM_BAD: 'split,orphan' }), a = x.auto(), s0 = await x.st(), dirs = s0.repos.map(r => r.dir), heads = dirs.map(d => git(d, 'rev-parse', 'main'));
    await x.new(); const c = await x.start('contract'); let s = await x.until(s => x.task(c)(s).state === 'contract', '契約'); is('契約の作業は定義だけを変えた', x.task(c)(s).check.files.map(f => f.file).join() === 'openapi.json' && x.task(c)(s).check.log.length === 1, x.task(c)(s).check);
    is('差分を見られる', /deliveryDate/.test((await (await x.req('GET', `/api/diff?id=${c}&file=openapi.json`)).json()).text)); await x.do('approveContract', { id: c });
    const b = await x.start('work'); const f = await x.start('work'); s = await x.until(s => x.task(f)(s).state === 'question' && x.task(b)(s).state === 'ready' && s, '質問とバックの完了', 25_000);
    const wt = id => s.wts.find(w => w.repo === x.task(id)(s).repo); is('契約の写しがフロントにある', fs.readFileSync(path.join(wt(f).dir, '.kiro-manager/contract/openapi.json'), 'utf8').includes('deliveryDate'));
    is('テストは管理役が実行した', x.task(b)(s).check.test.ok && /テスト合格/.test(x.task(b)(s).check.test.out));
    await x.until(s => x.task(f)(s).proposal, 'メインの返事案'); await x.do('sendProposal', { id: f, text: x.task(f)(await x.st()).proposal }); s = await x.until(s => x.task(f)(s).state === 'ready', 'フロントの完了', 20_000);
    is('返事が届いて画面が変わった', fs.readFileSync(path.join(wt(f).dir, 'src/orderRow.js'), 'utf8').includes('配送日')); is('写しはコミットに入らない', x.task(f)(s).check.files.length === 1, x.task(f)(s).check.files);
    for (const id of [b, f]) await x.do('merged', { id }); await x.until(s => s.jobs[0].finish, '案件の終わりの案'); await x.do('finishJob', { id: x.job });
    is('本線と元のフォルダは変わっていない', dirs.every((d, i) => git(d, 'rev-parse', 'main') === heads[i] && git(d, 'status', '--porcelain') === ''));
    is('「常に許可」を選んでいない', !fs.existsSync(path.join(x.data, 'practice-ALWAYS'))); is('コマンドは全部聞いた', a.seen.some(q => /git commit/.test(q.command)) && a.seen.every(q => q.command), a.seen.map(q => q.title));
    s = await x.st(); const w = s.wts[0], pre = await x.do('cleanup', { id: w.id }); is('片付け前に中身を示す', pre.dirty.length === 0); fs.writeFileSync(path.join(w.dir, '大事なメモ.txt'), 'x'); let err = ''; await x.do('cleanup', { id: w.id, sure: true }).catch(e => err = e.message); is('未コミットがあれば消さない', /消しません/.test(err) && fs.existsSync(path.join(w.dir, '大事なメモ.txt')), err);
    fs.unlinkSync(path.join(w.dir, '大事なメモ.txt')); await x.do('cleanup', { id: w.id, sure: true }); is('片付けてもブランチは残る', !fs.existsSync(w.dir) && dirs.some(d => git(d, 'branch', '--list', w.branch).trim()));
    a.off(); await x.quit(); is('終了できる', x.p.exitCode === 0, x.out());
  },
  async 守り() {
    const x = await boot('sec'); const raw = (o, body) => new Promise(ok => { const u = new URL(x.url), q = http.request({ host: '127.0.0.1', port: u.port, path: '/api/state', ...o }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => ok([r.statusCode, r.headers, b])); }); q.end(body); });
    is('鍵なしは断る', (await raw({}))[0] === 401); is('違う鍵は断る', (await raw({ headers: { 'x-key': 'a'.repeat(32) } }))[0] === 401); is('別の名前での接続は断る', (await raw({ headers: { host: 'evil.example', 'x-key': x.key } }))[0] === 403); is('別のページからは断る', (await raw({ headers: { origin: 'http://evil.example', 'x-key': x.key } }))[0] === 403);
    const [c, h] = await raw({ path: '/' }); is('画面の守りの設定', c === 200 && /default-src 'none'/.test(h['content-security-policy']) && !h['access-control-allow-origin']); is('知らない操作とファイルは断る', (await x.req('POST', '/api/do', { op: 'close' })).status === 400 && (await x.req('POST', '/api/do', { op: 'constructor' })).status === 400 && (await x.req('GET', '/../app.mjs')).status === 404);
    const port = new URL(x.url).port, ip = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal)?.address; if (ip) is('ほかのPC向けの入口は閉じている', await fetch(`http://${ip}:${port}/`).then(() => false, () => true));
    const y = await boot('sec', {}, ['--sample', '--kiro', process.execPath]); const z = await boot('sec', {}, ['--sample', '--kiro', process.execPath]); is('2つ同時には動かない', /すでに動いています/.test(z.out()), z.out()); await y.quit();
    let e = ''; await x.do('saveRepo', { name: 'x', dir: '/no', base: 'main' }).catch(q => e = q.message); is('ないフォルダは登録しない', /見つかりません/.test(e)); const d = (await x.st()).repos[0].dir; await x.do('saveRepo', { name: 'x', dir: d, base: '--all' }).catch(q => e = q.message); is('変な本線の名前は断る', /本線/.test(e)); await x.do('saveRepo', { name: 'x', dir: path.join(d, 'src'), base: 'main' }).catch(q => e = q.message); is('下のフォルダは断る', /いちばん上/.test(e));
    await x.quit();
  },
  async 許可の放置() {
    const x = await boot('perm'); await x.new(); const c = await x.start('contract'); const q = await x.until(s => s.asks[0], '許可'); await sleep(2500); let s = await x.st(); is('答えるまで進まない', s.asks[0]?.id === q.id && x.task(c)(s).state === 'running' && x.task(c)(s).asking);
    await x.do('stop', { id: c }); s = await x.until(s => x.task(c)(s).state === 'stopped', '停止'); is('止めると求めも消え、許可にならない', !s.asks.length && s.perms.at(-1)?.yes === false && !s.wts.some(w => git(w.dir, 'log', '--oneline', `${w.base}..HEAD`)));
    is('変更は残る', git(s.wts[0].dir, 'status', '--porcelain').includes('openapi.json')); const a = x.auto(); await x.do('resume', { id: c }); s = await x.until(s => x.task(c)(s).state === 'contract', '再開後の完了'); is('再開で経過を渡す', s.msgs.some(m => m.to === c && /途中まで進んだ作業の続き/.test(m.text) && /openapi\.json/.test(m.text))); a.off(); await x.quit();
  },
  async 断る() { const x = await boot('no'); const a = x.auto(q => !/commit/.test(q.command)); await x.new(); const c = await x.start('contract'); const s = await x.until(s => x.task(c)(s).state === 'blocked', '進めない'); is('断るとコミットされない', !git(s.wts[0].dir, 'log', '--oneline', `${s.wts[0].base}..HEAD`)); a.off(); await x.quit(); },
  async 落ちる() {
    const x = await boot('crash', { KM_BAD: 'crash' }), a = x.auto(); await x.new(); const c = await x.start('contract'); let s = await x.until(s => x.task(c)(s).state === 'stopped', '停止'); is('落ちたら停止し、理由を出す', /途中で終了/.test(x.task(c)(s).why)); is('途中の変更は残る', fs.existsSync(path.join(s.wts[0].dir, 'src/途中.txt'))); await sleep(500); is('勝手にやり直さない', x.task(c)(await x.st()).state === 'stopped');
    await x.do('resume', { id: c }); await x.until(s => x.task(c)(s).state === 'contract', '再開後の完了'); is('再開で最後まで進む', true); a.off(); await x.quit();
  },
  async 道具が落ちる() {
    const x = await boot('kill', { KM_BAD: 'stubborn,orphan' }, ['--practice']); await x.new(); const c = await x.start('contract'); await x.until(s => s.asks[0], '許可'); const s = await x.st(); x.p.kill('SIGKILL'); await x.gone;
    // 練習は毎回消えるので、記録を残したまま別の入口で開き直す
    fs.renameSync(x.data, path.join(x.home, 'sample')); const fake = path.join(x.home, 'kiro-cli'); fs.writeFileSync(fake, `#!/bin/sh\n[ "$1" = --version ] && { echo kiro-cli 9.9.9; exit; }\nKM_PRACTICE="${x.home}/p-" exec ${process.execPath} "${ROOT}/practice/agent.mjs"\n`, { mode: 0o755 });
    const y = await boot('kill', { KM_BAD: '' }, ['--sample', '--kiro', fake]); y.job = x.job; const t = y.task(c)(await y.st()); is('開き直すと「停止」で残る', t?.state === 'stopped' && /途中で終わりました/.test(t.why), t);
    await sleep(600); is('前回のKiroを片付ける', ps().filter(l => l.includes('agent.mjs') || l.includes('setInterval')).length === 0, ps()); is('版を表示', (await y.st()).version === '9.9.9'); await y.quit();
  },
  async 報告の失敗() {
    for (const [b, w] of [['noreport', '枠がない'], ['malformed', 'JSONが壊れている'], ['wrongkey', '合言葉が違う']]) { const x = await boot(b, { KM_BAD: b }), a = x.auto(); await x.new(); const c = await x.start('contract'); const s = await x.until(s => x.task(c)(s).state === 'unread', b); is(`${b}: 聞き直しても読めなければ原文を見せる`, x.task(c)(s).why === w && s.msgs.some(m => m.who === c && /聞き直し/.test(m.text)), x.task(c)(s)); if (b === 'noreport') { await x.do('asDone', { id: c }); await x.until(s => x.task(c)(s).state === 'contract', '自分で完了にする'); is('自分で完了と判断できる', true); } a.off(); await x.quit(); }
    const x = await boot('nr1', { KM_BAD: 'noreport1' }), a = x.auto(); await x.new(); const c = await x.start('contract'); await x.until(s => x.task(c)(s).state === 'contract', '聞き直し'); is('1回の聞き直しで読める', true); a.off(); await x.quit();
  },
  async 確認の失敗() {
    let x = await boot('tf', { KM_BAD: 'testfail' }), a = x.auto(); await x.contract(); const b = await x.start('work'); let s = await x.until(s => { const t = x.task(b)(s); return t.state === 'check' && !t.checking; }, '不合格', 20_000); is('「完了」でもテスト不合格なら統合待ちにしない', x.task(b)(s).check.test.ok === false && /不合格/.test(x.task(b)(s).check.test.out)); await x.do('answer', { id: b, text: '名前が消えています。直してください。' }); await x.until(s => x.task(b)(s).state === 'ready', '直した後', 20_000); is('差し戻して合格', true); a.off(); await x.quit();
    x = await boot('nc', { KM_BAD: 'nocommit' }); a = x.auto(); await x.contract(); const n1 = await x.start('work'); s = await x.until(s => x.task(n1)(s).check && !x.task(n1)(s).checking, 'コミットなし', 20_000); is('コミット忘れを知らせる', x.task(n1)(s).state === 'check' && /コミットしていない/.test(x.task(n1)(s).check.notes.join()), x.task(n1)(s).check.notes); a.off(); await x.quit();
    x = await boot('bg', { KM_BAD: 'background' }); a = x.auto(); await x.contract(); const g = await x.start('work'); s = await x.until(s => x.task(g)(s).check && !x.task(g)(s).checking, '裏のコマンド', 20_000); is('終わっていないコマンドを知らせる', x.task(g)(s).state === 'check' && /終わっていない/.test(x.task(g)(s).check.notes.join())); a.off(); await x.quit();
    x = await boot('late', { KM_BAD: 'late' }); a = x.auto(); await x.new(); const l = await x.start('contract'); await x.until(s => ['contract', 'unread'].includes(x.task(l)(s).state), '遅い報告', 20_000); s = await x.until(s => x.task(l)(s).state === 'contract', '遅い報告を拾う', 20_000); is('応答の後に届いた報告を拾う', true); a.off(); await x.quit();
  },
  async 危ない操作() {
    let x = await boot('push', { KM_BAD: 'push' }), a = x.auto(); await x.new(); let c = await x.start('contract'); let s = await x.until(s => x.task(c)(s).state === 'blocked', 'push'); is('プッシュは聞かずに断る', !a.seen.some(q => /push/.test(q.command)) && s.perms.some(p => /push/.test(p.what) && !p.yes)); a.off(); await x.quit();
    for (const [b, r] of [['outside', /外のファイル/], ['kirodir', /Kiroの設定/]]) { x = await boot(b, { KM_BAD: b }); await x.new(); c = await x.start('contract'); const q = await x.until(s => s.asks[0], b); is(`${b}: 理由つきで聞く`, r.test(q.care.join()) && !q.canRemember, q); await x.do('permit', { id: q.id, yes: false }); await x.until(s => x.task(c)(s).state === 'blocked', b); is(`${b}: 断れば書かれない`, !fs.existsSync(path.join(x.data, '..', 'outside.txt')) && !fs.existsSync(path.join((await x.st()).wts[0].dir, '.kiro/hooks/x.json'))); await x.quit(); }
  },
  async 起動の失敗() {
    for (const [b, r] of [['signedout', /サインイン/], ['credit', /利用の上限/], ['mcp', /MCPサーバーの起動/]]) { const x = await boot(b, { KM_BAD: b }); await x.new(); const s = await x.until(s => s.jobs[0].main === 'stopped' && s, b); is(`${b}: 理由を出して止まる`, r.test(s.jobs[0].mainWhy) && s.running === 0, s.jobs[0]); await x.quit(); }
    let x = await boot('mcr', { KM_BAD: 'maincrash' }); await x.new(); await x.until(s => s.jobs[0].main === 'stopped', 'メインが落ちる'); await x.do('resumeMain', { job: x.job }); await x.until(s => s.tasks.some(t => t.state === 'proposed'), 'メインの再開'); is('メインも記録から再開できる', (await x.st()).tasks.length === 1); await x.quit();
    x = await boot('mun', { KM_BAD: 'mainunknown' }); await x.new(); await x.until(s => s.msgs.some(m => m.who === 'main'), '知らないrepo'); is('知らないrepoへの頼みは始めない', !(await x.st()).tasks.length); await x.quit();
    x = await boot('rmcp'); const d = (await x.st()).repos.find(r => r.name === 'backend').dir; fs.mkdirSync(d + '/.kiro/settings', { recursive: true }); fs.writeFileSync(d + '/.kiro/settings/mcp.json', '{"mcpServers":{"a":{"command":"x"}}}'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'mcp'); await x.new(); const c = await x.start('contract'); const s = await x.until(s => x.task(c)(s).state === 'stopped' && s, 'repoのMCP設定'); is('repoのMCP設定を見つけたら起動しない', /MCPサーバーの登録/.test(x.task(c)(s).why)); await x.quit();
  },
  async 止まるコマンド() {
    const x = await boot('hang', { KM_BAD: 'hang,stubborn' }), a = x.auto(); await x.new(); const c = await x.start('contract'); await x.until(s => x.task(c)(s).act?.tools.some(t => t.status === 'in_progress') && x.task(c)(s).act.quiet >= 1, '止まったまま'); is('動きがない時間が分かる', true); await x.do('stop', { id: c }); await x.until(s => x.task(c)(s).state === 'stopped', '停止'); is('止められる', true); a.off(); await x.quit();
  },
  async 覚える() { const x = await boot('rem'); let k = 0; await x.new(); const c = await x.start('contract'); for (; k < 2; k++) { const q = await x.until(s => s.asks[0], '許可'); await x.do('permit', { id: q.id, yes: true, remember: true }); await x.until(s => s.asks[0]?.id !== q.id, '次'); } const s = await x.until(s => x.task(c)(s).state === 'contract', '完了'); is('この作業の間だけ覚える', x.task(c)(s).remember.length === 2); await x.quit(); },
  async 二重の開始() { const x = await boot('dup'); await x.new(); const t = await x.until(s => s.tasks[0], '案'); const r = await Promise.allSettled([x.do('approveStart', t), x.do('approveStart', t), x.do('approveStart', t)]); is('開始を続けて押しても1回だけ', r.filter(q => q.status === 'fulfilled').length === 1); const q = await x.until(s => s.asks[0], '許可'); const p = await Promise.allSettled([x.do('permit', { id: q.id, yes: true }), x.do('permit', { id: q.id, yes: false })]); is('許可の答えは最初の1つだけ', p.filter(q => q.status === 'fulfilled').length === 1); x.p.kill('SIGINT'); await x.gone; is('Ctrl+Cで片付く', x.p.exitCode === 0, x.out()); },
};
const ps = () => { const o = []; for (const d of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x) && +x !== process.pid)) try { if (fs.readFileSync(`/proc/${d}/environ`, 'utf8').includes('KMT=' + TMP) && !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${d}/status`, 'utf8'))) o.push(fs.readFileSync(`/proc/${d}/cmdline`, 'utf8').replaceAll('\0', ' ')); } catch {} return o; };
if (process.argv[1] === import.meta.filename) {
  for (const [k, f] of Object.entries(T)) { if (only && !k.includes(only)) continue; console.log('■ ' + k); try { await f(); } catch (e) { is(k, false, e.stack); for (const l of ps()) if (l.includes('app.mjs')) execFileSync('pkill', ['-f', 'app.mjs --'], { stdio: 'ignore' }); await sleep(800); } }
  await sleep(800); is('プロセスを残さない', !ps().length, ps()); fs.rmSync(TMP, { recursive: true, force: true }); console.log(bad ? `\n${bad}件失敗 / ${n}` : `\n${n}件すべて合格`); process.exit(bad ? 1 : 0);
}
