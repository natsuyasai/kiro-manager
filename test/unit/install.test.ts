import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { AddressBook, openAt, PORTS } from '../../src/server/address.ts';
import { openIn, openPath } from '../../src/shared/notices.ts';
import { keyIn, readUrl } from '../../src/ui/browser/shell.ts';
import { waitForStart } from '../../src/ui/browser/start.ts';
import { ROOT } from '../support/boot.ts';
import { Visitor } from '../support/visitor.ts';

const servers: http.Server[] = [];
const server = (): http.Server => {
  const s = http.createServer((_, res) => res.end('ok'));
  servers.push(s);
  return s;
};
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (s) => {
      await new Promise((next) => {
        s.close(next);
      });
    }),
  );
});
const home = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'kma-'));

const run = async (answers: (boolean | 'error')[], afterStop: boolean): Promise<number> => {
  let asked = 0;
  const alive = async (): Promise<boolean> => {
    const a = answers[asked++];
    if (a === undefined) throw new Error('聞きすぎ');
    if (a === 'error') throw new TypeError('Failed to fetch');
    return await Promise.resolve(a);
  };
  await waitForStart(alive, async () => await Promise.resolve(), afterStop);
  return asked;
};

/** 止まっている時の画面を渡すアプリ */
const visited = async (): Promise<{ v: Visitor; stop: () => Promise<void> }> => {
  const app = http.createServer((req, res) => {
    const file = path.join(ROOT, 'src/ui/public', path.basename(req.url ?? ''));
    res.end(fs.existsSync(file) && req.url !== '/' ? fs.readFileSync(file) : req.url);
  });
  await new Promise<void>((next) => {
    app.listen(0, '127.0.0.1', next);
  });
  const v = new Visitor();
  v.kept.set('kiro-manager-0.0.1', new Map());
  await v.first(`http://127.0.0.1:${(app.address() as AddressInfo).port}`);
  const stop = async (): Promise<void> => {
    app.closeAllConnections();
    await new Promise((next) => {
      app.close(next);
    });
  };
  return { v, stop };
};

describe('いつものアドレス', () => {
  test('初めに選んだ番号を覚え、種類ごとに分ける', async () => {
    const at = home();
    const first = await openAt(server(), new AddressBook(at, 'data'));
    expect(first.temporary).toBe(false);
    expect(first.port).toBeGreaterThanOrEqual(PORTS.from);
    expect(first.port).toBeLessThan(PORTS.to);
    const other = await openAt(server(), new AddressBook(at, 'practice'));
    expect(new AddressBook(at, 'data').port).toBe(first.port);
    expect(new AddressBook(at, 'practice').port).toBe(other.port);
    expect(new AddressBook(at, 'sample').port).toBeNull();
  });

  test('使われていたら、覚えた番号は変えずに、今回だけ別の番号で開く', async () => {
    const book = new AddressBook(home(), 'data');
    const { port } = await openAt(server(), book);
    const next = await openAt(server(), book);
    expect(next).toEqual({ port: expect.any(Number), temporary: true, wanted: port });
    expect(next.port).not.toBe(port);
    expect(book.port).toBe(port);
  });

  test('番号を指定すると、次からもそれを使う。使えなければ、開かない', async () => {
    const book = new AddressBook(home(), 'data');
    const busy = server();
    await new Promise<void>((next) => {
      busy.listen(0, '127.0.0.1', next);
    });
    const { port } = busy.address() as AddressInfo;
    await expect(openAt(server(), book, port)).rejects.toThrow('ほかのプログラムが使っています');
    await expect(openAt(server(), book, Number.NaN)).rejects.toThrow('--port');
    expect(book.port).toBeNull();
    await new Promise((next) => {
      busy.close(next);
    });
    expect(await openAt(server(), book, port)).toMatchObject({ port, temporary: false });
    expect(book.port).toBe(port);
    expect(await openAt(server(), book, 0)).toMatchObject({ temporary: true, wanted: null });
    expect(book.port).toBe(port);
  });

  test.each(['', '{', '{"data":"8080"}', '{"data":0}', '{"data":70000}'])(
    '記録が壊れていたら（%s）、選び直す',
    async (body) => {
      const at = home();
      fs.writeFileSync(path.join(at, 'address.json'), body);
      const book = new AddressBook(at, 'data');
      expect(book.port).toBeNull();
      expect((await openAt(server(), book)).temporary).toBe(false);
    },
  );
});

describe('URLの中の鍵', () => {
  const key = 'a'.repeat(32);
  test('#k= の後ろを取り出す', () => {
    expect(keyIn(`#k=${key}`)).toBe(key);
    for (const bad of ['', '#', '#k=', '#k=short', key, `#k=${key}<`])
      expect(keyIn(bad)).toBeNull();
  });
  test('同じアドレスのURLだけを受け取る', () => {
    const origin = 'http://127.0.0.1:30000';
    expect(readUrl(`  ${origin}/#k=${key}\n`, origin)).toEqual({ key });
    expect(readUrl(`#k=${key}`, origin)).toEqual({ key });
    expect(readUrl(`http://127.0.0.1:30001/#k=${key}`, origin)).toMatchObject({
      error: expect.stringContaining('アドレスが'),
    });
    expect(readUrl(origin, origin)).toMatchObject({ error: expect.stringContaining('鍵') });
  });
});

describe('起動を待つ', () => {
  test('答えるまで聞き続ける', async () => {
    expect(await run(['error', false, true], false)).toBe(3);
  });
  test('終了した後は、まだ動いているうちの返事では戻らない', async () => {
    expect(await run([true, true, 'error', true], true)).toBe(4);
  });
  test('画面を閉じたら、聞くのをやめる', async () => {
    let asked = 0;
    const stop = new AbortController();
    const alive = async (): Promise<boolean> => {
      if (++asked === 2) stop.abort();
      return await Promise.resolve(false);
    };
    await waitForStart(alive, async () => await Promise.resolve(), false, stop.signal);
    expect(asked).toBe(2);
  });
});

describe('サービスワーカー', () => {
  test('アプリの画面は覚えず、止まっている時の画面だけを覚える。前の版の分は消す', async () => {
    const { v, stop } = await visited();
    expect(v.kept.size).toBe(1);
    expect([...v.kept.values()].flatMap((files) => [...files.keys()])).toEqual([
      '/offline.html',
      '/offline.css',
      '/offline.js',
      '/icon.svg',
    ]);
    await stop();
    expect(await v.open()).toContain('start.cmd');
    expect(await (await v.ask('/offline.css'))?.text()).toContain('color-scheme');
  });

  test('アプリとの通信と、起動を待つ時の確認には、手を出さない', async () => {
    const { v, stop } = await visited();
    for (const at of ['/api/state', '/app.js']) expect(await v.ask(at)).toBeUndefined();
    expect(await v.ask('/icon.svg', { cache: 'no-store' })).toBeUndefined();
    await stop();
  });

  test('通知を押すと、最近使った画面を前に出して、開くものを伝える', async () => {
    const v = new Visitor();
    let closed = 0;
    const open = { project: 'j1', task: 't1' };
    const notification = { data: { keys: [], open }, close: () => closed++ };
    await v.happen('notificationclick', { notification });
    // 画面が1つもない時は、開くものをアドレスに書いて渡す
    expect(v.opened).toEqual([openPath(open)]);
    expect(openIn(new URL(v.opened[0] ?? '', 'http://x').search)).toEqual({ open });
    expect(openPath(null)).toBe('/');
    expect(openIn('')).toBeNull();
    expect(openIn('?open=%7B')).toEqual({ open: null });
    v.pages.push({ focused: 0, got: [] }, { focused: 0, got: [] });
    await v.happen('notificationclick', { notification });
    expect(v.pages).toEqual([
      { focused: 1, got: [{ type: 'open', open }] },
      { focused: 0, got: [] },
    ]);
    expect(v.opened).toHaveLength(1);
    expect(closed).toBe(2);
  });
});
