import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { git, withTool } from './boot.ts';

describe.concurrent('危ない操作と、起動の失敗', () => {
  test('プッシュは聞かずに断る', async () => {
    await withTool({ bad: 'push' }, async (x) => {
      const auto = x.auto();
      await x.ask(0);
      await x.task(await x.start('agree'), 'blocked');
      expect(auto.seen).toEqual([]);
      expect((await x.view()).perms.at(-1)).toMatchObject({
        what: 'git push origin HEAD',
        yes: false,
      });
      auto.stop();
    });
  });

  test.each([
    ['outside', '外にあるファイル', '../../../outside.txt'],
    ['kirodir', 'Kiroの設定', '.kiro/hooks/x.json'],
  ])('%s は理由つきで聞き、断れば書かれない', async (bad, care, file) => {
    await withTool({ bad }, async (x) => {
      await x.ask(0);
      const id = await x.start('agree');
      const a = await x.until((v) => v.asks[0], '許可');
      expect(a.care.join('')).toContain(care);
      expect(a.canRemember).toBe(false);
      await x.do('permit', { id: a.id, yes: false, remember: false });
      await x.task(id, 'blocked');
      expect(fs.existsSync(path.resolve((await x.area(id)).cwd, file))).toBe(false);
    });
  });

  test('覚えたコマンドは、その作業の間だけ聞かない', async () => {
    await withTool({}, async (x) => {
      const auto = x.auto();
      await x.agreed();
      auto.stop();
      await sleep(100);
      const id = await x.start('work');
      const a = await x.until((v) => v.asks.find((q) => q.actor === id), '許可');
      expect(a).toMatchObject({ command: 'node test.mjs', canRemember: true });
      await x.do('permit', { id: a.id, yes: true, remember: true });
      const add = await x.until((v) => v.asks.find((q) => q.command === 'git add -A'), '次の許可');
      expect(add.actor).toBe(id);
      const v = await x.view();
      expect(v.tasks.find((t) => t.id === id)?.remember).toEqual(['node test.mjs']);
      expect(v.tasks.filter((t) => t.id !== id).every((t) => t.remember.length === 0)).toBe(true);
    });
  });

  test.each([
    ['signedout', 'サインイン'],
    ['credit', '利用上限'],
    ['mcp', 'MCPサーバーが起動した'],
    ['maincrash', '途中で終了'],
  ])('メインセッションの %s は、理由を出して止まる', async (bad, why) => {
    await withTool({ bad }, async (x) => {
      await x.ask(0);
      const p = await x.until((v) => v.projects.find((q) => q.main === 'stopped'), '停止');
      expect(p.mainWhy).toContain(why);
      const v = await x.view();
      expect(v.running).toBe(0);
      expect(v.turns[0]).toMatchObject({ label: 'メインセッションが停止中', task: null });
      if (bad !== 'maincrash') return;
      await x.do('resumeMain', { project: x.project });
      await x.until((w) => w.tasks.some((t) => t.state === 'proposed'), '再開後の案');
    });
  });

  test('知らない場所の名前や、使えない場所への頼みは、案にしない', async () => {
    await withTool({ bad: 'mainunknown' }, async (x) => {
      await x.ask(0);
      await x.until((v) => v.msgs.some((m) => m.who === 'main'), '返事');
      expect((await x.view()).tasks).toEqual([]);
    });
    await withTool({ bad: 'mainsystem' }, async (x) => {
      await x.ask(0);
      await x.until(
        (v) =>
          v.msgs.filter((m) => m.text.includes('プログラムのフォルダは使えません')).length === 3,
        '理由',
      );
      await sleep(400);
      // 続けて断られたら、メインセッションへすぐには返さない。使えない頼みを繰り返させない
      const v = await x.view();
      expect(v.tasks).toEqual([]);
      expect(v.msgs.filter((m) => m.who === 'manager')).toHaveLength(3);
      expect(v.projects[0]?.waiting).toBe(1);
    });
  });

  test('場所のMCPの登録を見つけたら、起動しない', async () => {
    await withTool({}, async (x) => {
      const dir = path.join(x.data, 'places/backend');
      fs.mkdirSync(path.join(dir, '.kiro/settings'), { recursive: true });
      const file = path.join(dir, '.kiro/settings/mcp.json');
      fs.writeFileSync(file, '{"mcpServers":{"a":{"command":"x"}}}');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-qm', 'mcp');
      await x.ask(0);
      const t = await x.task(await x.start('agree'), 'stopped');
      expect(t.why).toContain('MCPサーバーが有効になっている');
    });
  });
});
