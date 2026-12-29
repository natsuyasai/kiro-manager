// シナリオには書かない、作りの細かい所。前の版の記録、リンク、引数の守り。
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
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
