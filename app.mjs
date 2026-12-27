#!/usr/bin/env node
// Kiroセッション管理  node app.mjs [--practice | --sample] [--kiro 場所] [--port 番号] [--no-open]
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), WIN = process.platform === 'win32', argv = process.argv.slice(2), flag = n => argv.includes(n), opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const stop = s => { console.log('\n' + s + '\n'); process.exit(1); };
const [maj, min] = process.versions.node.split('.').map(Number); if (maj < 22 || (maj === 22 && min < 13)) stop(`Node.js 22.13以上が必要です（今は${process.versions.node}）。`);
if (spawnSync('git', ['--version'], { windowsHide: true }).status !== 0) stop('Gitが見つかりません。');
const practice = flag('--practice'), sample = practice || flag('--sample');
const base = process.env.KM_HOME || path.join(WIN ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local') : path.join(os.homedir(), '.local', 'share'), 'kiro-manager'), data = path.join(base, practice ? 'practice' : sample ? 'sample' : 'data');
function findKiro() {
  if (practice) return { cmd: process.execPath, pre: [path.join(HERE, 'practice', 'agent.mjs')], ver: '練習用の模擬の相手' };
  const given = opt('--kiro'), c = given ? [given] : (spawnSync(WIN ? 'where.exe' : 'which', ['kiro-cli'], { encoding: 'utf8', windowsHide: true }).stdout || '').split(/\r?\n/).filter(Boolean);
  if (!given && WIN && process.env.LOCALAPPDATA) c.push(path.join(process.env.LOCALAPPDATA, 'Kiro-Cli', 'kiro-cli.exe'));
  const hit = c.find(x => fs.existsSync(x) && (!WIN || /\.exe$/i.test(x))); if (!hit) return null;
  const v = spawnSync(hit, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 20_000 }); return { cmd: hit, pre: [], ver: /\d+\.\d+\.\d+/.exec((v.stdout || '') + (v.stderr || ''))?.[0] || '不明' };
}
// 日本語のパスや読み取り専用のファイルでも消せるよう、1つずつ消す。リンクの先はたどらない
function wipe(p) { const st = fs.lstatSync(p); if (st.isDirectory() && !st.isSymbolicLink()) { const l = fs.readdirSync(p).sort((a, b) => (a === '.practice') - (b === '.practice')); for (const n of l) wipe(path.join(p, n)); fs.rmdirSync(p); } else { if (WIN) try { fs.chmodSync(p, 0o666); } catch {} fs.unlinkSync(p); } }
const kiro = findKiro(); if (!kiro) stop('kiro-cli.exeが見つかりません。 --kiro "kiro-cli.exeの場所" を付けて起動してください。');
// 練習は毎回まっさらから始める。消すのは、自分が印を付けた練習用フォルダだけ
if (practice && fs.existsSync(data)) { if (!fs.existsSync(path.join(data, '.practice'))) stop(`練習用のフォルダに見覚えのないものがあります: ${data}`); try { wipe(data); } catch { stop('練習がすでに動いているようです。先に開いた方を使ってください。'); } }
fs.mkdirSync(data, { recursive: true }); if (practice) fs.writeFileSync(path.join(data, '.practice'), '');
const { Store } = await import('./src/store.mjs'), { Manager } = await import('./src/manager.mjs'), { serve } = await import('./src/server.mjs');
let store; try { store = new Store(path.join(data, 'ledger.sqlite')); } catch (e) { stop(/locked|busy/i.test(e.message) ? 'すでに動いています。先に開いた方の画面を使ってください。' : '記録のファイルを開けません: ' + e.message); }
const m = new Manager({ store, data, kiro, practice, sample, wtRoot: sample ? path.join(data, 'kw') : path.join(os.homedir(), 'kw') });
await m.recover();
if (sample && !store.all('repo').length) { const { makeSamples } = await import('./src/samples.mjs'), s = makeSamples(path.join(data, 'repos')); await m.saveRepo({ name: 'backend', dir: s.back, base: 'main', about: '注文APIを返すサーバー', test: 'node test.mjs' }); await m.saveRepo({ name: 'frontend', dir: s.front, base: 'main', about: '注文を表示する画面', test: 'node test.mjs' }); }
let going = false; const quit = async () => { if (going) return; going = true; console.log('\nKiroを止めて終わります…'); await m.close(); store.close(); process.exit(0); };
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) try { process.on(s, quit); } catch {}
const s = await serve(m, { port: Number(opt('--port') || 0), onQuit: quit });
console.log(`
  Kiroセッション管理${practice ? '（練習。Kiroもクレジットも使いません）' : sample ? '（見本のリポジトリで、本物のKiroを使います）' : ''}

  画面: ${s.url}

  この黒い画面を閉じると、Kiroも止まります。終わる時は Ctrl+C か、画面の「終了」を押してください。
  URLには今回だけの鍵が入っています。ほかの人に渡さないでください。
`);
if (!flag('--no-open')) { const [c, ...a] = WIN ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe'), 'url.dll,FileProtocolHandler', s.url] : ['xdg-open', s.url]; const p = spawn(c, a, { stdio: 'ignore', detached: true }); p.on('error', () => {}); p.unref(); }
