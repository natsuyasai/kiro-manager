// シナリオには書かない、作りの細かい所。前の版の記録、リンク、引数の守り。
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { expect, test, vi } from 'vitest';
import { httpClient } from '../../src/ui/common/client.ts';
import { WIN } from '../../src/server/common/proc.ts';
import { fakeKiro, PLAIN, TMP, withTool } from '../support/boot.ts';

test('外へのリンクになっている名前は、プロジェクトにしない', async () => {
  await withTool({}, async (x) => {
    const out = path.join(x.home, 'out');
    fs.mkdirSync(out);
    fs.symlinkSync(out, path.join(x.data, 'projects', 'リンク'));
    await expect(x.do('newProject', { name: 'リンク', folder: 'リンク' })).rejects.toThrow(
      'リンク',
    );
  });
});

test('添付を外す時に、プロジェクトの番号の代わりにパスを渡しても、添付の置き場所の外は消さない', async () => {
  await withTool({}, async (x) => {
    const mine = path.join(x.home, '大事', 'f1');
    fs.mkdirSync(mine, { recursive: true });
    fs.writeFileSync(path.join(mine, 'メモ.txt'), '消さない');
    const project = path.relative(path.join(x.data, 'attached'), path.dirname(mine));
    await expect(x.do('dropFile', { project, id: 'f1' })).rejects.toThrow(
      'プロジェクトが見つかりません',
    );
    expect(fs.readFileSync(path.join(mine, 'メモ.txt'), 'utf8')).toBe('消さない');
  });
});

test('ブランチの名前に、gitのオプションを渡せない', async () => {
  await withTool({}, async (x) => {
    const project = (await x.view()).projects[0]?.id ?? '';
    const dir = path.join(x.data, 'places/backend');
    const input = { ...PLAIN, name: 'back', base: 'main' };
    const { id } = await x.do('addPlace', { project, dir, ...input });
    await expect(x.do('savePlace', { id, ...input, base: '--all' })).rejects.toThrow('[base]');
  });
});

test('前の版の記録を引き継ぎ、起動し直すと自動承認はオフに戻る', async () => {
  const home = path.join(TMP, randomBytes(4).toString('hex'));
  fs.mkdirSync(home);
  const root = path.join(home, 'projects');
  const args = ['--kiro', fakeKiro(home), '--root', root];
  await withTool({ home, args }, async (x) => {
    await x.makeFirst();
    x.project = (await x.view()).projects[0]?.id ?? '';
    await x.do('setAuto', { project: x.project, on: true });
  });
  // 2.1の記録の形にする。新しい項目はなく、初めのプロジェクトは「既定」
  fs.renameSync(path.join(root, 'my-project'), path.join(root, '既定'));
  const db = new DatabaseSync(path.join(home, 'data', 'ledger.sqlite'));
  const edit = (kind: string, change: (o: Record<string, unknown>) => void): void => {
    for (const row of db.prepare('SELECT id,json FROM doc WHERE kind=?').all(kind)) {
      if (row['id'] === 'seq') continue;
      const o = JSON.parse(String(row['json'])) as Record<string, unknown>;
      change(o);
      db.prepare('UPDATE doc SET json=? WHERE kind=? AND id=?').run(
        JSON.stringify(o),
        kind,
        String(row['id']),
      );
    }
  };
  edit('kv', (o) => {
    delete o['sendKey'];
    delete o['theme'];
    o['max'] = 3;
  });
  edit('project', (o) => {
    delete o['autoTold'];
    delete o['named'];
    Object.assign(o, { name: '既定', dir: path.join(root, '既定') });
  });
  db.close();
  await withTool({ home, args }, async (x) => {
    const v = await x.view();
    expect(v.settings).toMatchObject({ max: 3, sendKey: 'enter', theme: 'system' });
    expect(v.projects).toEqual([
      expect.objectContaining({
        name: 'マイプロジェクト',
        dir: path.join(root, '既定'),
        auto: false,
      }),
    ]);
    // 自分で付けた名前は、次に起動しても変えない
    await x.do('renameProject', { id: v.projects[0]?.id ?? '', name: '既定' });
    await x.do('setTheme', { theme: 'dark' });
    expect(v.settings.tree).toBe(true);
    await x.do('setTree', { open: false });
    await x.do('setSettings', { ...v.settings, sendKey: 'ctrl-enter' });
  });
  await withTool({ home, args }, async (x) => {
    const v = await x.view();
    expect(v.projects[0]?.name).toBe('既定');
    expect(v.settings).toMatchObject({ theme: 'dark', sendKey: 'ctrl-enter', tree: false });
  });
});

test('画面の通信は、変わった部分だけを受け取って合わせ、答えが前後しても、全部と同じ内容を返す', async () => {
  await withTool({}, async (x) => {
    const own = globalThis.fetch;
    /** 画面は、開いたアドレスへの相対パスで求める */
    const asked: string[] = [];
    /** 答えを画面に渡す前に、これが終わるのを待つ */
    const waits = new Map<string, Promise<void>>();
    const slow = async (at: string): Promise<void> => {
      for (const [part, wait] of waits) if (at.includes(part)) await wait;
    };
    vi.stubGlobal('fetch', async (at: string, init?: RequestInit) => {
      // テストの道具は、アドレスの全部を書いて求める
      if (!at.startsWith('/')) return await own(at, init);
      const headers = new Headers(init?.headers);
      asked.push(headers.get('x-have') ?? '');
      headers.set('connection', 'close');
      const answer = await own(x.url + at, { ...init, headers });
      await slow(at);
      return answer;
    });
    try {
      const client = httpClient(() => x.key);
      await x.makeFirst();
      const { id: other } = await x.do('newProject', { name: '別の仕事', folder: 'other' });
      x.project = (await x.view()).projects[0]?.id ?? '';
      /** 進んでいる間は、落ち着くまで比べ直す */
      const same = async (project: string): Promise<void> => {
        x.project = project;
        await expect
          .poll(async () => isDeepStrictEqual(await client.view(project), await x.view()))
          .toBe(true);
      };
      const first = x.project;
      await same(first);
      await x.do('say', { project: first, text: 'こんにちは' });
      await x.until(
        (v) => v.msgs.some((m) => m.who === 'main') && v.projects[0]?.main === 'idle',
        '返事',
      );
      await same(first);
      // 初めは何も持たず、2回目からは、持っている部分の印を付けて求めている
      expect(asked[0]).toBe('-');
      expect(asked.at(-1)).toMatch(/msgs=[\w-]+/);
      // 2つのプロジェクトを続けて求め、先に求めたほうの答えが後から届く
      await same(other);
      const { promise: held, resolve: release } = Promise.withResolvers<void>();
      waits.set(`project=${other}`, held);
      const late = client.view(other);
      const a = await client.view(first);
      expect(a.of).toBe(first);
      expect(a.msgs.length).toBeGreaterThan(0);
      release();
      // 遅れた答えは、省いた部分が今持っている分と合わない。全部を受け取り直して、正しい内容になる
      const b = await late;
      expect(b.of).toBe(other);
      expect(b.msgs).toEqual([]);
      expect(asked.at(-1)).toBe('-');
      await same(other);
      await same(first);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// 大文字と小文字を区別するPCでは、大文字と小文字だけが違うフォルダは、別のフォルダ
test.runIf(!WIN)('大文字と小文字だけが違うフォルダは、別のプロジェクトになる', async () => {
  await withTool({}, async (x) => {
    const [small, large] = ['proj', 'Proj'].map((d) => path.join(x.home, 'w', d));
    fs.mkdirSync(path.join(x.home, 'w'));
    const first = await x.do('newProject', { name: '小文字', folder: '', dir: small ?? '' });
    const second = await x.do('newProject', { name: '大文字', folder: '', dir: large ?? '' });
    expect(second.id).not.toBe(first.id);
    const { projects } = await x.view();
    expect(projects.find((p) => p.id === first.id)).toMatchObject({ name: '小文字', dir: small });
    expect(projects.find((p) => p.id === second.id)).toMatchObject({ name: '大文字', dir: large });
  });
});

test.runIf(!WIN)('大文字と小文字だけが違うフォルダは、別のワークスペースになる', async () => {
  await withTool({}, async (x) => {
    const project = (await x.view()).projects[0]?.id ?? '';
    x.project = project;
    const [small, large] = ['api', 'Api'].map((d) => path.join(x.home, 'w', d));
    for (const dir of [small, large]) fs.mkdirSync(dir ?? '', { recursive: true });
    await x.do('addPlace', { project, dir: large ?? '', ...PLAIN, name: '大文字' });
    await x.do('addPlace', { project, dir: small ?? '', ...PLAIN, name: '小文字' });
    const { places } = await x.view();
    expect(places.map((p) => p.dir)).toEqual(expect.arrayContaining([large, small]));
  });
});
