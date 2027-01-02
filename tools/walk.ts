/* oxlint-disable */
// 一時の撮影用。mainには入れない。
import path from 'node:path';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { launch, ROOT } from '../test/support/boot.ts';
const wait = async (ms: number): Promise<void> => await new Promise((r) => setTimeout(r, ms));
const V = process.env['SHOT'] ?? 'new';
const browser = await chromium.launch();
async function shot(p: Page, name: string): Promise<void> {
  await wait(600);
  const text = (await p.screenshot({ type: 'jpeg', quality: 78 })).toString('base64');
  for (let i = 0; i < text.length; i += 6000) console.log(`IMG ${V}-${name} ${text.slice(i, i + 6000)}`);
}
const x = await launch({ app: path.join(ROOT, 'dist/app.js'), env: { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '60', KM_RUN: 'node custom-check.mjs' } });
async function part(name: string, run: () => Promise<void>): Promise<void> {
  try { await run(); console.log(`PART ${name} ok`); } catch (e) { try { await shot(p, `zz-${name}`); } catch { /* 写真なし */ } console.log(`PART ${name} FAILED ${String(e).slice(0, 1200)}`); }
}
async function page(w: number, h: number, colorScheme: 'light' | 'dark' = 'light'): Promise<Page> {
  const c = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme });
  const q = await c.newPage();
  q.setDefaultTimeout(12000);
  q.on('pageerror', (e) => console.log(`pageerror: ${e.message}`));
  q.on('console', (m) => { if (m.type() === 'error') console.log(`console: ${m.text().slice(0, 300)}`); });
  await q.goto(`${x.url}/#k=${x.key}`);
  await wait(1500);
  return q;
}
const press = async (q: Page, name: string): Promise<void> => { await q.getByRole('button', { name, exact: true }).first().click(); await wait(500); };
const tabs = async (q: Page, top: string, key: string): Promise<void> => {
  await press(q, top);
  const all = await q.getByRole('tablist', { name: '設定の項目' }).getByRole('tab').allTextContents();
  console.log(`TABS ${key} ${all.join(' / ')}`);
  for (const [i, t] of all.entries()) { await q.getByRole('tab', { name: t, exact: true }).click(); await wait(500); await shot(q, `${key}-${i + 1}`); }
};
const p = await page(1440, 1500);
await part('first', async () => {
  await shot(p, 'a1-first');
  await p.getByRole('dialog').getByRole('radio', { name: 'Kiro' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Kiroで始める' }).click();
  await wait(1000);
  await shot(p, 'a2-home');
});
await x.makeFirst();
x.project = (await x.view()).projects[0]?.id ?? '';
await part('chat', async () => {
  await wait(1000);
  await p.getByRole('button', { name: /^プロジェクト: / }).first().click().catch(() => undefined);
  await p.getByText('メインセッション').first().click().catch(() => undefined);
  await wait(700);
  await shot(p, 'b1-empty');
  const box = p.getByRole('textbox').last();
  await box.fill((await x.view()).examples[0] ?? '注文に配送日を足して'); await box.press('Enter');
  await x.until((v) => v.plans?.some((q) => q.state === 'proposed') ?? false, 'plan', 60000);
  await shot(p, 'b2-plan');
  await p.getByRole('button', { name: /許可して進める|承認して/ }).first().click();
  for (let i = 0; i < 60; i++) { const v = await x.view(); if (v.asks.length > 0) break; await wait(500); }
  await shot(p, 'b3-ask');
  const v = await x.view();
  await p.locator('.pane [data-work]').first().click().catch(() => undefined);
  await shot(p, 'b4-request');
  console.log(`CHECK tasks ${JSON.stringify(v.tasks.map((t) => [t.title, t.state]))}`);
  const t = v.tasks[0]?.title ?? '';
  await p.locator('.pane').getByRole('button', { name: new RegExp(t.slice(0, 8)) }).first().click().catch(() => undefined);
  await shot(p, 'b5-task');
  for (let i = 0; i < 200; i++) {
    const w = await x.view();
    for (const a of w.asks) await x.do('permit', { id: a.id, yes: true });
    if (w.plans?.every((q) => !['proposed', 'active'].includes(q.state))) break;
    await wait(300);
  }
  await wait(1500); await shot(p, 'b6-finish');
  await p.getByRole('tab', { name: 'プロジェクトの情報' }).or(p.getByRole('button', { name: 'プロジェクトの情報' })).first().click({ timeout: 4000 }).catch(() => undefined);
  await shot(p, 'b7-info');
  await press(p, 'ホーム'); await shot(p, 'b8-home');
});
await part('models', async () => { await x.do('loadModels', { tool: 'kiro' }); await wait(1500); });
await part('kiro', async () => { await tabs(p, 'アプリ設定', 'k-app'); await tabs(p, 'プロジェクト設定', 'k-prj'); });
await part('narrow', async () => {
  const q = await page(390, 844);
  await q.getByRole('button', { name: 'アプリ設定' }).first().click(); await wait(500); await shot(q, 'n1-app');
  const all = await q.getByRole('tablist', { name: '設定の項目' }).getByRole('tab').allTextContents();
  await q.getByRole('tab', { name: all[1] ?? '', exact: true }).click(); await shot(q, 'n2-app');
  await q.getByRole('button', { name: 'プロジェクト設定' }).first().click(); await shot(q, 'n3-prj');
  await q.getByRole('button', { name: /^プロジェクト: / }).first().click(); await shot(q, 'n4-chat');
});
await part('dark', async () => {
  await x.do('setTheme', { theme: 'dark' });
  const q = await page(1280, 900);
  await q.getByRole('button', { name: 'アプリ設定' }).first().click(); await wait(500);
  const all = await q.getByRole('tablist', { name: '設定の項目' }).getByRole('tab').allTextContents();
  await q.getByRole('tab', { name: all[1] ?? '', exact: true }).click(); await shot(q, 'd1-app');
  await q.getByRole('button', { name: /^プロジェクト: / }).first().click(); await shot(q, 'd2-chat');
  await x.do('setTheme', { theme: 'light' });
});
await part('claude', async () => { await x.do('setTool', { tool: 'claude' }); await wait(800); await tabs(p, 'アプリ設定', 'c-app'); });
console.log(`QUIT ${await x.quit()}`);
await browser.close();
process.exit(0);
