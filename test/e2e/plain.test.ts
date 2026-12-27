import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { withTool } from './boot.ts';

describe.concurrent('Gitのないフォルダ', () => {
  test('その場で変え、選んだファイルを戻し、もう一度入れられる', async () => {
    await withTool({}, async (x) => {
      const auto = x.auto();
      const dir = path.join(x.data, 'places', '打ち合わせメモ');
      const memo = path.join(dir, '10月の打ち合わせ.txt');
      const before = fs.readFileSync(memo, 'utf8');
      await x.ask(1);
      const id = await x.start('work');
      const t = await x.task(id, 'check');
      expect(t.check?.files.map((f) => [f.file, f.origin])).toEqual([
        ['10月の打ち合わせ.txt', 'kiro'],
        ['まとめ.md', 'kiro'],
        ['件数.txt', 'unknown'],
      ]);
      expect(t.check?.notes.join('')).toContain('編集機能以外による変更');
      expect(fs.readdirSync(dir).filter((f) => f.startsWith('.'))).toEqual([]);
      const diff = await (
        await x.fetch(`/api/diff?id=${id}&file=${encodeURIComponent('まとめ.md')}`)
      ).text();
      expect(diff).toContain('+# まとめ');
      expect(diff).not.toContain('keep');

      // 調べた後に人が変えたファイルは、聞くまで上書きしない
      fs.appendFileSync(memo, '人の追記\n');
      const files = ['10月の打ち合わせ.txt', 'まとめ.md'];
      const first = await x.do('undo', { id, files, force: false });
      expect(first).toEqual({ done: ['まとめ.md'], changed: ['10月の打ち合わせ.txt'], failed: [] });
      expect(fs.readFileSync(memo, 'utf8')).toContain('人の追記');
      expect(fs.existsSync(path.join(dir, 'まとめ.md'))).toBe(false);
      await x.do('undo', { id, files: ['10月の打ち合わせ.txt'], force: true });
      expect(fs.readFileSync(memo, 'utf8')).toBe(before);
      await x.do('redo', { id, files: ['10月の打ち合わせ.txt'] });
      expect(fs.readFileSync(memo, 'utf8')).toContain('人の追記');

      await x.do('accept', { id });
      const area = await x.area(id);
      expect(area.bytes).toBeGreaterThan(0);
      await x.do('cleanup', { id: area.id, sure: true });
      expect(fs.existsSync(path.join(x.data, 'keep', area.id))).toBe(false);
      expect(fs.existsSync(memo)).toBe(true);
      await expect(x.do('undo', { id, files: ['件数.txt'], force: false })).rejects.toThrow(
        'バックアップを削除',
      );
      auto.stop();
    });
  });

  test('途中で人が変えたファイルの編集は、自動で通さずに聞く', async () => {
    await withTool({ env: { KM_SLOW: '400' } }, async (x) => {
      const dir = path.join(x.data, 'places', '打ち合わせメモ');
      const memo = path.join(dir, '10月の打ち合わせ.txt');
      await x.ask(1);
      const id = await x.start('work');
      await x.task(id, 'running');
      fs.appendFileSync(memo, '人の追記\n');
      const a = await x.until((v) => v.asks[0], '許可');
      expect(a.command).toBeNull();
      expect(a.care.join('')).toContain('Kiroの編集機能以外で変更された');
      await x.do('permit', { id: a.id, yes: true, remember: false });
      const auto = x.auto();
      await x.task(id, 'check');
      // 戻る先は、人が変えた後。人の追記は消えない
      await x.do('undo', { id, files: ['10月の打ち合わせ.txt'], force: false });
      expect(fs.readFileSync(memo, 'utf8')).toContain('人の追記');
      expect(fs.readFileSync(memo, 'utf8')).not.toContain('入れました');
      auto.stop();
    });
  });

  test('大きいフォルダでは、編集の直前に保管し、できないことを伝える', async () => {
    await withTool({ env: { KM_KEEP_FILES: '1' } }, async (x) => {
      const auto = x.auto();
      await x.ask(1);
      const proposal = await x.until((v) => v.tasks[0], '案');
      expect(proposal.look?.size?.tooLarge).toBe(true);
      const id = await x.start('work');
      const t = await x.task(id, 'check');
      expect(t.check?.files.map((f) => f.file)).toEqual(['10月の打ち合わせ.txt', 'まとめ.md']);
      expect(t.check?.notes.join('')).toContain('コマンドによる変更は一覧に表示されません');
      auto.stop();
    });
  });

  test('重なる場所で、変更する作業を同時に2つ始めない', async () => {
    await withTool({}, async (x) => {
      const auto = x.auto();
      await x.ask(1);
      const id = await x.start('work');
      await x.task(id, 'check');
      const p = await x.do('newProject', { name: 'もう1つ', folder: 'もう1つ' });
      x.project = p.id;
      const text = (await x.view()).examples[1] ?? '';
      await x.do('say', { project: p.id, text });
      await expect(x.start('work')).rejects.toThrow('1つずつ');
      await x.do('accept', { id });
      await x.start('work');
      auto.stop();
    });
  });
});
