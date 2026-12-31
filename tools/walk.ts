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
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-home-'));
fs.writeFileSync(
  path.join(home, 'settings.json'),
  JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(npm run *)', 'Bash(git status:*)', 'Edit(src/**)', 'WebFetch(domain:docs.example.com)', 'mcp__github__*'], ask: ['Bash(git commit *)'], deny: ['Read(.env)', 'Bash(rm -rf *)', 'Agent(Explore)'], defaultMode: 'acceptEdits' } }, null, 2),
);
const x = await launch({ app: path.join(ROOT, 'dist/app.js'), env: { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '40', CLAUDE_CONFIG_DIR: home } });
await x.makeFirst();
x.project = (await x.view()).projects[0]?.id ?? '';
const dir = (await x.view()).projects[0]?.dir ?? '';
const put = (file: string, text: string): void => {
  const at = path.join(dir, '.claude', file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, text);
};
put('agents/planner.md', '---\nname: planner\ndescription: 作業を小さく分けて、順番を決める\n---\n計画を先に書いてから進めます。\n');
put('agents/reviewer.md', '---\nname: reviewer\ndescription: 変更を見直して、気になる所を挙げる\n---\n見直しだけをします。\n');
put('commands/review.md', '---\ndescription: 変更の見直し\n---\n今の変更を見直して、気になる所を3つまで挙げてください。\n');
put('skills/release-note/SKILL.md', '---\nname: release-note\ndescription: リリースノートを書く手順\n---\n手順\n');
put('settings.json', JSON.stringify({ permissions: { allow: ['Bash(pnpm test *)'], deny: ['Bash(git push *)'] } }, null, 2));
console.log(`CHECK tools ${JSON.stringify((await x.view()).tools)} dir=${dir}`);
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
await part('standard', async () => {
  await x.do('loadModels', { tool: 'claude' });
  await p.getByRole('button', { name: 'アプリ設定', exact: true }).click(); await wait(600);
  await tab(p, '全般');
  await p.getByRole('heading', { name: '既定のモデルとエフォート' }).scrollIntoViewIfNeeded();
  await shot(p, 'c1-standard-first');
  const options = await p.getByLabel('既定のモデル', { exact: true }).locator('option').allTextContents();
  console.log(`CHECK model options ${options.join(' / ')}`);
  await p.getByLabel('既定のモデル', { exact: true }).selectOption({ index: 2 }); await wait(500);
  await p.getByLabel('既定のエフォート', { exact: true }).selectOption('high'); await wait(500);
  await p.getByRole('heading', { name: '既定のモデルとエフォート' }).scrollIntoViewIfNeeded();
  await shot(p, 'c2-standard-picked');
  console.log(`CHECK claudePick ${JSON.stringify((await x.view()).settings.claudePick)} pick ${JSON.stringify((await x.view()).settings.pick)}`);
});
await part('rules', async () => {
  await tab(p, '許可とルール');
  await p.getByRole('heading', { name: 'Claude Codeの許可の設定' }).scrollIntoViewIfNeeded();
  await shot(p, 'c3-files');
  await p.getByRole('button', { name: /^内容を見る/ }).first().click(); await wait(1200);
  await shot(p, 'c4-preview');
  await p.getByRole('dialog').evaluate((e) => e.scrollTo(0, 2000)); await shot(p, 'c4b-preview-end');
  await p.getByRole('dialog').getByRole('button', { name: /件を取り込む/ }).click(); await wait(1200);
  if ((await p.locator('dialog[open]').count()) > 0) { await shot(p, 'c4c-after-press'); }
  await p.getByRole('heading', { name: '許可のルール' }).scrollIntoViewIfNeeded();
  await shot(p, 'c5-imported');
  console.log(`CHECK rules ${JSON.stringify((await x.view()).ruleSet.rules.map((r) => [r.effect, r.capability, r.match]))}`);
});
await part('agent', async () => {
  await p.getByRole('button', { name: /^プロジェクト: / }).first().click(); await wait(600);
  await x.do('say', { project: x.project, text: '最初に、短い挨拶を返してください' }); await wait(1500); await idle(); await wait(1000);
  await p.locator('.pane').getByRole('button', { name: 'プロジェクトの情報' }).click(); await wait(800);
  await p.getByRole('heading', { name: 'エージェント' }).scrollIntoViewIfNeeded();
  await p.getByLabel('メインセッションのエージェント').selectOption('planner'); await wait(600);
  await p.getByRole('heading', { name: 'エージェント' }).scrollIntoViewIfNeeded();
  await shot(p, 'c6-agent');
  await x.do('say', { project: x.project, text: '短い挨拶を返してください' });
  await wait(1500); await idle(); await wait(1000);
  await p.getByLabel('メインセッションのエージェント').selectOption('reviewer'); await wait(600);
  await x.do('say', { project: x.project, text: 'もう一度、短い挨拶を返してください' });
  await wait(1500); await idle(); await wait(1200);
  await shot(p, 'c7-recast');
  console.log(`CHECK msgs ${JSON.stringify((await x.view()).msgs.map((m) => m.text.slice(0, 60)))}`);
});
await part('kit', async () => {
  await p.getByRole('button', { name: '保存した指示やスキルを使う' }).click(); await wait(800);
  await shot(p, 'c8-kit');
  await p.getByRole('button', { name: /reviewを入力欄に入れる/ }).click(); await wait(600);
  await shot(p, 'c9-inserted');
});
await part('project-rules', async () => {
  await p.getByRole('button', { name: 'プロジェクト設定', exact: true }).click(); await wait(800);
  await tab(p, '任せ方と許可').catch(async () => { console.log(`TABS ${(await p.getByRole('tab').allTextContents()).join(' / ')}`); });
  await p.getByRole('heading', { name: 'Claude Codeの許可の設定' }).scrollIntoViewIfNeeded();
  await shot(p, 'c10-project-files');
});
console.log(`QUIT ${await x.quit()}`);
await browser.close();
process.exit(0);
