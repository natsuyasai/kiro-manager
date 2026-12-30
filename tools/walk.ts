/* oxlint-disable */
// 一時の撮影用。mainには入れない。
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { launch, PLAIN, ROOT } from '../test/support/boot.ts';
const wait = async (ms: number): Promise<void> => await new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
async function shot(p: Page, name: string, pause = 500): Promise<void> {
  await wait(pause);
  const text = (await p.screenshot({ type: 'jpeg', quality: 85 })).toString('base64');
  for (let i = 0; i < text.length; i += 6000) console.log(`IMG ${name} ${text.slice(i, i + 6000)}`);
}
const part = async (name: string, p: Page, run: () => Promise<void>): Promise<void> => {
  try { await run(); console.log(`PART ${name} ok`); } catch (e) {
    console.log(`PART ${name} FAILED ${String(e).slice(0, 900)}`);
    await shot(p, `fail-${name}`).catch(() => undefined);
  }
};
const x = await launch({ env: { KM_PAGES: path.join(ROOT, 'dist/pages'), KM_SLOW: '100', KM_SANDBOX: 'active' } });
await x.makeFirst();
const project = (await x.view()).projects[0]?.id ?? '';
x.project = project;
const auto = x.auto();
await x.do('setSettings', { backs: true, code: true });
const root = (await x.view()).projects[0]?.dir ?? '';
const put = (at: string, text: string): void => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
put(path.join(root, '.kiro/agents/planner.json'), JSON.stringify({ name: 'planner', description: '計画を立ててから進める', prompt: 'x' }));
put(path.join(root, '.kiro/prompts/見直し.md'), '---\ndescription: 変更を見直す時の決まり文\n---\n変更した所を、読む人の目で見直してください。');
const dir = path.join(x.data, 'places', '打ち合わせメモ');
await x.do('addPlace', { ...PLAIN, project, name: '打ち合わせメモ', dir });
put(path.join(dir, '.kiro/skills/deploy/SKILL.md'), '---\nname: deploy\ndescription: 公開する時の手順\n---\n手順');
const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme: 'light' });
const p = await c.newPage();
p.setDefaultTimeout(8000);
await p.goto(`${x.url}/#k=${x.key}`);
await wait(900);
await p.getByRole('button', { name: /^プロジェクト: / }).first().click();
await wait(500);
await x.do('say', { project, text: '見張りを始めて' });
await x.until((v) => v.projects[0]?.main === 'idle' && (v.main?.backs ?? []).length > 0, 'back', 30_000).catch((e) => console.log(String(e)));
await part('pane', p, async () => {
  await p.getByRole('tab', { name: 'プロジェクトの情報' }).or(p.getByRole('button', { name: 'プロジェクトの情報' })).first().click();
  await p.getByText('使用量の内訳').first().click();
  await p.getByRole('button', { name: /の出力を見る$/ }).first().click();
  await p.getByRole('button', { name: /コードの索引の様子を見る$/ }).first().click();
  await p.getByText('Kiroのセッション', { exact: true }).first().scrollIntoViewIfNeeded();
  await shot(p, 'pane');
  await p.getByLabel('メインセッションのエージェント').selectOption('planner');
  await p.getByLabel('メインセッションのエージェント').scrollIntoViewIfNeeded();
  await shot(p, 'agent');
});
await part('kit', p, async () => {
  await p.getByRole('button', { name: '保存した指示やスキルを使う' }).click();
  await shot(p, 'kit');
  await p.keyboard.press('Escape');
});
await part('aside', p, async () => {
  await p.getByRole('button', { name: '今の会話から分けて相談' }).click();
  await p.getByLabel('相談の内容').fill('別の案は？');
  await p.getByRole('button', { name: '相談する', exact: true }).click();
  await x.until((v) => v.projects[0]?.aside?.state === 'ready', 'aside', 20_000);
  await shot(p, 'aside');
  await p.keyboard.press('Escape');
});
await part('menu', p, async () => {
  const row = p.getByRole('article').filter({ hasText: '分かりました。' }).first();
  const at = (await row.count()) > 0 ? row : p.locator('.log, main').first();
  await at.hover();
  await at.getByRole('button', { name: /^メニュー: / }).last().click();
  await shot(p, 'menu');
  await p.keyboard.press('Escape');
});
await part('goal', p, async () => {
  await p.getByRole('button', { name: '打ち合わせメモに新しいセッションを追加' }).click();
  await p.getByLabel('作業の内容').fill('テストを直す');
  await p.getByRole('checkbox', { name: /できるまで繰り返す/ }).click();
  await p.getByLabel('繰り返しの上限').scrollIntoViewIfNeeded();
  await shot(p, 'goal');
  await p.keyboard.press('Escape');
});
auto.stop();
await x.quit();
await browser.close();
process.exit(0);
