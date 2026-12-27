// 画面の入口。自分のPC（127.0.0.1）からだけ、起動ごとに変わる鍵を持つ画面だけを受け付ける。
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { OpError } from '../shared/types.ts';
import { Bad, messageOf } from './common/errors.ts';
import { asJson, asText, parseJson } from './common/json.ts';
import type { Manager } from './manager.ts';
import { doOp, isDoable } from './ops.ts';

const FILES: Readonly<Record<string, readonly [string, string]>> = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/app.css': ['app.css', 'text/css'],
};
const HEAD = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};
const WAIT_MS = 25_000;
const MAX_BODY = 1_000_000;

export interface Serving {
  url: string;
  close: () => void;
}

export interface ServeOptions {
  /** 画面のファイルを置いたフォルダ */
  pages: string;
  port: number;
  onQuit: () => void;
}

function reply(res: ServerResponse, code: number, body: Buffer | string, type: string): void {
  res.writeHead(code, { ...HEAD, 'Content-Type': `${type}; charset=utf-8` });
  res.end(body);
}
const json = (res: ServerResponse, code: number, body: unknown): void =>
  reply(res, code, JSON.stringify(body), 'application/json');
const no = (res: ServerResponse, code: number, error: string): void =>
  json(res, code, { error } satisfies OpError);

/** 本文を読む。長すぎたらnull */
async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part: unknown = chunk;
    const data = Buffer.isBuffer(part) ? part : Buffer.from(String(part));
    size += data.length;
    if (size > MAX_BODY) return null;
    chunks.push(data);
  }
  return Buffer.concat(chunks).toString();
}

export async function serve(m: Manager, o: ServeOptions): Promise<Serving> {
  const key = randomBytes(24).toString('base64url');
  const want = Buffer.from(key);
  let me = '';

  const isMine = (req: IncomingMessage): boolean => {
    const got = Buffer.from(String(req.headers['x-key'] ?? ''));
    return got.length === want.length && timingSafeEqual(got, want);
  };

  const operate = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
      no(res, 415, '形式が違います。');
      return;
    }
    const body = await readBody(req);
    if (body === null) {
      no(res, 413, '文字数が多すぎます。短くしてから、もう一度送信してください。');
      return;
    }
    const { op, ...args } = asJson(parseJson(body));
    const name = asText(op);
    if (name === 'quit') {
      json(res, 200, {});
      o.onQuit();
    } else if (isDoable(name)) json(res, 200, await doOp(m.ops, name, args));
    else no(res, 400, '知らない操作です。');
  };

  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.headers.host !== me) {
      no(res, 403, 'この入口は使えません。');
      return;
    }
    const url = new URL(req.url ?? '/', `http://${me}`);
    const at = url.pathname;
    const page = Object.hasOwn(FILES, at) ? FILES[at] : undefined;
    if (req.method === 'GET' && page !== undefined) {
      reply(res, 200, fs.readFileSync(path.join(o.pages, page[0])), page[1]);
      return;
    }
    if (!isMine(req)) {
      no(
        res,
        401,
        'この画面は古くなっています。コンソールウィンドウに表示されたURLを開き直してください。',
      );
      return;
    }
    if (req.headers.origin !== undefined && req.headers.origin !== `http://${me}`) {
      no(res, 403, 'ほかのページからは操作できません。');
      return;
    }
    const param = (name: string): string => url.searchParams.get(name) ?? '';
    if (req.method === 'GET' && at === '/api/state') {
      if (url.searchParams.has('rev')) await m.wait(Number(param('rev')), WAIT_MS);
      json(res, 200, m.view(param('project')));
    } else if (req.method === 'GET' && at === '/api/diff') {
      json(res, 200, { text: await m.diff(param('id'), param('file')) });
    } else if (req.method === 'POST' && at === '/api/do') await operate(req, res);
    else no(res, 404, 'ありません。');
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      await answer(req, res);
    } catch (e) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const field = e instanceof Bad ? e.field : undefined;
      const body: OpError = { error: messageOf(e), ...(field === undefined ? {} : { field }) };
      json(res, e instanceof Bad ? 409 : 500, body);
    }
  };

  const server = http.createServer((req, res) => void handle(req, res));
  server.keepAliveTimeout = 30_000;
  await new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(o.port, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('入口を開けませんでした。');
  me = `127.0.0.1:${address.port}`;
  return { url: `http://${me}/#k=${key}`, close: () => server.close() };
}
