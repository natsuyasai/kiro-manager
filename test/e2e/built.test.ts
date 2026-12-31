// 組み立てた後のファイルだけで動くことを確かめる。先に pnpm run build をしておく。
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ROOT, TMP, withTool } from '../support/boot.ts';

test('組み立てた形で、画面のファイルを返し、作業を最後まで進める', async () => {
  const built = path.join(ROOT, 'dist');
  expect(fs.existsSync(path.join(built, 'app.js')), '先に pnpm run build をしてください').toBe(
    true,
  );
  // update.cmd は dist だけを入れ替える。隣にnode_modulesのない所へ写して、足りない部品がないかを確かめる
  const dist = path.join(TMP, 'dist だけ');
  fs.cpSync(built, dist, { recursive: true });
  const app = path.join(dist, 'app.js');
  await withTool({ app, env: { KM_PAGES: path.join(dist, 'pages') } }, async (x) => {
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
    // ターミナルの部品も、dist の中のものを使う
    const { id: term } = await x.do('openTerm', { project: x.project, place: null, shell: null });
    await x.do('closeTerm', { id: term });
  });
});
