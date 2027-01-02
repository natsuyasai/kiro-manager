// 画面の入口。自分のPC（127.0.0.1）からだけ、起動ごとに変わる鍵を持つ画面だけを受け付ける。
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { FILE_MAX, tooBig } from '../shared/attached.ts';
import type { OpError } from '../shared/types.ts';
import { VERSION } from '../shared/version.ts';
import { readHave } from '../shared/wire.ts';
import { openAt } from './address.ts';
import type { Address, AddressBook } from './address.ts';
import { CONSOLE } from './common/entry.ts';
import { Bad, reasonOf } from './common/errors.ts';
import { asJson, asText, parseJson } from './common/json.ts';
import type { Manager } from './manager.ts';
import { isDoable } from './ops.ts';
import { pack } from './pack.ts';

const FILES: Readonly<Record<string, readonly [string, string]>> = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/app.css': ['app.css', 'text/css'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/icon-maskable-512.png': ['icon-maskable-512.png', 'image/png'],
};
/** インストールのためのもの。いつものアドレスで開いた時だけ渡す */
const INSTALL: typeof FILES = {
  '/sw.js': ['sw.js', 'text/javascript'],
  '/offline.html': ['offline.html', 'text/html'],
  '/offline.css': ['offline.css', 'text/css'],
  '/offline.js': ['offline.js', 'text/javascript'],
};
const MANIFEST = '/manifest.webmanifest';
const HEAD = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};
const WAIT_MS = 25_000;
const MAX_BODY = 1_000_000;
/** これより長い本文は、読み捨てもしない */
const DROP_BODY = 50_000_000;
/** 画面が受け取っていないターミナルの文字の上限 */
const MAX_LATE = 8_000_000;

export interface Serving {
  url: string;
  address: Address;
  close: () => void;
}

export interface ServeOptions {
  /** 画面のファイルを置いたフォルダ */
  pages: string;
  book: AddressBook;
  /** --portで指定された番号 */
  port: number | undefined;
  /** インストールする時の名前とアイコン */
  manifest: object;
  onQuit: () => void;
}

function reply(res: ServerResponse, code: number, body: Buffer | string, type: string): void {
  res.writeHead(code, {
    ...HEAD,
    'Content-Type': type.startsWith('image/') ? type : `${type}; charset=utf-8`,
  });
  res.end(body);
}
const json = (res: ServerResponse, code: number, body: unknown): void =>
  reply(res, code, JSON.stringify(body), 'application/json');
const no = (res: ServerResponse, code: number, error: string): void =>
  json(res, code, { error } satisfies OpError);

/** 本文を読む。長すぎたらnull。途中でやめると接続が切れ、理由が画面に届かないので、残りは読み捨てる */
async function readBytes(req: IncomingMessage, max: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part: unknown = chunk;
    const data = Buffer.isBuffer(part) ? part : Buffer.from(String(part));
    size += data.length;
    if (size > DROP_BODY) return null;
    if (size <= max) chunks.push(data);
  }
  return size > max ? null : Buffer.concat(chunks);
}
const readBody = async (req: IncomingMessage): Promise<string | null> =>
  (await readBytes(req, MAX_BODY))?.toString() ?? null;

export async function serve(m: Manager, o: ServeOptions): Promise<Serving> {
  const key = randomBytes(24).toString('base64url');
  const want = Buffer.from(key);
  let me = '';
  let fixed = false;

  /** 鍵のない相手にも渡す、中身の決まったファイル */
  const pageAt = (at: string): readonly [string, string] | undefined => {
    if (Object.hasOwn(FILES, at)) return FILES[at];
    return fixed && Object.hasOwn(INSTALL, at) ? INSTALL[at] : undefined;
  };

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
    } else if (isDoable(name)) json(res, 200, await m.do(name, args));
    else no(res, 400, '知らない操作です。');
  };

  /**
   * ターミナルの文字を、開いている間ずっと、1行に1つのJSONで渡す。
   * 画面が読むのをやめて、たまりすぎたら切る。画面は、つなぎ直して、今の画面から受け取る
   */
  const stream = (res: ServerResponse, id: string): void => {
    const begin = (): void => {
      if (res.headersSent) return;
      res.writeHead(200, { ...HEAD, 'Content-Type': 'application/x-ndjson; charset=utf-8' });
      res.flushHeaders();
    };
    const stop = m.watchTerm(id, (e) => {
      begin();
      if (res.writableLength > MAX_LATE) res.destroy();
      else res.write(`${JSON.stringify(e)}\n`);
    });
    if (stop === null) {
      no(res, 404, 'このターミナルは、もう閉じています。');
      return;
    }
    begin();
    res.on('close', stop);
  };

  /** 添付のファイル。名前はURLに、中身はそのまま本文に入っている */
  const attach = async (
    req: IncomingMessage,
    res: ServerResponse,
    param: (name: string) => string,
  ): Promise<void> => {
    if (req.headers['content-type'] !== 'application/octet-stream') {
      no(res, 415, '形式が違います。');
      return;
    }
    const data = await readBytes(req, FILE_MAX);
    if (data === null) no(res, 413, tooBig(param('name')));
    else json(res, 200, m.attach(param('project'), param('name'), data));
  };

  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.headers.host !== me) {
      no(res, 403, 'この入口は使えません。');
      return;
    }
    const url = new URL(req.url ?? '/', `http://${me}`);
    const at = url.pathname;
    const page = pageAt(at);
    if (req.method === 'GET' && page !== undefined) {
      reply(res, 200, fs.readFileSync(path.join(o.pages, page[0])), page[1]);
      return;
    }
    if (req.method === 'GET' && at === MANIFEST && fixed) {
      reply(res, 200, JSON.stringify(o.manifest), 'application/manifest+json');
      return;
    }
    if (!isMine(req)) {
      no(
        res,
        401,
        `この画面には、今の鍵がありません。${CONSOLE}に表示されたURLを開き直してください。`,
      );
      return;
    }
    if (req.headers.origin !== undefined && req.headers.origin !== `http://${me}`) {
      no(res, 403, 'ほかのページからは操作できません。');
      return;
    }
    if (req.headers['x-app'] !== VERSION) {
      no(res, 426, 'アプリが別の版に入れ替わりました。画面を再読み込みしてください。');
      return;
    }
    const param = (name: string): string => url.searchParams.get(name) ?? '';
    if (req.method === 'GET' && at === '/api/state') {
      if (url.searchParams.has('rev')) await m.wait(Number(param('rev')), WAIT_MS);
      const view = m.view(param('project'), !fixed);
      // 画面は、持っている部分の印を付けて求める。同じ部分は送らない。印がなければ、全部を送る
      const have = req.headers['x-have'];
      if (typeof have === 'string') reply(res, 200, pack(view, readHave(have)), 'application/json');
      else json(res, 200, view);
    } else if (req.method === 'GET' && at === '/api/hello') {
      json(res, 200, {});
    } else if (req.method === 'GET' && at === '/api/past') {
      // 作業か依頼か、渡したファイルだけの分を頼まれた時は、その分だけを返す
      const part =
        param('task') !== ''
          ? { task: param('task') }
          : param('job') !== ''
            ? { job: param('job') }
            : param('files') === ''
              ? undefined
              : ({ files: true } as const);
      json(res, 200, m.past(param('project'), param('before'), param('from'), part));
    } else if (req.method === 'GET' && at === '/api/find') {
      json(res, 200, m.find(param('q')));
    } else if (req.method === 'GET' && at === '/api/thought') {
      json(res, 200, m.thought(param('id')));
    } else if (req.method === 'GET' && at === '/api/content') {
      json(
        res,
        200,
        param('project') === ''
          ? m.content(param('id'), param('file'))
          : m.given(param('project'), param('id')),
      );
    } else if (req.method === 'GET' && at === '/api/diff') {
      json(res, 200, { text: await m.diff(param('id'), param('file')) });
    } else if (req.method === 'GET' && at === '/api/file') {
      const file = m.file(param('project'), param('id'));
      if (file === null) no(res, 404, 'このファイルは、もうありません。');
      else reply(res, 200, file.data, file.type);
    } else if (req.method === 'GET' && at === '/api/term') stream(res, param('id'));
    else if (req.method === 'POST' && at === '/api/attach') await attach(req, res, param);
    else if (req.method === 'POST' && at === '/api/do') await operate(req, res);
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
      // 入力の誤りや今はできない操作のほかは、英語の理由をそのまま出さずに、アプリの中の誤りとして伝える
      const body: OpError = { error: reasonOf(e), ...(field === undefined ? {} : { field }) };
      json(res, e instanceof Bad ? 409 : 500, body);
    }
  };

  const server = http.createServer((req, res) => void handle(req, res));
  server.keepAliveTimeout = 30_000;
  const address = await openAt(server, o.book, o.port);
  me = `127.0.0.1:${address.port}`;
  fixed = !address.temporary;
  return { url: `http://${me}/#k=${key}`, address, close: () => server.close() };
}
