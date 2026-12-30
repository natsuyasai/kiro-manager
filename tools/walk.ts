/* oxlint-disable */
// 一時の撮影用。mainには入れない。
import path from 'node:path';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { launch, PLAIN, ROOT } from '../test/support/boot.ts';
const wait = async (ms: number): Promise<void> => await new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const tag = process.env['BEFORE'] ? 'old' : 'new';
async function shot(p: Page, name: string, pause = 500): Promise<void> {
  await wait(pause);
  const text = (await p.screenshot({ type: 'jpeg', quality: 85 })).toString('base64');
  for (let i = 0; i < text.length; i += 6000) console.log(`IMG ${tag}-${name} ${text.slice(i, i + 6000)}`);
}
const part = async (name: string, p: Page, run: () => Promise<void>): Promise<void> => {
  try { await run(); console.log(`PART ${tag} ${name} ok`); } catch (e) {
    console.log(`PART ${tag} ${name} FAILED ${String(e).slice(0, 900)}`);
    await shot(p, `fail-${name}`).catch(() => undefined);
  }
};
const x = await launch({ bad: 'subs', env: { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '900' } });
await x.makeFirst();
const project = (await x.view()).projects[0]?.id ?? '';
x.project = project;
const c = await browser.newContext({ viewport: { width: 1440, height: 860 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme: 'light' });
const p = await c.newPage();
p.setDefaultTimeout(8000);
await p.goto(`${x.url}/#k=${x.key}`);
await wait(900);
const dir = path.join(x.data, 'places', '打ち合わせメモ');
const { id } = await x.do('newSession', { project, place: null, folder: { ...PLAIN, name: '打ち合わせメモ', base: '', dir }, done: '', kind: 'work', goal: 'メモを1つにする' });
await p.getByRole('button', { name: /^プロジェクト: / }).first().click();
await wait(500);
await part('live', p, async () => {
  await x.until((v) => v.asks.length > 0, 'ask', 40_000);
  await shot(p, 'list');
  await p.locator(`.pane [data-work="${id}"]`).first().click();
  await shot(p, 'live');
  if (tag === 'new') { await p.locator('summary[data-sub="context-gatherer"]').click(); await shot(p, 'open'); }
});
const auto = x.auto();
await x.until((v) => v.tasks.find((t) => t.id === id && !t.checking && t.state === 'check'), 'check', 60_000).catch((e) => console.log(String(e)));
await part('done', p, async () => await shot(p, 'done'));
await x.do('say', { project, text: 'サブエージェントで、決まったことを調べて' });
await part('main', p, async () => {
  if (tag === 'new') { await x.until((v) => (v.main?.subs ?? []).length > 1, 'subs', 20_000); await shot(p, 'main-live', 300); }
  await x.until((v) => v.projects[0]?.main === 'idle', 'idle', 60_000);
  await shot(p, 'main');
});
auto.stop();
await x.quit();
await browser.close();
process.exit(0);
