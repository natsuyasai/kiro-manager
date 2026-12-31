// 「使うツール」と「Claude Codeの許可」のシナリオの手順。模擬のKiroと模擬のClaude Codeを、両方つなぐ。
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect } from 'vitest';
import { FIRST_TOOL, TOOL_IDS, TOOLS } from '../../src/shared/tools.ts';
import type { ToolId } from '../../src/shared/tools.ts';
import type { PlaceInput } from '../../src/shared/types.ts';
import { fakeClaude, fakeKiro, TMP } from '../support/boot.ts';
import type { AppWorld } from './app-world.ts';
import type { Steps } from './steps.ts';

const idOf = (name: string): ToolId => {
  const id = TOOL_IDS.find((t) => TOOLS[t].name === name);
  if (id === undefined) throw new Error(`ツール「${name}」がありません`);
  return id;
};
const nameOf = (tool: ToolId | undefined): string => TOOLS[tool ?? FIRST_TOOL].name;

const both = (home: string): string[] => [
  '--sample',
  '--kiro',
  fakeKiro(home),
  '--claude',
  fakeClaude(home),
];
/** 両方のツールがあるPC。記録は、起動し直しても残る */
async function open(w: AppWorld, env: Record<string, string> = {}, bad = 'record'): Promise<void> {
  const home = path.join(TMP, randomBytes(4).toString('hex'));
  fs.mkdirSync(home, { recursive: true });
  w.options = { home, args: both(home), env, bad };
  await w.tool();
}
const setApp = async (w: AppWorld, name: string): Promise<void> => {
  const x = await w.tool();
  await x.do('setTool', { tool: idOf(name) });
};
/** アプリ全体のツールを選び、フォルダをワークスペースにしておく */
async function setFolder(w: AppWorld, folder: string, name: string): Promise<void> {
  const x = await w.tool();
  const at = await w.folder(folder);
  await x.do('addPlace', {
    project: x.project,
    dir: at.dir,
    name: folder,
    about: '',
    base: at.base,
    prepare: at.prepare,
    test: at.test,
  });
  await setApp(w, name);
}
/** Gitのあるフォルダ。作業用コピーを作るので、準備コマンドが動く */
async function gitFolder(w: AppWorld): Promise<PlaceInput & { dir: string }> {
  const at = await w.folder('backend');
  return { dir: at.dir, name: 'backend', about: '', base: at.base, prepare: '', test: '' };
}
const WAYS: Record<string, string> = {
  操作の前の確認に対応していない: 'noguard',
  サインインしていない: 'signin',
  利用上限に達している: 'limit',
};

export const toolSteps: Steps<AppWorld> = {
  'KiroとClaude Codeの両方を使えるPCで、サンプルのフォルダを開いている': async (w) => {
    await open(w);
  },
  '使うツールを「{}」にする': setApp,
  '使うツールに「{}」を選んである': setApp,
  '使うツールは「{}」と分かる': async (w, name) =>
    expect((await w.view()).settings.tool).toBe(idOf(name)),
  '使うツールは、まだ選んでいないと分かる': async (w) =>
    expect((await w.view()).settings.tool).toBeUndefined(),
  '会話に「{}」という記録はない': async (w, text) => {
    const x = await w.tool();
    const said = (await x.view()).msgs.filter((m) => m.project === x.project);
    expect(said.filter((m) => m.text.includes(text))).toEqual([]);
  },
  'メインセッションが使ったモデルは「{}」ではない': async (w, model) => {
    const p = (await w.view()).projects[0];
    expect(p?.main).toBe('idle');
    expect(p?.used?.model).not.toBe(model);
  },
  'メインセッションのモデルは、選んでいないと分かる': async (w) =>
    expect((await w.view()).projects[0]?.pick?.model ?? '').toBe(''),
  '両方のツールがあるまま、アプリを起動し直す': async (w) => {
    await w.restart();
  },
  'Claude CodeがないPCで、アプリを起動し直す': async (w) => {
    const { home } = await w.tool();
    await w.restart({ args: ['--sample', '--kiro', fakeKiro(home)] });
  },
  'KiroがないPCで、アプリを起動し直す': async (w) => {
    const { home } = await w.tool();
    await w.restart({ args: ['--sample', '--claude', fakeClaude(home)] });
  },
  '準備に時間のかかるワークスペースに、ワークフローを使うセッション「{}」を追加する': async (
    w,
    goal,
  ) => {
    const x = await w.tool();
    const { id } = await x.do('addPlace', {
      ...(await gitFolder(w)),
      project: x.project,
      prepare: 'node -e "setTimeout(()=>{},3000)"',
    });
    await w.session({ place: id, goal, flow: true });
    await x.until((v) => v.tasks.some((t) => t.title === goal && t.state === 'preparing'), '準備');
  },
  'その準備の間に、使うツールを「{}」にする': async (w, name) => {
    const x = await w.tool();
    const [t] = (await x.view()).tasks;
    expect(t?.state).toBe('preparing');
    await setApp(w, name);
  },
  '作業「{}」は、ワークフローを使わずに「{}」で進む': async (w, title, name) => {
    const t = await (
      await w.tool()
    ).until(
      (v) => v.tasks.find((k) => k.title === title && !['preparing', 'running'].includes(k.state)),
      '終わり',
    );
    expect(t.flow).toBeUndefined();
    expect(nameOf(t.chat?.tool)).toBe(name);
    expect(['check', 'ready']).toContain(t.state);
  },
  '許可への答えを待っているKiroの作業「{}」がある': async (w, goal) => {
    await open(w, { KM_RUN: 'node custom-check.mjs' }, 'nosteer');
    await w.session({ folder: await w.folder('打ち合わせメモ'), goal, flow: false });
    const x = await w.tool();
    await x.until((v) => v.asks.length > 0, '許可');
  },
  'ツールを「{}」に変えてから、そのワークスペースのモデルを「{}」にする': async (
    w,
    name,
    model,
  ) => {
    const x = await w.tool();
    const place = (await x.view()).tasks[0]?.place ?? '';
    await x.do('loadModels', { tool: idOf(name) });
    await setApp(w, name);
    await x.do('setPick', { project: x.project, place, model, effort: 'high' });
  },
  '作業「{}」に「{}」と送り、許可に答えて終わるまで待つ': async (w, title, text) => {
    const x = await w.tool();
    const id = (await x.view()).tasks.find((t) => t.title === title)?.id ?? '';
    await x.do('tell', { id, text });
    for (let i = 0; i < 300; i++) {
      const v = await x.view();
      for (const a of v.asks) await x.do('permit', { id: a.id, yes: true });
      if (!['preparing', 'running'].includes(v.tasks[0]?.state ?? '')) return;
      await sleep(100);
    }
  },
  '作業「{}」は、初めと同じモデルのまま、「{}」で終わる': async (w, title, name) => {
    const t = (await w.view()).tasks.find((x) => x.title === title);
    expect(t).toMatchObject({ state: 'check', why: '' });
    expect(nameOf(t?.chat?.tool)).toBe(name);
    expect(t?.used?.model).not.toBe('practice-b');
    expect(t?.used?.effort).not.toBe('high');
  },
  'ワークスペースのClaude Codeが、「{}」を探そうとする': async (w, where) => {
    await open(w, { KM_RUN: `glob ${where}` });
    await setFolder(w, '打ち合わせメモ', 'Claude Code');
  },
  'メインセッションは「{}」で動いている': async (w, name) =>
    expect(nameOf((await w.view()).main?.tool)).toBe(name),
  '使うツールを「{}」にしようとすると、「{}」と断られる': async (w, name, why) => {
    await expect(setApp(w, name)).rejects.toThrow(why);
  },
  Kiroのモデルの一覧を読み込む: async (w) => {
    await (await w.tool()).do('loadModels', { tool: 'kiro' });
  },
  '操作「{}」の確認が表示される': async (w, title) => {
    await (await w.tool()).until((v) => v.asks.some((a) => a.title === title), title);
  },
  '操作「{}」の確認は、一度も表示されていない': async (w, title) => {
    const v = await w.view();
    expect(v.asks.map((a) => a.title)).not.toContain(title);
    const asked = v.perms.filter((p) => p.what === title && p.by === 'あなた');
    expect(asked).toEqual([]);
  },
  'Claude Codeのモデルの一覧を読み込む': async (w) => {
    await (await w.tool()).do('loadModels', { tool: 'claude' });
  },
  '作業「{}」は「{}」で進んだ': async (w, title, name) => {
    const t = (await w.view()).tasks.find((x) => x.title === title);
    expect(nameOf(t?.act?.tool ?? t?.chat?.tool)).toBe(name);
  },
  'ワークスペースのClaude Codeが、コマンド「{}」を実行しようとする': async (w, command) => {
    await open(w, { KM_RUN: command });
    await setFolder(w, '打ち合わせメモ', 'Claude Code');
  },
  'ワークスペースのClaude Codeが、仕事の一部をサブエージェントに任せる': async (w) => {
    await open(w, {}, 'subs');
    await setFolder(w, '打ち合わせメモ', 'Claude Code');
  },
  'メインセッションのClaude Codeが、{}': async (w, way) => {
    await open(w, { KM_CLAUDE: WAYS[way] ?? '' });
    await setApp(w, 'Claude Code');
  },
  '許可の履歴に、「{}」が「{}」という理由の「{}」で残る': async (w, what, why, answer) => {
    const x = await w.tool();
    const hit = await x.until((v) => v.perms.find((p) => p.what === what), `${what}の記録`);
    expect(hit).toMatchObject({ yes: answer === '許可', by: expect.stringContaining(why) });
  },
  答えを待つ許可は残っていない: async (w) => expect((await w.view()).asks).toEqual([]),
};
