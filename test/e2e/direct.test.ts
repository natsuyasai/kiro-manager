import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import type { NewSession } from '../../src/shared/types.ts';
import { fakeKiro, PLAIN, TMP, withTool } from './boot.ts';
import type { Tool } from './boot.ts';

const session = async (x: Tool, o: Partial<NewSession>): Promise<string> => {
  const v = await x.view();
  x.project = v.projects[0]?.id ?? '';
  const base = { project: x.project, place: null, folder: null, done: '', later: false };
  const { id } = await x.do('newSession', { ...base, kind: 'work', goal: 'メモをまとめる', ...o });
  return id;
};
const memo = (x: Tool): NewSession['folder'] => ({
  ...PLAIN,
  name: 'メモ',
  dir: path.join(x.data, 'places/打ち合わせメモ'),
});
const back = (x: Tool): NewSession['folder'] => ({
  ...PLAIN,
  name: 'back',
  base: 'main',
  dir: path.join(x.data, 'places/backend'),
});

describe.concurrent('左のツリーから直接始めるセッション', () => {
  test('同じ決まりで動き、メインセッションは起こさない', async () => {
    await withTool({}, async (x) => {
      const id = await session(x, { folder: memo(x) });
      // 許可は、直接始めた時も聞く
      await x.until((v) => v.asks[0], '許可');
      const auto = x.auto();
      const t = await x.task(id, 'check');
      expect(t).toMatchObject({ direct: true, title: 'メモをまとめる', kind: 'work' });
      const v = await x.view();
      expect(v.projects[0]).toMatchObject({ main: 'idle', started: false });
      expect(v.projects[0]?.waiting).toBeGreaterThan(0);
      expect(v.tree[0]?.job).toBe(v.projects[0]?.jobs?.[0]?.id);
      expect(v.projects[0]?.jobs?.[0]?.direct).toBe(true);
      // 画面の文に、内部の番号を出さない
      expect(v.msgs.filter((m) => m.to === 'main').some((m) => /\bt\d+\b/.test(m.text))).toBe(
        false,
      );
      // Gitのないフォルダで変更できるのは1つだけ。始められない時は、開始待ちにできる
      const [place] = v.places;
      const more = { place: place?.id ?? '', goal: '見出しを直す' };
      await expect(session(x, more)).rejects.toThrow('「メモをまとめる」を完了か中止に');
      const later = await session(x, { ...more, later: true });
      await x.task(later, 'proposed');
      expect(await session(x, { ...more, kind: 'research' })).toMatch(/^t\d+$/);
      auto.stop();
    });
  });

  test('足りない内容と、使えないフォルダを断る', async () => {
    await withTool({}, async (x) => {
      await expect(session(x, { goal: ' ' })).rejects.toThrow('[goal]');
      await expect(session(x, {})).rejects.toThrow('ワークスペースを選んで');
      const away = { ...PLAIN, name: 'x', dir: '/etc' };
      await expect(session(x, { folder: away })).rejects.toThrow('使えません');
      expect((await x.view()).tasks).toEqual([]);
    });
  });
});

describe.concurrent('自動承認', () => {
  test('オンの間だけ、そのプロジェクトのコマンドを許可し、記録に残す', async () => {
    await withTool({}, async (x) => {
      const other = await x.do('newProject', { name: '別', folder: 'other' });
      const v = await x.view();
      x.project = v.projects[0]?.id ?? '';
      expect(v.projects.map((p) => p.auto)).toEqual([false, false]);
      await x.do('setAuto', { project: x.project, on: true });
      expect((await x.view()).projects.map((p) => p.auto)).toEqual([true, false]);
      const id = await session(x, { folder: back(x), goal: '配送日を返す' });
      const t = await x.task(id, 'check');
      expect(t.report?.status).toBe('done');
      const { perms } = await x.view();
      expect(perms.length).toBeGreaterThan(1);
      for (const p of perms) expect(p).toMatchObject({ yes: true, by: '自動承認', label: 'back' });
      // 「常に許可」は一度も返さない
      expect(fs.existsSync(path.join(x.data, 'practice-ALWAYS'))).toBe(false);
      // ほかのプロジェクトには効かない
      x.project = other.id;
      const base = { project: other.id, place: null, done: '', later: false } as const;
      await x.do('newSession', { ...base, folder: back(x), kind: 'work', goal: '同じこと' });
      await x.until((w) => w.asks[0], '別のプロジェクトの許可');
    });
  });

  test('判断できないコマンドは聞き、途中でオンやオフにしても、待っているものは許可しない', async () => {
    await withTool({}, async (x) => {
      const id = await session(x, { folder: memo(x) });
      // メモのまとめは node -e を使う。これは自動承認の対象外
      const waiting = await x.until((v) => v.asks[0], '許可');
      await x.do('setAuto', { project: x.project, on: true });
      await sleep(400);
      expect((await x.view()).asks.map((a) => a.id)).toEqual([waiting.id]);
      await x.do('permit', { id: waiting.id, yes: true, remember: false });
      await x.task(id, 'check');
      await x.do('accept', { id });
      const again = await session(x, { place: (await x.view()).places[0]?.id ?? '' });
      const asked = await x.until((v) => v.asks[0], '対象外の許可');
      expect(asked.care[0]).toContain('自動承認の対象外');
      await x.do('setAuto', { project: x.project, on: false });
      await sleep(400);
      const v = await x.view();
      expect(v.asks.map((a) => a.id)).toEqual([asked.id]);
      expect(v.tasks.find((t) => t.id === again)?.state).toBe('running');
    });
  });

  test('プッシュは、オンでも拒否する', async () => {
    await withTool({ bad: 'push' }, async (x) => {
      x.project = (await x.view()).projects[0]?.id ?? '';
      await x.do('setAuto', { project: x.project, on: true });
      const id = await session(x, { folder: back(x) });
      expect((await x.task(id, 'blocked')).why).toContain('プッシュ');
    });
  });
});

test('前の版の記録を引き継ぎ、起動し直すと自動承認はオフに戻る', async () => {
  const home = path.join(TMP, randomBytes(4).toString('hex'));
  fs.mkdirSync(home);
  const root = path.join(home, 'projects');
  const args = ['--kiro', fakeKiro(home), '--root', root];
  await withTool({ home, args }, async (x) => {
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
    await x.do('setSettings', { ...v.settings, sendKey: 'ctrl-enter' });
  });
  await withTool({ home, args }, async (x) => {
    const v = await x.view();
    expect(v.projects[0]?.name).toBe('既定');
    expect(v.settings).toMatchObject({ theme: 'dark', sendKey: 'ctrl-enter' });
  });
});
