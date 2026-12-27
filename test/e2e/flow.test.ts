import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { git, withTool } from './boot.ts';

describe.concurrent('最初から最後まで', () => {
  test('共通仕様、2つの場所での並行、質問、マージ待ち、片付け', async () => {
    await withTool({ bad: 'split,orphan' }, async (x) => {
      const auto = x.auto();
      const places = ['backend', 'frontend'].map((d) => path.join(x.data, 'places', d));
      const heads = places.map((d) => git(d, 'rev-parse', 'main'));
      await x.ask(0);
      const agree = await x.start('agree');
      const settled = await x.task(agree, 'agree');
      expect(settled.check?.files.map((f) => f.file)).toEqual(['openapi.json']);
      expect(settled.check?.log).toHaveLength(1);
      const diff = await (await x.fetch(`/api/diff?id=${agree}&file=openapi.json`)).text();
      expect(diff).toContain('deliveryDate');
      await x.do('approveAgreement', { id: agree });
      const back = await x.start('work');
      const front = await x.start('work');
      const tested = await x.task(back, 'ready');
      expect(tested.check?.test).toMatchObject({ ok: true });
      expect(tested.check?.test?.out).toContain('テスト合格');
      // 共通仕様をした場所の作業は、共通仕様のコミットから続ける
      expect((await x.area(back)).id).toBe((await x.area(agree)).id);
      await x.task(front, 'question');
      const area = await x.area(front);
      const copy = path.join(area.dir, '.kiro-manager/g1/openapi.json');
      expect(fs.readFileSync(copy, 'utf8')).toContain('deliveryDate');
      const text = await x.until((v) => v.tasks.find((t) => t.id === front)?.proposal, '返事案');
      await x.do('sendProposal', { id: front, text });
      const done = await x.task(front, 'ready');
      expect(done.check?.files).toHaveLength(1);
      expect(fs.readFileSync(path.join(area.dir, 'src/orderRow.js'), 'utf8')).toContain('配送日');
      for (const id of [back, front]) await x.do('merged', { id });
      await x.until((v) => v.projects[0]?.finish, '終わりの案');

      // 元のフォルダには、何も起きていない
      expect(places.map((d) => git(d, 'rev-parse', 'main'))).toEqual(heads);
      expect(places.map((d) => git(d, 'status', '--porcelain'))).toEqual(['', '']);
      // 「常に許可」は選ばず、コマンドはすべて聞いた
      expect(fs.existsSync(path.join(x.data, 'practice-ALWAYS'))).toBe(false);
      expect(auto.seen.every((a) => a.command !== null)).toBe(true);

      const { preview } = await x.do('cleanup', { id: area.id, sure: false });
      expect(preview).toMatchObject({ mode: 'worktree', dirty: [] });
      const memo = path.join(area.dir, '大事なメモ.txt');
      fs.writeFileSync(memo, 'x');
      await expect(x.do('cleanup', { id: area.id, sure: true })).rejects.toThrow('削除できません');
      expect(fs.existsSync(memo)).toBe(true);
      fs.unlinkSync(memo);
      await x.do('cleanup', { id: area.id, sure: true });
      expect(fs.existsSync(area.dir)).toBe(false);
      expect(git(places[1] ?? '', 'branch', '--list', area.branch)).toContain(area.branch);
      auto.stop();
      expect(await x.quit()).toBe(0);
    });
  });

  test('調べるだけの作業は、元のフォルダを読むだけで終わる', async () => {
    await withTool({}, async (x) => {
      await x.ask(2);
      const id = await x.start('research');
      const t = await x.task(id, 'done');
      expect(t.result).toContain('id: 整数');
      const main = (await x.view()).msgs.find(
        (m) => m.to === 'main' && m.text.includes('id: 整数'),
      );
      expect(main).toBeDefined();
      expect((await x.view()).areas).toEqual([]);
    });
  });

  test('調べるだけの作業がファイルを書こうとしたら、聞かずに断る', async () => {
    await withTool({ bad: 'researchwrite' }, async (x) => {
      await x.ask(2);
      const id = await x.start('research');
      await x.task(id, 'blocked');
      const v = await x.view();
      expect(v.perms.at(-1)).toMatchObject({
        yes: false,
        by: expect.stringContaining('調査だけ'),
      });
      expect(fs.existsSync(path.join(x.data, 'places/backend/メモ.txt'))).toBe(false);
    });
  });
});
