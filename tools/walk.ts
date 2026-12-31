/* oxlint-disable */
// 一時の撮影用。mainには入れない。
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { launch, ROOT, PLAIN } from '../test/support/boot.ts';
const wait = async (ms: number): Promise<void> => await new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
async function shot(p: Page, name: string): Promise<void> {
  await wait(600);
  const text = (await p.screenshot({ type: 'jpeg', quality: 85 })).toString('base64');
  for (let i = 0; i < text.length; i += 6000) console.log(`IMG ${name} ${text.slice(i, i + 6000)}`);
}
const x = await launch({ app: path.join(ROOT, 'dist/app.js'), env: { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '60' } });
await x.makeFirst();
x.project = (await x.view()).projects[0]?.id ?? '';
for (const name of ['backend', 'frontend']) {
  const dir = path.join('C:/work', name);
  fs.mkdirSync(dir, { recursive: true });
  await x.do('addPlace', { ...PLAIN, project: x.project, name, dir, base: 'main' });
  fs.writeFileSync(path.join(dir, 'ask.mjs'), "import r from 'node:readline/promises';const q=r.createInterface({input:process.stdin,output:process.stdout});const a=await q.question('お名前は？ ');console.log(`\\u001b[32mこんにちは、${a}さん\\u001b[0m \\u001b[38;2;255;170;60m細かい色\\u001b[0m`);q.close();");
}
await x.do('say', { project: x.project, text: 'メモをまとめて' });
await wait(3000);
async function part(name: string, run: () => Promise<void>): Promise<void> {
  try { await run(); console.log(`PART ${name} ok`); } catch (e) { console.log(`PART ${name} FAILED ${String(e).slice(0, 1500)}`); }
}
async function page(w: number, h: number, dark = false): Promise<Page> {
  const c = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme: dark ? 'dark' : 'light' });
  const p = await c.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => console.log(`pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') console.log(`console: ${m.text().slice(0, 300)}`); });
  await p.goto(`${x.url}/#k=${x.key}`);
  await wait(1200);
  await p.getByRole('button', { name: /^プロジェクト: / }).first().click();
  return p;
}
const type = async (p: Page, text: string): Promise<void> => { await p.keyboard.type(text, { delay: 15 }); await p.keyboard.press('Enter'); await wait(2500); };
await part('main', async () => {
  const p = await page(1440, 860);
  await p.getByRole('button', { name: /^ターミナル/ }).first().click();
  await shot(p, '1-tab');
  await p.getByLabel('開くフォルダ').selectOption({ label: 'backend' });
  await p.getByRole('button', { name: 'ターミナルを開く' }).click();
  await wait(6000);
  await shot(p, '2-open');
  await type(p, 'git log --oneline');
  await type(p, 'node ask.mjs');
  await type(p, '山田');
  await type(p, 'node -e "setInterval(()=>{},1000)"');
  await p.keyboard.press('Control+c'); await wait(1500);
  await type(p, 'Get-ChildItem | Select-Object -First 4');
  await shot(p, '3-used');
  await p.getByLabel('開くフォルダ').selectOption({ label: 'frontend' });
  await p.getByRole('button', { name: 'ターミナルを開く' }).click();
  await wait(5000);
  await shot(p, '4-two');
  await p.reload(); await wait(1500);
  await p.getByRole('button', { name: /^プロジェクト: / }).first().click();
  await p.getByRole('button', { name: /^ターミナル/ }).first().click();
  await p.getByRole('button', { name: 'backend', exact: true }).last().click();
  await wait(1500);
  await shot(p, '5-reloaded');
  await p.keyboard.press('Control+b'); await wait(400);
  console.log(`CHECK tree after Ctrl+B in terminal: ${await p.locator('[role=tree]').isVisible()}`);
  await p.keyboard.press('Control+k'); await wait(400);
  console.log(`CHECK dialog after Ctrl+K in terminal: ${await p.locator('dialog[open]').count()}`);
  await p.keyboard.press('Control+c'); await wait(800);
  await type(p, 'cls'); await type(p, 'node ask.mjs'); await type(p, '山田'); await type(p, 'node --version');
  await p.getByLabel('開くフォルダ').selectOption({ label: 'backend' });
  await p.getByRole('textbox', { name: /^ターミナルの入力/ }).focus();
  await shot(p, '8-nice');
  await p.getByRole('treeitem', { name: /^backend/ }).click();
  await shot(p, '6-place');
  await p.getByRole('button', { name: /ターミナルを開く/ }).click(); await wait(4000);
  console.log(`CHECK focus: ${await p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName)}`);
  await type(p, 'echo hello'); await shot(p, '9-from-place');
  await p.close();
});
await part('shells', async () => {
  const p = await page(1440, 860);
  await p.getByRole('button', { name: /^ターミナル/ }).first().click();
  console.log(`CHECK shells: ${(await x.view()).shells.join(' / ')}`);
  await p.getByLabel('開くフォルダ').selectOption({ label: 'backend' });
  for (const [n, s] of ['Git Bash', 'cmd', 'Windows PowerShell'].entries()) {
    await p.getByLabel('シェル').selectOption({ label: s });
    await p.getByRole('button', { name: 'ターミナルを開く' }).click(); await wait(6000);
    await type(p, 'node ask.mjs'); await type(p, '山田'); await type(p, s === 'Git Bash' ? 'pwd; ls' : 'dir ask.mjs');
    await shot(p, `s${n}`);
  }
  await p.close();
});
await part('dark-narrow', async () => {
  const p = await page(1100, 640, true);
  await p.getByRole('button', { name: /^ターミナル/ }).first().click(); await wait(1500);
  await shot(p, '7-dark');
  await p.close();
});
console.log(JSON.stringify((await x.view()).terms));
console.log(`QUIT ${await x.quit()}`);
await browser.close();
process.exit(0);
