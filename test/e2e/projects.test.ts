import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { fakeKiro, git, PLAIN, TMP, withTool } from './boot.ts';

describe.concurrent('プロジェクトと場所', () => {
  test('名前のフォルダがルートに作られ、外しても消えない', async () => {
    await withTool({}, async (x) => {
      const root = path.join(x.data, 'projects');
      expect(fs.readdirSync(root)).toEqual(['my-project']);
      const { id } = await x.do('newProject', { name: 'ECサイト', folder: 'ECサイト' });
      fs.writeFileSync(path.join(root, 'ECサイト', 'メモ.txt'), 'x');
      await expect(x.do('newProject', { name: 'ecサイト', folder: 'ecサイト' })).rejects.toThrow(
        '同じ名前',
      );
      await expect(x.do('newProject', { name: 'CON', folder: 'CON' })).rejects.toThrow('[folder]');
      await expect(x.do('newProject', { name: '別', folder: 'ecサイト' })).rejects.toThrow(
        '[folder]',
      );
      await x.do('moveProject', { id, folder: '店のサイト' });
      expect((await x.view()).projects.map((p) => p.name)).toEqual([
        'マイプロジェクト',
        'ECサイト',
      ]);
      expect(fs.readFileSync(path.join(root, '店のサイト', 'メモ.txt'), 'utf8')).toBe('x');
      await x.do('hideProject', { id });
      expect((await x.view()).projects.map((p) => p.name)).toEqual(['マイプロジェクト']);
      expect(fs.existsSync(path.join(root, '店のサイト', 'メモ.txt'))).toBe(true);
      // 同じ名前で作ると、前の記録ごと戻る
      expect(await x.do('newProject', { name: '店のサイト', folder: '店のサイト' })).toEqual({
        id,
      });
      const [first] = (await x.view()).projects;
      await x.do('hideProject', { id });
      await expect(x.do('hideProject', { id: first?.id ?? '' })).rejects.toThrow('最後の1つ');
    });
  });

  test('表示名とフォルダ名は別々に変えられる', async () => {
    await withTool({}, async (x) => {
      const root = path.join(x.data, 'projects');
      const { id } = await x.do('newProject', { name: 'A社: 注文/在庫', folder: 'a-shop' });
      expect(fs.readdirSync(root).toSorted()).toEqual(['a-shop', 'my-project']);
      const now = async (): Promise<[string, string]> => {
        const p = (await x.view()).projects.find((q) => q.id === id);
        return [p?.name ?? '', path.basename(p?.dir ?? '')];
      };
      await x.do('renameProject', { id, name: 'A社の注文' });
      expect(await now()).toEqual(['A社の注文', 'a-shop']);
      await x.do('moveProject', { id, folder: 'order' });
      expect(await now()).toEqual(['A社の注文', 'order']);
      expect(fs.readdirSync(root).toSorted()).toEqual(['my-project', 'order']);
      await expect(x.do('renameProject', { id, name: 'マイプロジェクト' })).rejects.toThrow(
        '[name]',
      );
      await expect(x.do('moveProject', { id, folder: 'my-project' })).rejects.toThrow('[folder]');
    });
  });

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
      expect(out.notes[0]).toContain('Gitで管理していない');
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

  test('保存先ごと動かしても、続きから使える', async () => {
    const home = path.join(TMP, randomBytes(4).toString('hex'));
    const old = path.join(home, 'old', 'projects');
    fs.mkdirSync(path.join(old, 'メモ'), { recursive: true });
    fs.writeFileSync(path.join(old, 'メモ', 'a.txt'), '- 決まったこと\n');
    fs.mkdirSync(path.join(old, '店', 'api'), { recursive: true });
    const api = path.join(old, '店', 'api');
    fs.writeFileSync(path.join(api, 'a.txt'), '- 決まったこと\n');
    git(api, 'init', '-q', '-b', 'main');
    git(api, 'add', '-A');
    git(api, '-c', 'user.name=a', '-c', 'user.email=a@example.invalid', 'commit', '-qm', '初め');
    const kiro = ['--kiro', fakeKiro(home)];
    let ids: string[] = [];
    let work = '';
    await withTool({ home, args: [...kiro, '--root', old] }, async (x) => {
      const memo = await x.do('newProject', { name: 'メモ', folder: 'メモ' });
      const shop = await x.do('newProject', { name: '店', folder: '店' });
      ids = [memo.id, shop.id];
      const auto = x.auto();
      x.project = shop.id;
      await x.do('say', { project: shop.id, text: `「${api}」のメモをまとめて。` });
      await x.task(await x.start('work'), 'check');
      x.project = memo.id;
      await x.do('say', {
        project: memo.id,
        text: `「${path.join(old, 'メモ')}」のメモをまとめて。`,
      });
      work = await x.start('work');
      await x.task(work, 'check');
      auto.stop();
    });
    // 何も動かしていなければ、別の場所から開いても同じ所を使う
    await withTool({ home, args: kiro }, async (x) => {
      expect((await x.view()).settings.root).toBe(old);
    });
    const next = path.join(home, 'kiro-projects');
    fs.renameSync(old, next);
    fs.rmSync(path.join(home, 'old'), { recursive: true });
    await withTool({ home, args: [...kiro, '--root', next] }, async (x) => {
      const v = await x.view();
      expect(v.projects.map((p) => [p.name, p.dir])).toEqual([
        ['マイプロジェクト', path.join(next, 'my-project')],
        ['メモ', path.join(next, 'メモ')],
        ['店', path.join(next, '店')],
      ]);
      const [memo = '', shop = ''] = ids;
      x.project = memo;
      expect((await x.view()).msgs.some((m) => m.who === 'user')).toBe(true);
      expect((await x.view()).places[0]?.dir).toBe(path.join(next, 'メモ'));
      // 前の版で変えたファイルも、動かした先で戻せる
      const undone = await x.do('undo', { id: work, files: ['まとめ.md'], force: false });
      expect(undone.done).toEqual(['まとめ.md']);
      expect(fs.existsSync(path.join(next, 'メモ', 'まとめ.md'))).toBe(false);
      // Gitの写しと、動かしたリポジトリとのつながりも直っている
      x.project = shop;
      const [area] = (await x.view()).areas;
      const list = git(path.join(next, '店', 'api'), 'worktree', 'list', '--porcelain');
      expect(list).toContain(area?.dir);
      expect(git(area?.dir ?? '', 'status', '--short')).toContain('?? まとめ.md');
    });
  });

  test('フォルダ名を変えると、その中の場所の記録も付いていく', async () => {
    await withTool({}, async (x) => {
      const { id } = await x.do('newProject', { name: '店', folder: '店' });
      const root = path.join(x.data, 'projects');
      x.project = id;
      await x.do('addPlace', { project: id, dir: path.join(root, '店'), ...PLAIN, name: '店' });
      await x.do('moveProject', { id, folder: 'shop' });
      expect((await x.view()).places[0]?.dir).toBe(path.join(root, 'shop'));
    });
  });

  test('返答が終わったら、途中の文を残さない', async () => {
    await withTool({}, async (x) => {
      await x.ask(2);
      await x.until((v) => v.tasks[0]?.state === 'proposed', '案');
      await sleep(400);
      expect((await x.view()).main?.live).toBe('');
    });
  });
});
