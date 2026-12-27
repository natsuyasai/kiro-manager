// 画面の入口。自分のPC（127.0.0.1）からだけ、起動ごとに変わる鍵を持つ画面だけを受け付ける。
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { randomBytes, timingSafeEqual } from 'node:crypto'; import { fileURLToPath } from 'node:url'; import { Bad } from './manager.mjs';
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const HEAD = { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'DENY' };
const OPS = ['permit', 'say', 'resumeMain', 'stopMain', 'saveRepo', 'removeRepo', 'setSettings', 'newJob', 'approveStart', 'dropTask', 'answer', 'sendProposal', 'dropProposal', 'resume', 'stop', 'asDone', 'recheck', 'approveContract', 'accept', 'merged', 'finishJob', 'keepJob', 'cleanup'];
export function serve(m, { port = 0, onQuit }) {
  const key = randomBytes(24).toString('base64url'), want = Buffer.from(key);
  const srv = http.createServer(async (q, r) => {
    const send = (code, body, type = 'application/json') => { r.writeHead(code, { ...HEAD, 'Content-Type': type + '; charset=utf-8' }); r.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    try {
      const me = `127.0.0.1:${srv.address().port}`; if (q.headers.host !== me) return send(403, { error: 'この入口は使えません。' });
      const u = new URL(q.url, 'http://' + me);
      if (q.method === 'GET' && FILES[u.pathname]) return send(200, fs.readFileSync(path.join(PUB, FILES[u.pathname][0])), FILES[u.pathname][1]);
      const got = Buffer.from(String(q.headers['x-key'] || '')); if (got.length !== want.length || !timingSafeEqual(got, want)) return send(401, { error: '画面の鍵が違います。黒い画面に出ているURLを開き直してください。' });
      if (q.headers.origin && q.headers.origin !== 'http://' + me) return send(403, { error: 'ほかのページからは操作できません。' });
      if (q.method === 'GET' && u.pathname === '/api/state') { const rev = u.searchParams.get('rev'); if (rev !== null) await m.wait(+rev, 25_000); return send(200, m.view(u.searchParams.get('job') || '')); }
      if (q.method === 'GET' && u.pathname === '/api/diff') return send(200, { text: await m.diff(u.searchParams.get('id'), u.searchParams.get('file')) });
      if (q.method === 'POST' && u.pathname === '/api/do') {
        if (!/^application\/json/.test(q.headers['content-type'] || '')) return send(415, { error: '形式が違います。' });
        const b = []; let n = 0; for await (const d of q) { n += d.length; if (n > 1e6) return send(413, { error: '長すぎます。' }); b.push(d); }
        const { op, ...a } = JSON.parse(Buffer.concat(b)); if (op === 'quit') { send(200, {}); return void onQuit(); }
        if (!OPS.includes(op)) return send(400, { error: '知らない操作です。' });
        return send(200, (await m[op](a)) ?? {});
      }
      send(404, { error: 'ありません。' });
    } catch (e) { if (!r.headersSent) send(e instanceof Bad ? 409 : 500, { error: e.message }); else r.end(); }
  });
  srv.keepAliveTimeout = 30_000;
  return new Promise((ok, no) => { srv.on('error', no); srv.listen(port, '127.0.0.1', () => ok({ srv, key, url: `http://127.0.0.1:${srv.address().port}/#k=${key}` })); });
}
