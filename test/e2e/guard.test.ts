import http from 'node:http';
import os from 'node:os';
import { describe, expect, test } from 'vitest';
import { VERSION } from '../../src/shared/version.ts';
import { launch, withTool } from '../support/boot.ts';
import type { Tool } from '../support/boot.ts';

interface Answer {
  code: number;
  headers: http.IncomingHttpHeaders;
}

/** 見出しを好きに変えて送る（fetchではHostを変えられない） */
async function send(x: Tool, options: http.RequestOptions): Promise<Answer> {
  const { port } = new URL(x.url);
  return await new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port, path: '/api/state', ...options }, (r) => {
      r.resume();
      r.on('end', () => {
        resolve({ code: r.statusCode ?? 0, headers: r.headers });
      });
    });
    q.on('error', reject);
    q.end();
  });
}

describe('入口の守り', () => {
  test('鍵、接続先の名前、送り元を確かめる', async () => {
    await withTool({}, async (x) => {
      const key = { 'x-key': x.key, 'x-app': VERSION };
      expect((await send(x, {})).code).toBe(401);
      expect((await send(x, { headers: { 'x-key': 'a'.repeat(32) } })).code).toBe(401);
      expect((await send(x, { headers: { ...key, host: 'evil.example' } })).code).toBe(403);
      expect((await send(x, { headers: { ...key, origin: 'http://evil.example' } })).code).toBe(
        403,
      );
      expect((await send(x, { headers: key })).code).toBe(200);
      const page = await send(x, { path: '/' });
      expect(page.code).toBe(200);
      expect(page.headers['content-security-policy']).toContain("default-src 'none'");
      expect(page.headers['access-control-allow-origin']).toBeUndefined();
      expect((await x.fetch('/../app.ts')).status).toBe(404);
    });
  });

  test('知らない操作と、形の違う引数を断る', async () => {
    await withTool({}, async (x) => {
      expect((await x.raw('close', {})).status).toBe(400);
      expect((await x.raw('constructor', {})).status).toBe(400);
      expect((await x.raw('setRoot', { root: '/tmp' })).status).toBe(400);
      const r = await x.raw('permit', { id: 'a', yes: 'はい', remember: false });
      expect(r.status).toBe(409);
      expect(await r.json()).toMatchObject({ error: expect.stringContaining('yes') });
      const plain = await x.fetch('/api/do', { method: 'POST', body: '{"op":"quit"}' });
      expect(plain.status).toBe(415);
      for (const n of [600_000, 3_000_000]) {
        // 途中で接続を切らず、理由を最後まで返す
        const long = await x.raw('say', { project: 'j1', text: 'あ'.repeat(n) });
        expect(long.status).toBe(413);
        expect(await long.json()).toMatchObject({ error: expect.stringContaining('文字数') });
      }
    });
  });

  test('ほかのPC向けの入口は開かない', async () => {
    await withTool({}, async (x) => {
      const nets = Object.values(os.networkInterfaces()).flat();
      const other = nets.find((n) => n?.family === 'IPv4' && !n.internal)?.address;
      if (other === undefined) return;
      const { port } = new URL(x.url);
      await expect(fetch(`http://${other}:${port}/`)).rejects.toThrow('fetch failed');
    });
  });

  test('2つ同時には動かない', async () => {
    const args = ['--sample', '--kiro', process.execPath];
    await withTool({ args }, async (x) => {
      const y = await launch({ args, home: x.home });
      expect(y.output()).toContain('すでに起動しています');
      expect(y.process.exitCode).toBe(1);
    });
  });
});
