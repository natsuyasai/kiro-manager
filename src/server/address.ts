// いつも同じアドレスで開くための決まり。番号は初めて起動した時に選び、このPCの利用者のフォルダに覚える。
// 固定の番号にすると、ほかの利用者の同じアプリや、待ち伏せるプログラムとぶつかりやすい。
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { asJson, parseJson } from './common/json.ts';

/** OSが一時的に使う番号（49152から）と、よく使われる番号を避ける */
export const PORTS = { from: 20_000, to: 40_000 } as const;
const TRIES = 30;
const WAIT_MS = 300;

/** 本番、サンプル、練習は、別のアプリとして扱う */
export type Mode = 'data' | 'sample' | 'practice';

export interface Address {
  port: number;
  /** いつものアドレスが使えず、今回だけ別のアドレスで開いた */
  temporary: boolean;
  /** 使えなかった、いつもの番号 */
  wanted: number | null;
}

const isPort = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 65_536;

export class AddressBook {
  readonly #file: string;
  readonly #mode: Mode;

  constructor(home: string, mode: Mode) {
    this.#file = path.join(home, 'address.json');
    this.#mode = mode;
  }

  #all(): Record<string, unknown> {
    try {
      return asJson(parseJson(fs.readFileSync(this.#file, 'utf8')));
    } catch {
      return {};
    }
  }

  get port(): number | null {
    const saved = this.#all()[this.#mode];
    return isPort(saved) ? saved : null;
  }

  save(port: number): void {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    fs.writeFileSync(this.#file, `${JSON.stringify({ ...this.#all(), [this.#mode]: port })}\n`);
  }
}

/** その番号で待ち受ける。使えない番号ならfalse */
async function listen(server: http.Server, port: number): Promise<boolean> {
  return await new Promise((resolve, reject) => {
    const failed = (e: NodeJS.ErrnoException): void => {
      // EACCESは、Windowsがほかの用途に取り置いている番号
      if (e.code === 'EADDRINUSE' || e.code === 'EACCES') resolve(false);
      else reject(e);
    };
    server.once('error', failed);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', failed);
      resolve(true);
    });
  });
}

const portOf = (server: http.Server): number => {
  const at = server.address();
  if (at === null || typeof at === 'string') throw new Error('入口を開けませんでした。');
  return at.port;
};

async function once(server: http.Server, wanted: number | null): Promise<Address> {
  await listen(server, 0);
  return { port: portOf(server), temporary: true, wanted };
}

/** askedは、--portで指定された番号。0なら、今回だけ空いている番号を使う */
export async function openAt(
  server: http.Server,
  book: AddressBook,
  asked?: number,
): Promise<Address> {
  if (asked === 0) return await once(server, null);
  if (asked !== undefined) {
    if (!isPort(asked)) throw new Error('--port には、1から65535までの番号を指定してください。');
    if (!(await listen(server, asked)))
      throw new Error(
        `番号 ${asked} は、ほかのプログラムが使っています。別の番号を指定してください。`,
      );
    book.save(asked);
    return { port: asked, temporary: false, wanted: asked };
  }
  const { port } = book;
  if (port !== null) {
    // 終わりかけのプログラムが、まだ持っていることがある
    for (let i = 0; i < 3; i++) {
      if (await listen(server, port)) return { port, temporary: false, wanted: port };
      await sleep(WAIT_MS);
    }
    return await once(server, port);
  }
  for (let i = 0; i < TRIES; i++) {
    const next = randomInt(PORTS.from, PORTS.to);
    if (!(await listen(server, next))) continue;
    book.save(next);
    return { port: next, temporary: false, wanted: next };
  }
  return await once(server, null);
}
