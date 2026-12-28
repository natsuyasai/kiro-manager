// 組み立てた後のファイルだけで動くことを確かめる。先に pnpm run build をしておく。
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ROOT, withTool } from '../support/boot.ts';

test('組み立てた形で、画面のファイルを返し、作業を最後まで進める', async () => {
  const app = path.join(ROOT, 'dist/app.js');
  expect(fs.existsSync(app), '先に pnpm run build をしてください').toBe(true);
  await withTool({ app, env: { KM_PAGES: path.join(ROOT, 'dist/pages') } }, async (x) => {
    for (const [at, part] of [
      ['/', '<div id="root">'],
      ['/app.js', 'createRoot'],
      ['/app.css', '--act'],
    ] as const) {
      expect(await (await x.fetch(at)).text()).toContain(part);
    }
    const auto = x.auto();
    await x.ask(1);
    const id = await x.start('work');
    const t = await x.task(id, 'check');
    expect(t.check?.files).toHaveLength(3);
    auto.stop();
  });
});
