import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { git, PLAIN, withTool } from './boot.ts';

describe.concurrent('プロジェクトと場所', () => {
  test('名前のフォルダがルートに作られ、外しても消えない', async () => {
    await withTool({}, async (x) => {
      const root = path.join(x.data, 'projects');
      expect(fs.readdirSync(root)).toEqual(['既定']);
      const { id } = await x.do('newProject', { name: 'ECサイト' });
      fs.writeFileSync(path.join(root, 'ECサイト', 'メモ.txt'), 'x');
      await expect(x.do('newProject', { name: 'ecサイト' })).rejects.toThrow('同じ名前');
      await expect(x.do('newProject', { name: 'CON' })).rejects.toThrow('[name]');
      await x.do('renameProject', { id, name: '店のサイト' });
      expect(fs.readFileSync(path.join(root, '店のサイト', 'メモ.txt'), 'utf8')).toBe('x');
      await x.do('hideProject', { id });
      expect((await x.view()).projects.map((p) => p.name)).toEqual(['既定']);
      expect(fs.existsSync(path.join(root, '店のサイト', 'メモ.txt'))).toBe(true);
      // 同じ名前で作ると、前の記録ごと戻る
      expect(await x.do('newProject', { name: '店のサイト' })).toEqual({ id });
      const [first] = (await x.view()).projects;
      await x.do('hideProject', { id });
      await expect(x.do('hideProject', { id: first?.id ?? '' })).rejects.toThrow('最後の1つ');
    });
  });

  test('外へのリンクになっている名前は、プロジェクトにしない', async () => {
    await withTool({}, async (x) => {
      const out = path.join(x.home, 'out');
      fs.mkdirSync(out);
      fs.symlinkSync(out, path.join(x.data, 'projects', 'リンク'));
      await expect(x.do('newProject', { name: 'リンク' })).rejects.toThrow('リンク');
    });
  });

  test('場所を先に調べて登録し、直し、外せる', async () => {
    await withTool({}, async (x) => {
      x.project = (await x.view()).projects[0]?.id ?? '';
      const { project } = x;
      const back = path.join(x.data, 'places/backend');
      const seen = await x.do('look', { project, dir: back });
      expect(seen).toMatchObject({
        name: 'backend',
        git: { sub: '', base: 'main' },
        test: 'npm test',
      });
      const input = { ...PLAIN, name: 'back', base: 'main' };
      const { id } = await x.do('addPlace', { project, dir: back, ...input });
      await expect(x.do('addPlace', { project, dir: back, ...input, name: 'x' })).rejects.toThrow(
        '[dir]',
      );
      await expect(x.do('savePlace', { id, ...input, base: '--all' })).rejects.toThrow('[base]');
      await x.do('savePlace', { id, ...input, about: '注文のAPI' });
      expect((await x.view()).places[0]).toMatchObject({ about: '注文のAPI' });
      await x.do('removePlace', { id });
      expect((await x.view()).places).toEqual([]);
      for (const dir of [
        '/',
        '/etc',
        x.home,
        path.join(x.data, 'keep'),
        '/ない',
        'a/b',
        '//server/x',
      ]) {
        await expect(x.do('look', { project, dir })).rejects.toThrow('[dir]');
      }
    });
  });

  test('リポジトリの中のフォルダと、Gitに入っていないフォルダを見分ける', async () => {
    await withTool({}, async (x) => {
      const project = (await x.view()).projects[0]?.id ?? '';
      const back = path.join(x.data, 'places/backend');
      const sub = await x.do('look', { project, dir: path.join(back, 'src') });
      expect(sub.git).toMatchObject({ sub: 'src' });
      fs.mkdirSync(path.join(back, '下書き'));
      const out = await x.do('look', { project, dir: path.join(back, '下書き') });
      expect(out.git).toBeNull();
      expect(out.notes[0]).toContain('Gitに入っていない');
      const none = path.join(x.home, `空${randomBytes(2).toString('hex')}`);
      fs.mkdirSync(none);
      git(none, 'init', '-q');
      const empty = await x.do('look', { project, dir: none });
      expect(empty.git).toBeNull();
      expect(empty.notes[0]).toContain('コミットが1つもない');
    });
  });

  test('同じ場所の案が2つあっても、場所は1つだけ登録する', async () => {
    await withTool({}, async (x) => {
      await x.ask(2);
      await x.task(await x.start('research'), 'done');
      await x.until((v) => v.projects[0]?.finish, '終わり');
      await x.ask(2);
      await x.task(await x.start('research'), 'done');
      expect((await x.view()).places).toHaveLength(1);
    });
  });
});
