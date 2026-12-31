/* oxlint-disable */
// 一時の撮影用。mainには入れない。
import fs from 'node:fs';
import os from 'node:os';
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
const x = await launch({ app: path.join(ROOT, 'dist/app.js'), env: { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '40', KM_RUN: 'node custom-check.mjs' } });
await x.makeFirst();
x.project = (await x.view()).projects[0]?.id ?? '';
const dir = (await x.view()).projects[0]?.dir ?? '';
const memo = path.join(path.dirname(path.dirname(dir)), 'places', '打ち合わせメモ');
console.log(`CHECK dir=${dir} memo=${memo} exists=${fs.existsSync(memo)}`);
fs.mkdirSync(path.join(memo, '.claude'), { recursive: true });
fs.writeFileSync(path.join(memo, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'practice-swap node other.mjs' }] }] } }, null, 2));
async function part(name: string, run: () => Promise<void>): Promise<void> {
  try { await run(); console.log(`PART ${name} ok`); } catch (e) { try { await shot(p, `zz-${name}`); } catch { /* 写真なし */ } console.log(`PART ${name} FAILED ${String(e).slice(0, 1500)}`); }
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
const p = await page(1440, 900);
await part('first', async () => {
  await p.getByRole('dialog').getByRole('radio', { name: 'Claude Code' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Claude Codeで始める' }).click();
  await wait(1000);
  console.log(`CHECK chosen ${String((await x.view()).settings.tool)}`);
});
await part('hooks', async () => {
  await p.getByRole('button', { name: 'アプリ設定', exact: true }).click(); await wait(600);
  await tab(p, '許可とルール');
  await p.getByRole('heading', { name: 'Claude Codeのhooks' }).evaluate((e) => e.scrollIntoView({ block: 'start' })); await p.mouse.wheel(0, -90);
  await shot(p, 'h1-off');
  await p.getByRole('checkbox', { name: /^Claude Codeのhooksを使う/ }).click(); await wait(800);
  await p.getByRole('heading', { name: 'Claude Codeのhooks' }).evaluate((e) => e.scrollIntoView({ block: 'start' })); await p.mouse.wheel(0, -90);
  await shot(p, 'h2-on');
  console.log(`CHECK settings ${JSON.stringify({ hooks: (await x.view()).settings.hooks, claudeHooks: (await x.view()).settings.claudeHooks })}`);
});
await part('swap', async () => {
  await p.getByRole('button', { name: /^プロジェクト: / }).first().click(); await wait(600);
  await x.do('newSession', { project: x.project, place: null, kind: 'work', goal: 'メモを1つにする', done: '', folder: { name: '打ち合わせメモ', base: '', about: '', prepare: '', test: '', dir: memo } });
  for (let i = 0; i < 300; i++) {
    const v = await x.view();
    if (v.asks.length > 0 && i === 12) await shot(p, 'h3-ask');
    if (i > 12) for (const a of v.asks) await x.do('permit', { id: a.id, yes: true });
    if (i > 20 && !['preparing', 'running'].includes(v.tasks[0]?.state ?? '')) break;
    await wait(200);
  }
  await wait(1500);
  await p.getByText('Claude Codeのhooksが、確認した操作を').first().evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await shot(p, 'h4-notice');
  await p.getByRole('button', { name: 'プロジェクト設定', exact: true }).click(); await wait(800);
  console.log(`TABS ${(await p.getByRole('tab').allTextContents()).join(' / ')}`);
  await p.getByText('Claude Codeのhooks（確認した内容から').first().evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => console.log('no history here'));
  await shot(p, 'h5-history');
  const v = await x.view();
  console.log(`CHECK perms ${JSON.stringify(v.perms.map((q) => [q.what, q.yes, q.by]))}`);
  console.log(`CHECK msgs ${JSON.stringify(v.msgs.map((m) => m.text.slice(0, 90)))}`);
});
console.log(`QUIT ${await x.quit()}`);
await browser.close();
process.exit(0);
