/* oxlint-disable */
// 一時の撮影用。mainには入れない。
import path from 'node:path';
import { chromium } from 'playwright';
import type { Locator, Page } from 'playwright';
import { launch, ROOT } from '../test/support/boot.ts';
const wait = async (ms: number): Promise<void> => await new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
async function send(name: string, buf: Buffer): Promise<void> {
  const text = buf.toString('base64');
  for (let i = 0; i < text.length; i += 6000) console.log(`IMG ${name} ${text.slice(i, i + 6000)}`);
}
async function shot(p: Page, name: string): Promise<void> {
  await wait(700);
  await send(name, await p.screenshot({ type: 'jpeg', quality: 85 }));
}
async function shotOf(l: Locator, name: string): Promise<void> {
  await wait(700);
  await send(name, await l.screenshot({ type: 'jpeg', quality: 85 }));
}
const x = await launch({ app: path.join(ROOT, 'dist/app.js'), env: { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '40' } });
await x.makeFirst();
x.project = (await x.view()).projects[0]?.id ?? '';
await x.do('setTool', { tool: 'kiro' }).catch((e: unknown) => console.log(`setTool ${String(e)}`));
console.log(`CHECK tool=${String((await x.view()).settings.tool)}`);
async function part(name: string, run: () => Promise<void>): Promise<void> {
  try { await run(); console.log(`PART ${name} ok`); } catch (e) { console.log(`PART ${name} FAILED ${String(e).slice(0, 1500)}`); }
}
const c = await browser.newContext({ viewport: { width: 1280, height: 2600 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme: 'light' });
const p = await c.newPage();
p.setDefaultTimeout(15000);
p.on('pageerror', (e) => console.log(`pageerror: ${e.message}`));
p.on('console', (m) => { if (m.type() === 'error') console.log(`console: ${m.text().slice(0, 300)}`); });
await p.goto(`${x.url}/#k=${x.key}`);
await wait(1500);
const sec = p.getByRole('region', { name: 'セッションへの指示', exact: true });
await part('open', async () => {
  await p.getByRole('button', { name: /^プロジェクト: / }).first().click(); await wait(600);
  await p.getByRole('button', { name: 'アプリ設定', exact: true }).click(); await wait(600);
  await p.getByRole('tab', { name: 'セッションへの指示' }).click(); await wait(800);
  await shot(p, '1-closed');
  await p.getByText('アプリが入れる部分を書き換える（変更は非推奨）').click(); await wait(600);
  await shot(p, '2-open');
});
await part('consult', async () => {
  await p.getByRole('button', { name: /に相談して案を作る$/ }).click();
  await p.getByLabel('どう変えたいか').fill('返事は英語で書かせたい');
  await p.getByRole('button', { name: '相談する', exact: true }).click();
  await p.getByRole('button', { name: 'この案を欄に入れる' }).waitFor({ timeout: 30000 });
  await shot(p, '3-plan');
  await p.getByRole('button', { name: 'この案を欄に入れる' }).click();
  await shot(p, '4-used');
  await p.getByRole('button', { name: 'この部分を保存' }).click(); await wait(800);
  await shot(p, '5-saved');
});
await part('whole', async () => {
  await p.getByText('送信する全文').first().click(); await wait(500);
  await shot(p, '6-whole');
  await p.getByText('送信する全文').first().click();
});
await part('lost', async () => {
  await p.getByLabel('書き換える部分').selectOption({ index: 3 });
  await wait(500);
  await p.getByLabel('返答の書き方の文').fill('返答は、自由に書いてください。');
  await shot(p, '7-lost');
});
await part('task', async () => {
  await p.getByRole('radio', { name: '作業のセッション' }).click(); await wait(600);
  await p.getByText('アプリが入れる部分を書き換える（変更は非推奨）').click(); await wait(600);
  const n = await p.getByLabel('書き換える部分').locator('option').allTextContents();
  console.log(`CHECK task options ${JSON.stringify(n)}`);
  await p.getByLabel('書き換える部分').selectOption({ index: 1 });
  await shot(p, '8-task');
});
await part('dark', async () => {
  await p.emulateMedia({ colorScheme: 'dark' }); await shot(p, '9-dark');
});
console.log(`QUIT ${await x.quit()}`);
await browser.close();
process.exit(0);
