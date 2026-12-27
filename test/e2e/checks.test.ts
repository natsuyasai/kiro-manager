import { describe, expect, test } from 'vitest';
import { withTool } from './boot.ts';

describe.concurrent('「完了」をうのみにしない', () => {
  test('テストに落ちたら確認待ちにし、修正を依頼せる', async () => {
    await withTool({ bad: 'testfail' }, async (x) => {
      const auto = x.auto();
      await x.agreed();
      const id = await x.start('work');
      const t = await x.task(id, 'check');
      expect(t.check?.test).toMatchObject({ ok: false });
      await x.do('answer', { id, text: '名前が消えています。直してください。' });
      await x.task(id, 'ready');
      auto.stop();
    });
  });

  test.each([
    ['nocommit', 'コミットしていない'],
    ['background', '終わっていない'],
  ])('%s を知らせる', async (bad, note) => {
    await withTool({ bad }, async (x) => {
      const auto = x.auto();
      await x.agreed();
      const id = await x.start('work');
      const t = await x.task(id, 'check');
      expect(t.check?.notes.join('')).toContain(note);
      auto.stop();
    });
  });

  test('テストのコマンドがなければ、マージ待ちにしない', async () => {
    await withTool({}, async (x) => {
      const auto = x.auto();
      await x.ask(0);
      const agree = await x.start('agree', { test: '' });
      await x.task(agree, 'agree');
      await x.do('approveAgreement', { id: agree });
      const t = await x.task(await x.start('work'), 'check');
      expect(t.check?.notes.join('')).toContain('テストは実行していません');
      auto.stop();
    });
  });
});
