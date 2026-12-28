import { expect, test } from 'vitest';
import { WIN } from '../../src/server/common/proc.ts';
import { withTool } from '../support/boot.ts';

// Windowsでは、相手が入力を閉じても、書き込みの失敗として届かない。黙っている知らせから再開する
test.runIf(!WIN)('Kiroが入力を閉じたと分かれば、待たずに1回だけ自動で再開する', async () => {
  await withTool({ bad: 'deaf' }, async (x) => {
    await x.makeFirst();
    x.project = (await x.view()).projects[0]?.id ?? '';
    await x.setTrust('plan');
    await x.do('say', { project: x.project, text: '日付はJSTで書くことにした。覚えておいて' });
    await x.until((v) => v.msgs.some((m) => m.text.includes('1回だけ自動で再開')), '再開');
    await x.until((v) => v.msgs.some((m) => m.who === 'main'), '返事');
    const { msgs } = await x.view();
    expect(msgs.filter((m) => m.text.includes('自動で再開'))).toHaveLength(1);
  });
});
