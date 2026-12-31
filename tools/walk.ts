/* oxlint-disable */
// 一時の撮影用。mainには入れない。
import path from 'node:path';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { launch, ROOT } from '../test/support/boot.ts';
import type { Tool } from '../test/support/boot.ts';
const wait = async (ms: number): Promise<void> => await new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const old = Boolean(process.env['BEFORE']);
const tag = old ? 'old' : 'new';
async function shot(p: Page, name: string): Promise<void> {
  await wait(600);
  const text = (await p.screenshot({ type: 'jpeg', quality: 82 })).toString('base64');
  for (let i = 0; i < text.length; i += 6000) console.log(`IMG ${tag}-${name} ${text.slice(i, i + 6000)}`);
}
async function page(x: Tool, w: number, h: number, touch = false): Promise<Page> {
  const c = await browser.newContext({ hasTouch: touch, isMobile: touch, viewport: { width: w, height: h }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme: 'light' });
  const p = await c.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => console.log(`pageerror ${tag}: ${e.message}`));
  await p.goto(`${x.url}/#k=${x.key}`);
  await wait(900);
  return p;
}
async function part(name: string, run: () => Promise<void>): Promise<void> {
  try { await run(); console.log(`PART ${tag} ${name} ok`); } catch (e) { console.log(`PART ${tag} ${name} FAILED ${String(e).slice(0, 1200)}`); }
}
const env = { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '120' };
const open = async (p: Page): Promise<void> => await p.getByRole('button', { name: /^プロジェクト: / }).first().click();
const list = (p: Page) => p.getByRole('button', { name: 'プロジェクト一覧', exact: true });

const x = await launch({ env });
await x.makeFirst();
x.project = (await x.view()).projects[0]?.id ?? '';
await x.setTrust('plan');
const settle = async (): Promise<void> => { await x.until((v) => v.projects[0]?.main === 'idle' && v.projects[0]?.started, 'idle'); };
await x.do('say', { project: x.project, text: 'こんにちは。まずKiroで進めてください' }); await wait(400); await settle();
const p = await page(x, 1440, 900); await open(p);
await part('main', async () => {
  await p.getByRole('tab', { name: 'プロジェクトの情報' }).click().catch(async () => await p.getByText('プロジェクトの情報').first().click());
  await shot(p, '1-kiro');
  await p.getByRole('combobox', { name: 'メインセッションのツール' }).selectOption({ label: 'Claude Code' }); await wait(700); await p.getByRole('region', { name: 'モデルとエフォート', exact: true }).scrollIntoViewIfNeeded();
  await shot(p, '2-claude');
  await x.do('say', { project: x.project, text: '続きを、Claude Codeで進めてください' }); await wait(400); await settle();
  await p.getByRole('region', { name: 'ツール', exact: true }).scrollIntoViewIfNeeded().catch(() => undefined);
  await shot(p, '3-session');
});
await part('ask', async () => {
  const dir = path.join(x.data, 'places', '打ち合わせメモ');
  const at = await x.do('addPlace', { project: x.project, dir, name: '打ち合わせメモ', about: '', base: '', prepare: '', test: '' });
  await x.do('setTool', { project: x.project, place: at.id, tool: 'claude' });
  const ex = (await x.view()).examples;
  await x.do('say', { project: x.project, text: ex[1] ?? ex[0] ?? '' });
  const q = await x.until((v) => v.plans.find((z) => z.state === 'proposed'), 'plan');
  await x.do('approvePlan', { id: q.id, places: q.steps.flatMap((s) => (s.look === null ? [] : [{ dir: s.look.dir, name: s.look.name, base: s.look.git?.base ?? '', about: '', prepare: '', test: s.look.test }])).filter((v, i, all) => all.findIndex((z) => z.dir === v.dir) === i) });
  await x.until((v) => v.asks.length > 0, 'ask'); console.log('TOOLS', JSON.stringify((await x.view()).tasks.map((t) => [t.title, t.act?.tool])));
  await shot(p, '4-ask');
});
await part('settings', async () => {
  await p.getByRole('button', { name: 'プロジェクト設定' }).first().click(); await shot(p, '5-project-settings');
  await p.getByRole('tab', { name: /ワークスペース/ }).first().click(); await shot(p, '6-places');
});
await part('phone', async () => {
  const q = await page(x, 390, 800, true); await open(q).catch(() => undefined); await shot(q, '7-phone');
});
await x.quit(); await browser.close(); process.exit(0);
