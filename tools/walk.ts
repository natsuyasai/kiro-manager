/* oxlint-disable */
// 一時の撮影用。mainには入れない。
import path from 'node:path';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { launch, ROOT } from '../test/support/boot.ts';
const wait = async (ms: number): Promise<void> => await new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
async function shot(p: Page, name: string): Promise<void> {
  await wait(700);
  const text = (await p.screenshot({ type: 'jpeg', quality: 85 })).toString('base64');
  for (let i = 0; i < text.length; i += 6000) console.log(`IMG ${name} ${text.slice(i, i + 6000)}`);
}
const x = await launch({ app: path.join(ROOT, 'dist/app.js'), env: { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '40' } });
await x.makeFirst();
x.project = (await x.view()).projects[0]?.id ?? '';
console.log(`CHECK tools ${JSON.stringify((await x.view()).tools)} tool=${String((await x.view()).settings.tool)}`);
async function part(name: string, run: () => Promise<void>): Promise<void> {
  try { await run(); console.log(`PART ${name} ok`); } catch (e) { console.log(`PART ${name} FAILED ${String(e).slice(0, 1500)}`); }
}
async function page(w: number, h: number): Promise<Page> {
  const c = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme: 'light' });
  const p = await c.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => console.log(`pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') console.log(`console: ${m.text().slice(0, 300)}`); });
  await p.goto(`${x.url}/#k=${x.key}`);
  await wait(1500);
  return p;
}
const tab = async (p: Page, name: string): Promise<void> => { await p.getByRole('tab', { name }).click(); await wait(500); };
const idle = async (): Promise<void> => { await x.until((v) => v.projects[0]?.main === 'idle' && v.msgs.length > 1, 'idle', 60000); };
async function tour(p: Page, key: string, text: string): Promise<void> {
  await p.getByRole('button', { name: 'アプリ設定', exact: true }).click(); await wait(600);
  await tab(p, '全般');
  await shot(p, `${key}-1-general`);
  await tab(p, '許可とルール'); await shot(p, `${key}-2-rules`);
  await p.getByRole('heading', { name: /のhooks$/ }).scrollIntoViewIfNeeded(); await shot(p, `${key}-2b-hooks`);
  await tab(p, '記録と状態'); await shot(p, `${key}-3-state`);
  await p.getByRole('button', { name: /^プロジェクト: / }).first().click(); await wait(600);
  await x.do('say', { project: x.project, text });
  await wait(1500); await idle(); await wait(1200);
  await shot(p, `${key}-4-chat`);
  await part(`${key}-info`, async () => {
    await p.locator('.pane').getByRole('button', { name: 'プロジェクトの情報' }).click(); await wait(800);
    await shot(p, `${key}-5-info`);
    await p.locator('.pane').evaluate((e) => e.scrollTo(0, 600)); await shot(p, `${key}-6-info2`);
  });
}
await part('first', async () => {
  const p = await page(1440, 860);
  await shot(p, 'a1-first');
  await p.getByRole('dialog').getByRole('radio', { name: 'Claude Code' }).click();
  await shot(p, 'a2-picked');
  await p.getByRole('dialog').getByRole('button', { name: 'Claude Codeで始める' }).click();
  await wait(1000);
  console.log(`CHECK chosen ${String((await x.view()).settings.tool)} dialogs=${await p.locator('dialog[open]').count()}`);
  await shot(p, 'a3-started');
  await tour(p, 'c', '短い挨拶を返してください');
  await p.getByRole('button', { name: 'アプリ設定', exact: true }).click(); await wait(600);
  await tab(p, '全般');
  await p.getByRole('radio', { name: 'Kiro', exact: true }).click(); await wait(500);
  await shot(p, 'b1-confirm');
  await p.getByRole('dialog').getByRole('button', { name: 'Kiroに変更' }).click(); await wait(1000);
  console.log(`CHECK changed ${String((await x.view()).settings.tool)}`);
  await tour(p, 'k', 'もう一度、短い挨拶を返してください');
  console.log(`CHECK main tool ${String((await x.view()).main?.tool)}`);
  await p.close();
});
console.log(`QUIT ${await x.quit()}`);
await browser.close();
process.exit(0);
