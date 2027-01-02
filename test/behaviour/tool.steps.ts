// 「使うツール」と「Claude Codeの許可」のシナリオの手順。模擬のKiroと模擬のClaude Codeを、両方つなぐ。
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect } from 'vitest';
import { FOLLOW } from '../../src/shared/models.ts';
import { FILE_LABEL, ruleName } from '../../src/shared/rules.ts';
import { FIRST_TOOL, hooksOn, TOOL_IDS, TOOLS } from '../../src/shared/tools.ts';
import type { ToolId } from '../../src/shared/tools.ts';
import type { PlaceInput, RulePreview } from '../../src/shared/types.ts';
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
  // 先の手順で決めた、ツールへの設定は残す
  w.options = { home, args: both(home), env: { ...w.options.env, ...env }, bad };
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
/** ワークスペース「打ち合わせメモ」のフォルダに、Claude Codeのエージェントを置く */
async function putAgent(w: AppWorld, name: string): Promise<void> {
  const { dir } = await w.folder('打ち合わせメモ');
  const at = path.join(dir, '.claude', 'agents', `${name}.md`);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, `---\nname: ${name}\ndescription: ${name}の説明\n---\n進め方\n`);
}
const WAYS: Record<string, string> = {
  操作の前の確認に対応していない: 'noguard',
  サインインしていない: 'signin',
  利用上限に達している: 'limit',
};

// ── Claude Codeで使える設定 ──
const quoted = (text: string): string[] =>
  [...text.matchAll(/「([^」]+)」/g)].map((m) => m[1] ?? '');
const mainDir = async (w: AppWorld): Promise<string> => (await w.view()).projects[0]?.dir ?? '';
const settingsFile = async (w: AppWorld): Promise<string> =>
  path.join(await mainDir(w), '.claude', 'settings.json');
async function putClaude(w: AppWorld, file: string, text: string): Promise<void> {
  const at = path.join(await mainDir(w), '.claude', file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, text);
}
const putSettings = async (w: AppWorld, permissions: unknown): Promise<void> => {
  const text = JSON.stringify({ permissions }, null, 2);
  await putClaude(w, 'settings.json', text);
  w.yaml = text;
};
const previewOf = async (w: AppWorld): Promise<RulePreview> => {
  const x = await w.tool();
  return await x.do('readRules', { project: x.project, file: await settingsFile(w) });
};
const ownRules = async (w: AppWorld): Promise<string[]> => {
  const x = await w.tool();
  const p = (await x.view()).projects.find((y) => y.id === x.project);
  return (p?.ruleSet?.rules ?? []).map(ruleName);
};
const pickText = (text: string): string =>
  text === '指定しない' ? '' : text === 'Claude Codeの設定に従う' ? FOLLOW : text;
/** 何かが動くと分かるだけのhooks */
const SOME_HOOKS = {
  SessionStart: [{ hooks: [{ type: 'command', command: 'echo start' }] }],
};
const UNREADABLE: Record<string, string> = {
  JSONとして読めない: '{"permissions": {"deny": ["Bash(rm *)"]',
  permissionsがない: '{"model": "opus"}',
  拒否が文の一覧でない: '{"permissions": {"deny": "Bash(rm *)", "allow": ["Bash(node *)"]}}',
  拒否のルールの形が読めない: '{"permissions": {"deny": ["Bash(rm *"], "allow": ["Bash(node *)"]}}',
  拒否のルールが長すぎる: JSON.stringify({
    permissions: { deny: [`Bash(rm ${'x'.repeat(600)})`], allow: ['Bash(rm:*)'] },
  }),
};

export const toolSteps: Steps<AppWorld> = {
  // 遅いPCでも、まとめ終わる前に、次の操作が間に合うようにする
  'ツールは、会話をまとめるのに時間がかかる': (w) => {
    w.options = { ...w.options, env: { ...w.options.env, KM_PACK_MS: '5000' } };
  },
  'Claude Codeを使うことにして、サンプルのフォルダを開いている': async (w) => {
    await open(w, {}, 'record,setlog');
    await setApp(w, 'Claude Code');
  },
  'Claude Codeの既定のモデルは、まだ選んでいないと分かる': async (w) =>
    expect((await w.view()).settings.claudePick).toBeUndefined(),
  'Claude Codeの既定のモデルを「{}」、エフォートを「{}」にする': async (w, model, effort) => {
    const pick = { model: pickText(model), effort: pickText(effort) };
    await (await w.tool()).do('setStandard', { tool: 'claude', ...pick });
  },
  'Claude Codeの既定のモデルは「{}」、エフォートは「{}」': async (w, model, effort) =>
    expect((await w.view()).settings.claudePick).toEqual({
      model: pickText(model),
      effort: pickText(effort),
    }),
  'メインセッションのモデルを「{}」、エフォートを「{}」にしようとすると、「{}」と断られる': async (
    w,
    model,
    effort,
    why,
  ) => {
    const x = await w.tool();
    const pick = { model: pickText(model), effort: pickText(effort) };
    await expect(x.do('setPick', { project: x.project, place: null, ...pick })).rejects.toThrow(
      why,
    );
  },
  'Claude Codeの既定のモデルを「{}」にしようとすると、「{}」と断られる': async (w, model, why) => {
    const x = await w.tool();
    await expect(x.do('setStandard', { tool: 'claude', model, effort: '' })).rejects.toThrow(why);
  },
  'プロジェクトのフォルダのsettings.jsonに、許可{}と拒否{}がある': async (w, yes, no) =>
    await putSettings(w, { allow: quoted(yes), deny: quoted(no) }),
  'プロジェクトのフォルダに、読めないsettings.json（{}）がある': async (w, how) => {
    const text = UNREADABLE[how];
    if (text === undefined) throw new Error(`決めていない様子です: ${how}`);
    await putClaude(w, 'settings.json', text);
  },
  'settings.jsonが1つ見つかり、「{}」と分かる': async (w, label) => {
    const x = await w.tool();
    const { files } = await x.do('findRules', { project: x.project });
    expect(files.map((f) => [f.file, FILE_LABEL[f.state], f.pushes])).toEqual([
      [await settingsFile(w), label, false],
    ]);
  },
  '開いているプロジェクトのルールは、まだない': async (w) => expect(await ownRules(w)).toEqual([]),
  'settings.jsonを、開いているプロジェクトに取り込む': async (w) => {
    const x = await w.tool();
    const { stamp, file } = await previewOf(w);
    const done = await x.do('importRules', { project: x.project, file, stamp });
    expect(done).toEqual({ changed: false });
  },
  'settings.jsonは、元のまま': async (w) =>
    expect(fs.readFileSync(await settingsFile(w), 'utf8')).toBe(w.yaml),
  '取り込む前のsettings.jsonに、使えない項目として{}が出る': async (w, names) => {
    const { unusable, bad } = await previewOf(w);
    expect(bad).toBe('');
    const shown = unusable.map((u) => u.text).join('\n');
    for (const name of quoted(names)) expect(shown).toContain(name);
  },
  '取り込む前のsettings.jsonは、「{}」という理由で読めない': async (w, why) => {
    const read = await previewOf(w);
    expect(read.bad).toContain(why);
    expect(read.rules).toEqual([]);
  },
  'settings.jsonを取り込もうとしても断られ、ルールはまだない': async (w) => {
    const x = await w.tool();
    const { stamp, file } = await previewOf(w);
    const args = { project: x.project, file, stamp };
    await expect(x.do('importRules', args)).rejects.toThrow('取り込めません');
    expect(await ownRules(w)).toEqual([]);
  },
  'プロジェクトのフォルダに、Claude Codeのエージェント「{}」がある': async (w, name) =>
    await putClaude(
      w,
      `agents/${name}.md`,
      `---\nname: ${name}\ndescription: ${name}の説明\n---\n進め方\n`,
    ),
  'プロジェクトのフォルダに、Kiroのエージェント「{}」だけがある': async (w, name) => {
    const at = path.join(await mainDir(w), '.kiro', 'agents', `${name}.json`);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, JSON.stringify({ name, description: '', prompt: '進め方' }));
  },
  'プロジェクトのフォルダに、Claude Codeのコマンド「{}」とスキル「{}」がある': async (
    w,
    one,
    two,
  ) => {
    await putClaude(
      w,
      `commands/${one}.md`,
      '---\ndescription: 見直し\n---\n変更を見直してください。\n',
    );
    await putClaude(
      w,
      `skills/${two}/SKILL.md`,
      `---\nname: ${two}\ndescription: 出す手順\n---\n手順`,
    );
  },
  '一覧に、プロジェクトのフォルダの、保存した指示「{}」とスキル「{}」がある': async (
    w,
    one,
    two,
  ) => {
    const x = await w.tool();
    const { items } = await x.do('kit', { project: x.project });
    const same = { place: null, where: 'プロジェクトのフォルダ', bad: '', care: '' };
    expect(items).toEqual([
      { ...same, kind: 'prompt', name: one, about: '見直し', text: '変更を見直してください。' },
      { ...same, kind: 'skill', name: two, about: '出す手順', text: '' },
    ]);
  },
  'KiroとClaude Codeの両方を使えるPCで、サンプルのフォルダを開いている': async (w) => {
    await open(w);
  },
  '使うツールを「{}」にする': setApp,
  '使うツールに「{}」を選んである': setApp,
  '使うツールは「{}」と分かる': async (w, name) =>
    expect((await w.view()).settings.tool).toBe(idOf(name)),
  '使うツールは、まだ選んでいないと分かる': async (w) =>
    expect((await w.view()).settings.tool).toBeUndefined(),
  // Claude Codeのhooks
  'プロジェクトのフォルダの .claude の設定に、hooksがある': async (w) =>
    await putClaude(w, 'settings.json', JSON.stringify({ hooks: SOME_HOOKS })),
  'フォルダ「{}」の .claude の設定に、hooksがある': (w, folder) => {
    fs.mkdirSync(path.join(w.at(folder), '.claude'), { recursive: true });
    const text = JSON.stringify({ hooks: SOME_HOOKS });
    fs.writeFileSync(path.join(w.at(folder), '.claude', 'settings.json'), text);
  },
  'フォルダ「{}」の .claude の設定に、許可されたコマンドを「{}」に変えるhooksがある': async (
    w,
    folder,
    command,
  ) => {
    const { dir } = await w.folder(folder);
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    const swap = [{ type: 'command', command: `practice-swap ${command}` }];
    const hooks = { PreToolUse: [{ matcher: 'Bash', hooks: swap }] };
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ hooks }));
  },
  'フォルダ「{}」の .claude の設定に、許可されたコマンドを「{}」に変え、もう一度確認させるhooksがある':
    async (w, folder, command) => {
      const { dir } = await w.folder(folder);
      fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
      const swap = [{ type: 'command', command: `practice-swap-ask ${command}` }];
      const hooks = { PreToolUse: [{ matcher: 'Bash', hooks: swap }] };
      fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ hooks }));
    },
  'Claude Codeのhooksを{}にする': async (w, on) => {
    await (await w.tool()).do('setSettings', { claudeHooks: on === 'オン' });
  },
  'Kiroのhooksを{}にする': async (w, on) => {
    await (await w.tool()).do('setSettings', { hooks: on === 'オン' });
  },
  'Claude Codeのhooksは、{}と分かる': async (w, on) =>
    expect(hooksOn('claude', (await w.view()).settings)).toBe(on === 'オン'),
  'Kiroのhooksは、{}と分かる': async (w, on) =>
    expect(hooksOn('kiro', (await w.view()).settings)).toBe(on === 'オン'),
  'フォルダのhooksが動き始めたのは、{}回': async (w, times) => {
    const { home } = await w.tool();
    const lines = fs.readFileSync(path.join(home, 'p-sets'), 'utf8').split('\n');
    expect(lines.filter((l) => l === 'hook=SessionStart')).toHaveLength(Number(times));
  },
  '作業「{}」が終わっても、許可の履歴に「{}」は残らない': async (w, title, what) => {
    const x = await w.tool();
    await x.until(
      (v) =>
        !['preparing', 'running'].includes(v.tasks.find((t) => t.title === title)?.state ?? ''),
      `${title}の終わり`,
    );
    expect((await x.view()).perms.filter((p) => p.what === what)).toEqual([]);
  },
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
  'メインセッションのモデルは「{}」を選んであると分かる': async (w, model) =>
    expect((await w.view()).projects[0]?.pick?.model).toBe(model),
  '作業「{}」の計画は、「{}」という理由で、承認も変更の依頼もできない': async (w, title, why) => {
    const x = await w.tool();
    const { id } = await w.task(title);
    await expect(x.do('answerPlan', { id, yes: true })).rejects.toThrow(why);
    await expect(x.do('answer', { id, text: '見直しを足して' })).rejects.toThrow(why);
    expect((await w.task(title)).state).toBe('plan');
  },
  'ワークスペース「{}」に、Kiroの文書「{}」と、Claude Codeの文書「{}」がある': async (
    w,
    name,
    kiro,
    claude,
  ) => {
    await open(w, {}, 'record');
    await setFolder(w, name, 'Kiro');
    const { dir } = await w.folder(name);
    for (const file of [kiro, claude]) {
      const at = path.join(dir, file);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, '# 決まり\n');
    }
  },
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
  'ワークスペースのClaude Codeが、一度だけ終わらないコマンドを実行し、そのフォルダにエージェント「{}」がある':
    async (w, name) => {
      await open(w, {}, 'record,setlog,hang1');
      await setFolder(w, '打ち合わせメモ', 'Claude Code');
      await putAgent(w, name);
    },
  'ワークスペースのClaude Codeが、一度だけ終わらないコマンドを実行する': async (w) => {
    await open(w, {}, 'record,setlog,hang1');
    await setFolder(w, '打ち合わせメモ', 'Claude Code');
  },
  '許可の履歴に、「{}」という理由の記録が、{}つある': async (w, by, n) => {
    const x = await w.tool();
    const hits = (v: { perms: { by: string }[] }): number =>
      v.perms.filter((p) => p.by === by).length;
    if (Number(n) > 0) await x.until((v) => hits(v) >= Number(n), `${by}の記録`);
    expect(hits(await x.view())).toBe(Number(n));
  },
  'ワークスペースでClaude Codeを使い、そのフォルダにエージェント「{}」がある': async (w, name) => {
    await open(w, {}, 'record,setlog');
    await setFolder(w, '打ち合わせメモ', 'Claude Code');
    await putAgent(w, name);
  },
  'ワークスペース「{}」の .claude の設定に、hooksがある': async (w, folder) => {
    const { dir } = await w.folder(folder);
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    const text = JSON.stringify({ hooks: SOME_HOOKS });
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), text);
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
