// @アプリ のシナリオの手順。文は features/ にあり、ここには、その動かし方と確かめ方だけを書く。
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { expect, vi } from 'vitest';
import { FIXED, FIXED_IDS } from '../../src/shared/fixed.ts';
import type { FixedId } from '../../src/shared/fixed.ts';
import { compose } from '../../src/shared/guides.ts';
import { FROM_LABEL, notesOf } from '../../src/shared/memory.ts';
import { FOLLOW, followText } from '../../src/shared/models.ts';
import { EFFECT_LABEL, FILE_LABEL, ruleName, TARGET_LABEL } from '../../src/shared/rules.ts';
import { flowRows } from '../../src/shared/flow-view.ts';
import { FLOW_LABEL, isLive, LEAD_TITLE, STATE_LABEL } from '../../src/shared/states.ts';
import { SUB_LABEL, subLook } from '../../src/shared/subs.ts';
import type { SubTool } from '../../src/shared/subs.ts';
import { entriesOf, pastSubs } from '../../src/shared/talk.ts';
import { timeline } from '../../src/shared/timeline.ts';
import { FIRST_TOOL } from '../../src/shared/tools.ts';
import { filledText, partLabel, SANDBOX_LABEL } from '../../src/shared/usage.ts';
import { TRUST, trustOf } from '../../src/shared/trust.ts';
import { haveText } from '../../src/shared/wire.ts';
import type { Wire } from '../../src/shared/wire.ts';
import { judge } from '../../src/server/approvals/policy.ts';
import { STOPPED_BY } from '../../src/server/approvals/push-stop.ts';
import { makeSamples } from '../../src/server/samples.ts';
import {
  askedNow,
  finishesOf,
  pressing,
  questionsOf,
  REQUEST_LABEL,
  requestsIn,
  requestState,
} from '../../src/shared/requests.ts';
import {
  KIND_LIST,
  KINDS,
  RANGE_NAMES,
  rangeOf,
  RANGES,
  rangeTitle,
} from '../../src/shared/range.ts';
import type {
  Advice,
  BackView,
  Rule,
  AutoRange,
  DeletePreview,
  GuideKind,
  FixedTalk,
  FixedView,
  GuideView,
  Found,
  Job,
  Message,
  KiroStage,
  Note,
  OpKind,
  OrderWay,
  FlowSign,
  Permission,
  Plan,
  Project,
  Question,
  RuleBody,
  RuleEffect,
  RuleFile,
  RulePreview,
  ShelfProject,
  TaskView,
  View,
} from '../../src/shared/types.ts';
import { STAGE_TEXT } from '../../src/shared/quiet.ts';
import { fakeKiro, git, PLAIN, running, stillOurs, TMP } from '../support/boot.ts';
import { drives, lock, systemPath } from '../support/places.ts';
import type { Tool } from '../support/boot.ts';
import { trustNamed } from '../support/trust.ts';
import type { AppWorld } from './app-world.ts';
import type { Steps } from './steps.ts';
import { terminalSteps } from './terminal.steps.ts';
import { toolSteps } from './tool.steps.ts';

const AGREE = '配送日のAPI契約を決める';

/** 読めないpermissions.yaml */
const BROKEN: Record<string, string> = {
  YAMLとして読めない: 'rules:\n  - capability: "shell\n',
  効果の名前を書き誤った: 'rules:\n  - { capability: shell, effect: alow }\n',
  項目の名前を書き誤った: 'rules:\n  - { capability: shell, efect: deny }\n',
  ルールの一覧がない: '# まだ何もない\n',
  拒否する種類の名前を書き誤った:
    'rules:\n  - { capability: shel, effect: deny, match: ["git reset *"] }\n  - { capability: shell, effect: allow, match: ["node *"] }\n',
};

/** 「許可 コマンド node *」の形で書いたルール */
function ruleOf(text: string): RuleBody {
  const [, effect = '', target = '', pattern = ''] = /^(\S+) (\S+) (.+)$/.exec(text) ?? [];
  const nameOf = <K extends string>(labels: Record<K, string>, label: string): K => {
    const hit = (Object.keys(labels) as K[]).find((k) => labels[k] === label);
    if (hit === undefined) throw new Error(`ルールを読めません: ${text}`);
    return hit;
  };
  return {
    effect: nameOf(EFFECT_LABEL, effect),
    capability: nameOf(TARGET_LABEL, target),
    match: [pattern],
    exclude: [],
  };
}
async function addRule(w: AppWorld, where: 'app' | 'project', text: string): Promise<void> {
  const x = await w.tool();
  const project = where === 'app' ? null : x.project;
  const { saved } = await x.do('saveRule', { project, id: null, rule: ruleOf(text), sure: true });
  expect(saved).toBe(true);
}
/** 相談の返事が届くまで待つ */
async function advised(w: AppWorld): Promise<Advice> {
  const x = await w.tool();
  const read = (v: View): Advice | undefined => {
    const a = v.projects.find((p) => p.id === x.project)?.advice ?? undefined;
    return a?.state === 'thinking' ? undefined : a;
  };
  return await x.until((v) => read(v) ?? null, '相談の返事');
}
const BAD_ADVICE: Record<string, string> = {
  知らない種類の入った: 'advicekind',
  設定と記録を許可にした: 'adviceguard',
  すべてのコマンドを許可するルールの入った: 'advicewide',
  '「cmd /c *」を許可するルールの入った': 'advicewrap',
};
async function ownRules(w: AppWorld): Promise<Rule[]> {
  const { project } = await w.tool();
  return (await w.view()).projects.find((p) => p.id === project)?.ruleSet?.rules ?? [];
}
const rangeNamed = (name: string): AutoRange => {
  const hit = RANGE_NAMES.find((n) => RANGES[n].name === name);
  if (hit === undefined) throw new Error(`知らない範囲です: ${name}`);
  return RANGES[hit].range;
};
const kindNamed = (name: string): OpKind => {
  const hit = KIND_LIST.find((k) => KINDS[k].name === name);
  if (hit === undefined) throw new Error(`知らない種類です: ${name}`);
  return hit;
};
const effectNamed = (name: string): RuleEffect => ruleOf(`${name} コマンド x`).effect;
async function setRange(w: AppWorld, range: AutoRange): Promise<void> {
  const x = await w.tool();
  const { saved } = await x.do('setRange', { project: x.project, range, rules: [], sure: true });
  expect(saved).toBe(true);
}
async function rangeNow(w: AppWorld): Promise<string> {
  const x = await w.tool();
  const p = (await x.view()).projects.find((n) => n.id === x.project);
  return rangeTitle(rangeOf(p ?? {}));
}
const quoted = (text: string): string[] =>
  [...text.matchAll(/「([^」]+)」/g)].map((m) => m[1] ?? '');
/** Kiroの設定のフォルダを、このシナリオだけのものにして、permissions.yamlを置く */
function kiroSettings(w: AppWorld, text: string): void {
  const home = fs.mkdtempSync(path.join(TMP, 'kiro-home-'));
  fs.mkdirSync(path.join(home, 'settings'));
  w.kiro = path.join(home, 'settings', 'permissions.yaml');
  fs.writeFileSync(w.kiro, text);
  w.options = { ...w.options, env: { ...w.options.env, KIRO_HOME: home } };
}
const yamlRule = (effect: string, pattern: string): string =>
  `  - capability: shell\n    match: ["${pattern}"]\n    effect: ${effect}\n`;
async function oneFile(w: AppWorld): Promise<RuleFile> {
  const { files } = await (await w.tool()).do('findRules', { project: null });
  expect(files.map((f) => f.file)).toEqual([w.kiro]);
  return files[0] as RuleFile;
}
const preview = async (w: AppWorld): Promise<RulePreview> =>
  await (await w.tool()).do('readRules', { project: null, file: w.kiro });
/** 履歴の、いちばん新しいものを待つ */
const permitted = async (w: AppWorld, want: (p: Permission) => boolean): Promise<void> => {
  await (await w.tool()).until((v) => v.perms.find(want), '許可の履歴', 40_000);
};

/** 模擬のKiroにさせること */
const ACTS: Record<string, string> = {
  '計画なしで作業を1つ頼み、動いているうちに完了と報告する': 'mainlone',
  誤った変更をして完了と報告する: 'testfail',
  コミットせずに完了と報告する: 'nocommit',
  操作が終わらないうちに報告する: 'background',
  報告を書かない: 'noreport',
  '2つ目の返答で枠を書き忘れる': 'record,noframe2',
  枠の名前を書き間違える: 'misnamed',
  壊れた報告を書く: 'malformed',
  ほかの合言葉で報告する: 'wrongkey',
  最初の一度だけ報告を書かない: 'noreport1',
  応答が終わった後に報告を送る: 'late',
  報告を書いている途中で応答が終わる: 'lateacross',
  プッシュしようとする: 'push',
  相談の案をはさむ行を書き忘れる: 'fixednoblock',
  'プッシュするスクリプトを動かそうとし、拒否されたら別の方法で進める': 'pushscript,detour',
  ワークスペースの外にファイルを書こうとする: 'outside',
  ツールの設定を変えようとする: 'kirodir',
  調査だけの作業でファイルを書こうとする: 'researchwrite',
  作業の途中で一度落ちる: 'crash',
  作業のたびに落ちる: 'crashes',
  作業を始める時に利用上限に達している: 'workcredit',
  サインインしていない: 'signedout',
  ワークスペースの外のフォルダでコマンドを実行しようとする: 'elsewhere',
  利用上限に達している: 'credit',
  MCPサーバーを起動する: 'mcp',
  メインセッションの途中で一度落ちる: 'maincrash',
  メインセッションの途中で毎回落ちる: 'maincrashes',
  使えないフォルダの作業を提案し続ける: 'mainsystem',
  知らない名前のワークスペースの作業を提案する: 'mainunknown',
  終了の合図を無視する: 'stubborn,orphan',
  ワークフローの停止に時間をかける: 'flowslow',
  '承認の前に、計画の作業を始めようとする': 'mainearly',
  '利用者が承認したと書いて、作業を始めようとする': 'mainclaims',
  承認した計画にない作業も始めようとする: 'mainextra',
  作業からの質問を利用者に聞く: 'mainrelay',
  一度に2つの質問をする: 'mainask2',
  '誤った変更をして完了と報告し、メインセッションがそのまま受け入れようとする':
    'testfail,acceptall',
  作業が残っているのに完了と報告する: 'mainfinish',
  計画の前に調査を4つ始めようとする: 'scout4',
  終わった作業に何度も同じ指示を送る: 'mainloop',
  メインセッションで作業を始めた後は何も決めない: 'mainsilent',
  '承認した計画にない作業も始め、その後は何も決めない': 'mainextra,mainsilent',
  '停止した依頼を、頼まれずに再開しようとする': 'mainresume',
  '依頼ごとに、先に質問をする': 'mainaskfirst',
  メモの作業に何度も同じ指示を送る: 'memoloop',
  '作業の報告を受けて、分かったことを記憶に残す': 'mainlearns',
  '作業の報告を受けて、頼まれていない計画を追加しようとする': 'mainadds',
  '調べてから計画を出し、後で、頼まれていない計画も追加しようとする': 'mainscout,mainadds',
  メインセッションでワークスペースのファイルを読む: 'mainread',
  受け取った文を書き残す: 'record',
  '画像を受け取れず、受け取った文を書き残す': 'record,noimages',
  受け取った指定を書き残す: 'setlog',
  モデルの一覧を後から送る: 'latelist',
  モデルの一覧を送らない: 'nomodels',
  指定を受け付けない: 'setignored',
  すぐにワークフローを始めようとする: 'flowhasty',
  すぐに始めたワークフローの停止を受け付けない: 'flowhasty,flowstuck',
  'ワークフローの途中で、完了と報告する': 'flowearly',
  'ワークフローが終わっても、自分からは報告しない': 'flowsilent',
  ワークフローの終わりを知らせない: 'flowlost',
  ワークフローを失敗で終える: 'flowfail',
  ワークフローの途中で質問する: 'flowask',
  計画にない段を足してワークフローを始める: 'flowextra',
  ワークフローの2つの段を並べて進める: 'flowside',
  本物と同じ順でワークフローを進める: 'flowreal',
  ワークフローの途中で長く黙る: 'flowquiet',
  'ワークフローの途中で長く黙り、様子を聞いても答えない': 'flowmute',
  途中の指示を受け取れない: 'nosteer',
  '自分の設定で、確認せずにファイルを書く': 'freewrite',
  '途中の指示を受け取ったのに、読まずに終える': 'steerlost',
  報告を書いた後で途中の指示を読む: 'steerlate',
  '受け取ったと答えるより先に、読んだと知らせる': 'steerfast',
  起動に時間をかける: 'slowstart',
  一度だけ終わらないコマンドを実行する: 'hang1',
  '一度だけ終わらないコマンドを実行し、止める求めにも答えない': 'hang1,cutstuck',
  '一度だけ終わらないコマンドを実行し、止められる直前に途中の指示を読む': 'hang1,cutread',
  起動の求めに一度答えない: 'mutestart',
  会話の始まりに一度答えない: 'mutenew',
  モデルの指定に一度答えない: 'ownmodel,muteset',
  文を受け取った後に一度黙る: 'muteprompt',
  練習用Bの時だけ黙る: 'muteb',
  知らせを送りながら長く考える: 'ponder',
  '動いたまま、文を一度受け取らなくなる': 'deaf',
  番号のない誤りを一度返す: 'nullid',
  利用の制限を知らせて一度黙る: 'ratelimit',
};

const list = (text: string): string[] => text.split('、');

/** 画面に渡す状態の、部分の呼び方 */
const PART: Record<string, string> = {
  会話: 'msgs',
  設定: 'settings',
  モデル: 'models',
  許可の履歴: 'perms',
  作業: 'tasks',
};

const WAYS: Record<string, OrderWay> = {
  応答の途中で: 'steer',
  応答が終わった後に: 'after',
  操作を止めて: 'cut',
};
const orderIn = (v: View, text: string): Message | undefined =>
  v.msgs.findLast((m) => m.who === 'user' && m.text === text && m.way !== undefined);

/** 作業か段の会話を、画面に並ぶ順の文にする */
async function talkIn(w: AppWorld, title: string, step?: string): Promise<string[]> {
  const v = await w.view();
  const t = await w.task(title);
  return entriesOf(v.msgs, t, step).map((e) =>
    e.kind === 'tools'
      ? e.tools.map((x) => x.title).join('、')
      : e.kind === 'text'
        ? e.text
        : e.kind === 'thought'
          ? '［考えた内容］'
          : e.kind === 'subs'
            ? e.tools.map((x) => x.title).join('、')
            : e.message.text,
  );
}
function inOrder(all: readonly string[], wanted: readonly string[]): void {
  const at = wanted.map((text) => all.findIndex((line) => line.includes(text)));
  expect(at, all.join(' ／ ')).not.toContain(-1);
  expect(at).toEqual(at.toSorted((a, b) => a - b));
}

/** 作業の会話の中の、サブエージェント。動いている途中でも、記録になった後でも引ける */
async function subIn(w: AppWorld, title: string, name: string): Promise<SubTool> {
  const v = await w.view();
  const all = entriesOf(v.msgs, await w.task(title)).flatMap((e) =>
    e.kind === 'subs' ? e.tools : [],
  );
  const hit = all.findLast((t) => t.sub.name === name);
  expect(hit, `サブエージェント「${name}」`).toBeDefined();
  return hit as SubTool;
}

async function thoughtOf(w: AppWorld, id = ''): Promise<{ text: string; cut: boolean }> {
  const r = await (await w.tool()).fetch(`/api/thought?id=${id}`);
  return (await r.json()) as { text: string; cut: boolean };
}

async function request(w: AppWorld, example: number): Promise<void> {
  const x = await w.tool();
  const v = await x.view();
  // 前の依頼が終わるのを待ってから送る
  await x.do('say', { project: x.project, text: v.examples[example] ?? '' });
}

async function agreed(w: AppWorld): Promise<void> {
  await request(w, 0);
  await w.start(AGREE);
  const x = await w.tool();
  // 共通仕様の作業のコミットだけは、ここで許可して進める
  const { id } = await w.task(AGREE);
  for (;;) {
    const v = await x.until(
      (n) => (n.asks.some((a) => a.actor === id) || settled(n, id) ? n : null),
      '共通仕様の作業',
    );
    if (settled(v, id)) break;
    for (const a of v.asks.filter((q) => q.actor === id))
      await x.do('permit', { id: a.id, yes: true }).catch(() => undefined);
  }
  await x.do('approveAgreement', { id });
}
const settled = (v: View, id: string): boolean =>
  v.tasks.some((t) => t.id === id && t.state === 'agree' && !t.checking);

const projectId = async (w: AppWorld, name: string): Promise<string> =>
  (await w.view()).projects.find((p) => p.name === name)?.id ?? '';
const projectDir = async (w: AppWorld, name: string): Promise<string> =>
  (await w.view()).projects.find((p) => p.name === name)?.dir ?? '';
const placeId = async (w: AppWorld, name: string): Promise<string> =>
  (await w.view()).places.find((p) => p.name === name)?.id ?? '';

const order = (v: View): string =>
  timeline(v.msgs, v.turns)
    .flatMap((i) => {
      if (i.kind === 'card') return [`［カード］${i.turn.title}`];
      return (i.kind === 'quiet' ? i.messages : [i.message]).map((m) => m.text);
    })
    .join('\n');

const MINE = '自分で書いた内容\n';
const changedIn = (t: TaskView): string[] =>
  (t.check?.files ?? []).filter((f) => !f.undone).map((f) => f.file);
const ownFiles = (v: View): string[] => v.tasks.filter((t) => t.own === true).flatMap(changedIn);

async function approveAll(w: AppWorld, flows: string[] = [], goal = ''): Promise<void> {
  const plan = await w.planned(goal);
  const dirs = new Map(plan.steps.flatMap(({ look }) => (look ? [[look.dir, look]] : [])));
  const places = [...dirs.values()].map((look) => ({
    ...PLAIN,
    dir: look.dir,
    name: look.name,
    base: look.git?.base ?? '',
    test: look.test,
  }));
  await (await w.tool()).do('approvePlan', { id: plan.id, places, flows });
}

const labelOf = (text: string): string =>
  text.startsWith('計画') ? '計画の承認' : text.includes('の完了を確認済み') ? '依頼の完了' : text;

// 依頼
/** 開いているプロジェクトの依頼。画面と同じ決まりで、状態も調べる */
const requests = async (w: AppWorld): Promise<{ job: Job; label: string }[]> => {
  const x = await w.tool();
  return requestList(await x.view(), x.project);
};
const requestList = (v: View, project: string): { job: Job; label: string }[] => {
  const p = v.projects.find((n) => n.id === project);
  if (p === undefined) return [];
  const turns = v.turns.filter((t) => t.project === project);
  return requestsIn(p).map((job) => ({ job, label: REQUEST_LABEL[requestState(job, v, turns)] }));
};
const requestId = async (w: AppWorld, title: string): Promise<string> => {
  const x = await w.tool();
  const find = (v: View): string | undefined =>
    requestList(v, x.project).findLast((r) => r.job.title === title)?.job.id;
  return await x.until(find, `依頼「${title}」`);
};
const requestBecomes = async (w: AppWorld, title: string, label: string): Promise<void> => {
  const x = await w.tool();
  const id = await requestId(w, title);
  const seen = (v: View): boolean =>
    requestList(v, x.project).some((r) => r.job.id === id && r.label === label);
  await x.until(seen, `依頼「${title}」が${label}`, 60_000);
};
const finishOf = (v: View, project: string, job: string): string | undefined =>
  finishesOf(v.projects.find((p) => p.id === project) ?? {}).find((f) => f.job === job)?.text;
const questionOf = (v: View, project: string, job: string): Question | undefined => {
  const p = v.projects.find((n) => n.id === project);
  return p === undefined ? undefined : askedNow(p).find((q) => q.job === job);
};
/** 依頼の変更をまとめて完了にし、マージの見つからない場所を返す */
const mergeAll = async (w: AppWorld, title: string): Promise<string[]> => {
  const x = await w.tool();
  const args = { project: x.project, job: await requestId(w, title), sure: false };
  return (await x.do('mergedAll', args)).missing.map((m) => m.place);
};
/** 表示された完了の報告を、すべて確認済みにする */
const readAll = async (w: AppWorld): Promise<void> => {
  const x = await w.tool();
  const p = (await x.view()).projects.find((n) => n.id === x.project);
  for (const { job } of finishesOf(p ?? {})) await x.do('keepGoing', { project: x.project, job });
};

const run = async (w: AppWorld, step: string): Promise<void> => {
  await appSteps[step]?.(w);
};

const readOr = (at: string): string => (fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : '');
const undo = async (w: AppWorld, title: string, file: string, force: boolean): Promise<void> => {
  const { id } = await w.task(title);
  w.changed = (await (await w.tool()).do('undo', { id, files: [file], force })).changed;
};

const cannotLook = async (x: Tool, dir: string): Promise<void> => {
  await expect(x.do('look', { project: x.project, dir }), dir).rejects.toThrow('[dir]');
};

const FIRST = '- 決まったこと\n';

// 削除
/** 消えるものを調べる。wにも残す */
const loss = async (w: AppWorld, name: string): Promise<DeletePreview> => {
  const id = w.ids.get(name) ?? (await projectId(w, name));
  w.ids.set(name, id);
  const args = { id, sure: false, stamp: '', folder: false };
  const { preview } = await (await w.tool()).do('deleteProject', args);
  if (preview === null) throw new Error('消えるものが分かりません');
  w.loss = { id, preview };
  return preview;
};
const remove = async (w: AppWorld, name: string, folder = false): Promise<void> => {
  const x = await w.tool();
  let { stamp } = await loss(w, name);
  // 止めたことで中身が変わったら、もう一度確かめてから消す
  for (let i = 0; i < 3; i++) {
    const args = { id: w.loss?.id ?? '', sure: true, stamp, folder };
    const { preview } = await x.do('deleteProject', args);
    if (preview === null) return;
    ({ stamp } = preview);
  }
  throw new Error('何度調べても、内容が変わります');
};
/** 終わらせてから、記録を直に読み書きする */
const ledger = async <T>(w: AppWorld, read: (db: DatabaseSync) => T): Promise<T> => {
  const { data } = await w.tool();
  await w.close();
  const db = new DatabaseSync(path.join(data, 'ledger.sqlite'));
  try {
    return read(db);
  } finally {
    db.close();
  }
};
const editProject = async (w: AppWorld, name: string, change: Partial<Project>): Promise<void> => {
  const id = w.ids.get(name) ?? (await projectId(w, name));
  w.ids.set(name, id);
  await ledger(w, (db) => {
    const row = db.prepare("SELECT json FROM doc WHERE kind='project' AND id=?").get(id);
    const doc = { ...(JSON.parse(String(row?.['json'])) as Project), ...change };
    db.prepare("UPDATE doc SET json=? WHERE kind='project' AND id=?").run(JSON.stringify(doc), id);
  });
  await w.restart();
};
/** このプロジェクトの番号が、記録のどこかに残っているもの */
const recorded = async (w: AppWorld, name: string): Promise<string[]> => {
  const id = w.ids.get(name) ?? '';
  expect(id).not.toBe('');
  const left = await ledger(w, (db) =>
    db
      .prepare('SELECT kind, id, json FROM doc')
      .all()
      .filter((r) => r['id'] === id || String(r['json']).includes(`"project":"${id}"`))
      .map((r) => `${String(r['kind'])} ${String(r['id'])}`),
  );
  await w.restart();
  return left;
};
const inFolder = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
const repo = (dir: string): void => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), FIRST);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=a', '-c', 'user.email=a@example.invalid', 'commit', '-qm', '初め');
};
const shelved = async (w: AppWorld, name: string): Promise<ShelfProject> => {
  const hit = (await w.view()).shelf.find((p) => p.name === name);
  if (hit === undefined) throw new Error(`一覧にないプロジェクトに「${name}」がありません`);
  return hit;
};

// フォルダの付け直し
/** 付け直すもの。「プロジェクト」か「ワークスペース」の名前で指す */
const spot = async (
  w: AppWorld,
  kind: string,
  name: string,
): Promise<{ project: string; place: string | null }> => {
  const x = await w.tool();
  if (kind === 'プロジェクト') return { project: await projectId(w, name), place: null };
  return { project: x.project, place: await placeId(w, name) };
};
const relink = async (
  w: AppWorld,
  kind: string,
  name: string,
  folder: string,
  sure = false,
): Promise<void> => {
  const x = await w.tool();
  const at = await spot(w, kind, name);
  w.moved = await x.do('lookMove', { ...at, dir: w.at(folder) });
  await x.do('relink', { ...at, dir: w.at(folder), sure });
  x.project = at.project;
};
/** Windowsでは、終了した直後のフォルダを、少しの間動かせないことがある。空くまで待つ */
const renameWhenFree = async (from: string, to: string): Promise<void> => {
  for (let left = 40; ; left -= 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      const busy = e instanceof Error && /EBUSY|EPERM|EACCES/u.test(e.message);
      if (!busy || left <= 0) throw e;
      await new Promise((next) => {
        setTimeout(next, 250);
      });
    }
  }
};
/** アプリを終了してフォルダを動かし、同じ記録で起動する */
const whileClosed = async (w: AppWorld, change: () => void | Promise<void>): Promise<void> => {
  const { home } = await w.tool();
  await w.close();
  await change();
  await w.restart({ args: ['--kiro', fakeKiro(home)] });
};
const PLACES = { メモ: '別の場所/メモ', 店: '別の場所/支店' } as const;
const memoPlan = async (w: AppWorld, name: string, folder: string): Promise<void> => {
  const x = await w.tool();
  const dir = path.join(await projectDir(w, name), folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), FIRST);
  x.project = await projectId(w, name);
  await x.do('say', { project: x.project, text: `「${dir}」のメモをまとめて。` });
  await w.planned();
};

// セッションへの指示
const guideOf = async (w: AppWorld, kind: GuideKind): Promise<GuideView> => {
  const x = await w.tool();
  return (await x.do('guides', { project: x.project }))[kind];
};
/** 書いた欄だけを変える。ほかの欄は、今のまま */
const guide = async (
  w: AppWorld,
  kind: GuideKind,
  change: Partial<Pick<GuideView, 'base' | 'extra'>>,
): Promise<void> => {
  const { base, extra } = await guideOf(w, kind);
  await (await w.tool()).do('setGuide', { kind, base, extra, ...change });
};
const KIND_OF: Record<string, GuideKind> = { メインセッション: 'main', 作業のセッション: 'task' };
/** 画面での名前から、アプリが入れる部分を探す */
function fixedNamed(who: string, name: string): FixedId {
  const id = FIXED_IDS.find((i) => FIXED[i].kind === KIND_OF[who] && FIXED[i].name === name);
  if (id === undefined) throw new Error(`アプリが入れる部分にありません: ${who}の「${name}」`);
  return id;
}
const fixedOf = async (w: AppWorld, id: FixedId): Promise<FixedView> => {
  const all = (await guideOf(w, FIXED[id].kind)).fixed;
  const view = all.find((f) => f.id === id);
  if (view === undefined) throw new Error(`一覧にありません: ${id}`);
  return view;
};
const setFixed = async (w: AppWorld, id: FixedId, text: string | null): Promise<void> => {
  await (await w.tool()).do('setFixed', { id, text });
};
/** 書き換えの相談の返事。考えている間は待つ */
async function talked(w: AppWorld): Promise<FixedTalk> {
  const x = await w.tool();
  const read = (v: View): FixedTalk | undefined => {
    const t = v.projects.find((p) => p.id === x.project)?.fixedTalk;
    return t?.state === 'thinking' ? undefined : t;
  };
  return await x.until((v) => read(v) ?? null, '書き換えの相談の返事');
}
const askFixed = async (w: AppWorld, id: FixedId, now: string, text: string): Promise<void> => {
  const x = await w.tool();
  await x.do('askFixed', { project: x.project, id, now, text });
};
/** アプリが入れる部分の手順。メインセッションと作業のセッションで、同じ文を使う */
const fixedSteps = (who: string): Steps<AppWorld> => ({
  [`${who}の「{}」を「{}」に書き換える`]: async (w, name, text) =>
    await setFixed(w, fixedNamed(who, name), text),
  [`${who}の「{}」は「{}」になっている`]: async (w, name, text) =>
    expect(await fixedOf(w, fixedNamed(who, name))).toMatchObject({ text, own: true }),
  [`${who}の「{}」を、初めの内容に戻す`]: async (w, name) =>
    await setFixed(w, fixedNamed(who, name), null),
  [`${who}の「{}」は、アプリの初めの内容に従う`]: async (w, name) => {
    const f = await fixedOf(w, fixedNamed(who, name));
    expect(f).toMatchObject({ text: f.first, own: false, before: null });
    expect(f.first).not.toBe('');
  },
  [`${who}の「{}」を、初めの内容が違う前の版で書き換えたことにして、起動し直す`]: async (
    w,
    name,
  ) => {
    await setFixed(w, fixedNamed(who, name), '前の版で書き換えた文。');
    await ledger(w, (db) => {
      db.exec(
        "UPDATE doc SET json=json_set(json,'$.from','前の版の初めの内容。') WHERE kind='fixed'",
      );
    });
    await w.restart();
  },
  [`${who}の「{}」は、初めの内容が、書き換えた後に変わったと分かる`]: async (w, name) =>
    expect(await fixedOf(w, fixedNamed(who, name))).toMatchObject({
      text: '前の版で書き換えた文。',
      before: '前の版の初めの内容。',
    }),
  [`${who}の「{}」は、{}文字まで保存できる`]: async (w, name, max) => {
    const id = fixedNamed(who, name);
    const most = '長'.repeat(Number(max));
    await setFixed(w, id, most);
    await expect(setFixed(w, id, `${most}い`)).rejects.toThrow('[text]');
    expect((await fixedOf(w, id)).text).toBe(most);
  },
  [`${who}のアプリが入れる部分に、「{}」はない`]: async (w, name) =>
    expect(
      (await guideOf(w, KIND_OF[who] ?? 'main')).fixed.map((f) => FIXED[f.id].name),
    ).not.toContain(name),
  [`${who}のアプリが入れる部分に、「{}」がある`]: async (w, name) =>
    expect((await guideOf(w, KIND_OF[who] ?? 'main')).fixed.map((f) => FIXED[f.id].name)).toContain(
      name,
    ),
  [`${who}の「{}」の書き換えについて「{}」とツールに相談する`]: async (w, name, text) => {
    const id = fixedNamed(who, name);
    await askFixed(w, id, (await fixedOf(w, id)).text, text);
  },
  [`${who}の「{}」を「{}」にして、「{}」とツールに相談する`]: async (w, name, now, text) =>
    await askFixed(w, fixedNamed(who, name), now, text),
});

/** 作業に最後に渡した指示の全文 */
const given = async (w: AppWorld, title: string): Promise<string> => {
  const { id } = await w.task(title);
  const x = await w.tool();
  const m = await x.until((v) => v.msgs.findLast((n) => n.to === id), '渡した文');
  return m.text;
};
const replies = (v: View): number => v.msgs.filter((m) => m.who === 'main').length;
/** 模擬のメインセッションが受け取った文。古い順 */
const received = async (w: AppWorld): Promise<string[]> => {
  const { data, home } = await w.tool();
  // 練習モードでなければ、模擬のKiroは、起動したフォルダの隣に書く
  const kept = path.join(data, 'practice-record');
  const file = fs.existsSync(kept) ? kept : path.join(home, 'p-record');
  const all = fs.readFileSync(file, 'utf8').trim().split('\n');
  return all.map((l) => JSON.parse(l) as string).filter((q) => q.includes('```manager'));
};

/** 返信先が出るのを待って、返信する */
const replyTo = async (
  w: AppWorld,
  text: string,
  find: (v: View) => string | undefined,
): Promise<void> => {
  const x = await w.tool();
  const reply = await x.until(find, '返信先', 60_000);
  await x.do('say', { project: x.project, text, reply });
};
const firstOfMine = (v: View): string | undefined => v.msgs.find((m) => m.who === 'user')?.id;
/** 自分の初めの文と、メインセッションの初めの返事が、どの依頼のものとして残ったか */
const firstJobs = async (w: AppWorld): Promise<(string | undefined)[]> => {
  const x = await w.tool();
  await x.until((v) => replies(v) > 0 && v.projects.every((p) => p.main !== 'running'), '応答');
  const { msgs } = await x.view();
  return ['user', 'main'].map((who) => msgs.find((m) => m.who === who)?.job);
};
/** 模擬のメインセッションが受け取った、返信先の引用 */
const quotesIn = async (w: AppWorld): Promise<string[]> => {
  const x = await w.tool();
  const heard = async (): Promise<string[]> =>
    // まだ何も受け取っていなければ、書き残したものもない
    (await received(w).catch(() => [])).flatMap(
      (q) => q.match(/（この文は、次の発言への返信です。[\s\S]*?\n引用は、[^\n]*）/g) ?? [],
    );
  for (let i = 0; i < 100 && (await heard()).length === 0; i++) await sleep(100);
  // 同じ引用が、続けて2回渡っていないことも見る
  await x.until((v) => v.projects.every((p) => p.main !== 'running'), '応答');
  return await heard();
};

/** 成果物のファイルの中身か、断られた理由 */
const contentOf = async (w: AppWorld, file: string): Promise<unknown> => {
  const x = await w.tool();
  const own = await x.until(
    (v) => v.tasks.find((t) => t.own === true && t.check !== null),
    '成果物',
  );
  const r = await x.fetch(`/api/content?${new URLSearchParams({ id: own.id, file })}`);
  return await r.json();
};
const KINDS_FOUND: Record<Found['kind'], string> = {
  project: 'プロジェクト',
  request: '依頼',
  task: '作業',
  note: '記憶',
  message: '会話',
};
const search = async (w: AppWorld, query: string): Promise<string[]> => {
  const x = await w.tool();
  const r = await x.fetch(`/api/find?${new URLSearchParams({ q: query })}`);
  const { items } = (await r.json()) as { items: Found[] };
  return items.map((i) => `${KINDS_FOUND[i.kind]}: ${i.text}`);
};
/** 1x1の、いちばん小さいPNG */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
/** ファイルを付けて送信する */
const sendWith = async (w: AppWorld, name: string, text: string, plan?: string): Promise<void> => {
  const x = await w.tool();
  const id = await x.attach(name, name.endsWith('.png') ? PNG : Buffer.from(`${name}の中身`));
  await x.do('say', {
    project: x.project,
    text,
    files: [id],
    ...(plan === undefined ? {} : { plan }),
  });
};
/** 模擬のKiroが受け取った、画像の数 */
const pictures = async (w: AppWorld): Promise<number> => {
  const { data } = await w.tool();
  const file = path.join(data, 'practice-pictures');
  return fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8').trim()) : 0;
};
/** アプリが残している、渡したファイルのコピー */
const copies = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.parentPath.includes('attached'))
    .map((f) => path.join(f.parentPath, f.name));
/** メインセッションに伝わった、コピーの場所 */
const toldPath = async (w: AppWorld, name: string): Promise<string> => {
  const x = await w.tool();
  const find = async (): Promise<string> =>
    (await received(w).catch(() => []))
      .flatMap((q) => q.split('\n'))
      .find((l) => l.startsWith('- ') && l.endsWith(`/${name}`))
      ?.slice(2) ?? '';
  for (let i = 0; i < 100 && (await find()) === ''; i++) await sleep(100);
  await x.until((v) => v.projects.every((p) => p.main !== 'running'), '応答');
  return await find();
};

const long = (n: string, more = 0): string => '長'.repeat(Number(n) + more);
const notes = async (w: AppWorld): Promise<Note[]> => {
  const x = await w.tool();
  return notesOf((await x.view()).projects.find((p) => p.id === x.project) ?? {});
};
const noteOf = async (w: AppWorld, text: string): Promise<Note> => {
  const hit = (await notes(w)).find((n) => n.text === text);
  if (hit === undefined) throw new Error(`記憶「${text}」がありません`);
  return hit;
};

// モデルとエフォート
const picked = (text: string): string =>
  text === '指定しない' ? '' : text === followText(FIRST_TOOL) ? FOLLOW : text;
const setPick = async (
  w: AppWorld,
  place: string | null,
  model: string,
  effort: string,
): Promise<void> => {
  const x = await w.tool();
  const args = { model: picked(model), effort: picked(effort) };
  await x.do('setPick', { project: x.project, place, ...args });
};
/** 模擬のKiroが受け取った指定。「model=…」の形 */
const sets = async (w: AppWorld): Promise<string[]> => {
  const { data, home } = await w.tool();
  // 練習モードでなければ、模擬のツールは、起動したフォルダの隣に書く
  const kept = path.join(data, 'practice-sets');
  return fs
    .readFileSync(fs.existsSync(kept) ? kept : path.join(home, 'p-sets'), 'utf8')
    .trim()
    .split('\n');
};
// 裏で動くコマンド
const backOf = async (w: AppWorld, command: string): Promise<BackView> => {
  const x = await w.tool();
  return await x.until((v) => v.main?.backs?.find((b) => b.title === command), command);
};
const startBack = async (w: AppWorld, command: string): Promise<void> => {
  w.answerAll(() => true);
  const x = await w.tool();
  await x.do('setSettings', { backs: true });
  await x.do('say', { project: x.project, text: '見張りを始めて' });
  await backOf(w, command);
  await x.until((v) => v.projects[0]?.main === 'idle', '応答の終わり');
};
const stopBack = async (w: AppWorld, command: string): Promise<void> => {
  const x = await w.tool();
  const { id } = await backOf(w, command);
  await x.do('stopBack', { project: x.project, task: null, id });
};

// エージェントとスキル
const workspaceOf = async (w: AppWorld, name: string): Promise<{ id: string; dir: string }> => {
  const hit = (await w.view()).places.find((p) => p.name === name);
  if (hit === undefined) throw new Error(`ワークスペース「${name}」がありません`);
  return hit;
};
const mainDir = async (w: AppWorld): Promise<string> => (await w.view()).projects[0]?.dir ?? '';
const putIn = (dir: string, file: string, text: string): void => {
  const at = path.join(dir, '.kiro', file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, text);
};
const agentFile = (name: string, more: object = {}): string =>
  JSON.stringify({ name, description: `${name}の説明`, prompt: '進め方', ...more });
const setAgent = async (w: AppWorld, place: string | null, agent: string): Promise<void> => {
  const x = await w.tool();
  await x.do('setAgent', { project: x.project, place, agent });
};
const agentsTold = async (w: AppWorld): Promise<string[]> =>
  (await sets(w)).filter((l) => l.startsWith('agent=')).map((l) => l.slice('agent='.length));

const effortOf = (text: string): string => (text === 'なし' ? '' : text);

// Kiroが黙った時
const waitsAt = async (w: AppWorld, stage: KiroStage): Promise<void> => {
  const x = await w.tool();
  await x.until((v) => v.main?.stage === stage && v.main.quiet >= 1, `${stage}を待つ`);
};
const renew = async (w: AppWorld, change: { model?: string } = {}): Promise<void> => {
  const x = await w.tool();
  await x.do('renewMain', { project: x.project, ...change });
};
const selfResumed = (v: View): boolean => v.msgs.some((m) => m.text.includes('1回だけ自動で再開'));
/** やり取りの記録の全文 */
const traced = async (w: AppWorld): Promise<string> => {
  const { logDir } = await w.view();
  const files = fs.readdirSync(logDir).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8'));
  return files.join('');
};

/** シナリオの中で短くする、黙っていると終わりとみなすまでの時間。遅いPCでコマンドが終わるのを待てる長さにする */
const SILENT_MS = 1000;
/** 模擬のKiroが、ワークフローの後に自分から実行するコマンドの目印 */
const CLOSING = '仕上げの確認';

/** 合図を待っている模擬のKiroに、続きを始めさせる */
const letGo = async (w: AppWorld): Promise<void> =>
  fs.writeFileSync(path.join((await w.tool()).data, 'practice-flowgo'), '');

export const appSteps: Steps<AppWorld> = {
  ...terminalSteps,
  ...toolSteps,
  'メインセッションは、「{}」を待っていると分かる': async (w, label) => {
    const stage = (['boot', 'model', 'reply'] as const).find(
      (s) => STAGE_TEXT[s] === label.replace(/^Kiroの/, ''),
    );
    if (stage === undefined) throw new Error(`知らない段階です: ${label}`);
    await waitsAt(w, stage);
  },
  '停止して、続きから再開する': async (w) => await renew(w),
  // 入力が閉じたことを、Windowsでは知らせで受け取れない。その時は、黙っている知らせから再開する
  '自動で再開しなければ、黙っている間に、停止して続きから再開する': async (w) => {
    const x = await w.tool();
    await x.until(
      (v) => selfResumed(v) || (v.main?.stage === 'reply' && v.main.quiet >= 3),
      '再開か沈黙',
    );
    if (!selfResumed(await x.view())) await renew(w);
  },
  '停止して、モデルを「{}」に変えて再開する': async (w, model) => await renew(w, { model }),
  メインセッションの応答を停止する: async (w) => {
    const x = await w.tool();
    await x.do('stopMain', { project: x.project });
  },
  '「{}」と続けて依頼する': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text });
  },
  '記憶に「{}」が残る': async (w, text) => {
    const x = await w.tool();
    await x.until(
      (v) => notesOf(v.projects.find((p) => p.id === x.project) ?? {}).some((n) => n.text === text),
      `記憶「${text}」`,
    );
  },
  '考えている間、黙っている長さは{}秒より短いまま': async (w, n) => {
    const x = await w.tool();
    let most = 0;
    await x.until((v) => {
      most = Math.max(most, v.main?.quiet ?? 0);
      return v.projects.every((p) => p.main === 'idle') && v.msgs.some((m) => m.who === 'main');
    }, '考え終わる');
    expect(most).toBeLessThan(Number(n));
  },
  'しばらく待っても、黙っている長さは0秒のまま': async (w) => {
    await sleep(1500);
    expect((await w.view()).main).toMatchObject({ stage: 'reply', quiet: 0 });
  },
  'メインセッションのツールが、利用の制限を知らせていると分かる': async (w) => {
    await (await w.tool()).until((v) => v.main?.limited === true, '利用の制限の知らせ');
  },
  'やり取りの記録で、最後にツールへ送ったものは「{}」': async (w, text) => {
    const sentLines = (await traced(w)).split('\n').filter((l) => l.includes(' → '));
    expect(sentLines.at(-1)).toContain(text);
  },
  'やり取りの記録に、「{}」と「{}」がある': async (w, ...texts) => {
    const all = await traced(w);
    for (const text of texts) expect(all).toContain(text);
  },
  'やり取りの記録に、文の中身、フォルダ、セッションの番号は1つもない': async (w) => {
    const x = await w.tool();
    const all = await traced(w);
    const { dir = '?', name = '?' } = (await x.view()).projects[0] ?? {};
    for (const text of ['JST', '覚えて', '日付', dir, name, path.basename(x.home)])
      expect(all).not.toContain(text);
    // 模擬のKiroのセッションの番号は「s」とプロセスの番号
    expect(all).not.toMatch(/\bs\d+-\d+/);
  },
  // 会話から分けた相談
  '今の会話から分けて「{}」と相談し、返事を待つ': async (w, text) => {
    const x = await w.tool();
    await x.do('askAside', { project: x.project, text });
    await x.until((v) => v.projects[0]?.aside?.state === 'ready', '相談の返事');
  },
  '{}つ目の返事までの会話から分けて「{}」と相談し、返事を待つ': async (w, n, text) => {
    const x = await w.tool();
    const from = (await x.view()).projects[0]?.forks?.[Number(n) - 1] ?? '';
    await x.do('askAside', { project: x.project, text, from });
    await x.until((v) => v.projects[0]?.aside?.state === 'ready', '相談の返事');
  },
  分けて相談できる返事はない: async (w) =>
    expect((await w.view()).projects[0]?.forks ?? []).toEqual([]),
  '分けた相談に「{}」と返ってくる': async (w, text) =>
    expect((await w.view()).projects[0]?.aside?.talk.at(-1)).toEqual({ who: 'kiro', text }),
  '分けた相談は、{}往復ある': async (w, n) =>
    expect((await w.view()).projects[0]?.aside?.talk).toHaveLength(Number(n) * 2),
  'メインセッションとの会話に、「{}」は出ていない': async (w, text) =>
    expect((await w.view()).msgs.filter((m) => m.text.includes(text))).toEqual([]),
  許可は求められていない: (w) => w.neverAsked(),
  '今の会話から分けて相談しようとすると、「{}」と断られる': async (w, why) => {
    const x = await w.tool();
    await expect(x.do('askAside', { project: x.project, text: '相談' })).rejects.toThrow(why);
  },
  メインセッションのツールを止める: async (w) => {
    const x = await w.tool();
    await x.do('stopMain', { project: x.project });
  },
  分けた相談を終わらせる: async (w) => {
    const x = await w.tool();
    await x.do('closeAside', { project: x.project });
  },
  'プロジェクトのフォルダに、「{}」はない': async (w, file) =>
    expect(fs.existsSync(path.join(await mainDir(w), file))).toBe(false),
  分けた相談はない: async (w) => expect((await w.view()).projects[0]).not.toHaveProperty('aside'),
  // Kiroが覚えていること
  'ツールが覚えていることは「{}」と「{}」で、どのフォルダでも使うのは「{}」だけ': async (
    w,
    one,
    two,
    all,
  ) => {
    const x = await w.tool();
    const { items } = await x.do('memories', { project: x.project });
    expect(items.map((m) => m.title)).toEqual([one, two]);
    expect(items.filter((m) => m.everywhere).map((m) => m.title)).toEqual([all]);
  },
  'ツールが覚えていることを見ようとすると、「{}」と断られる': async (w, why) => {
    const x = await w.tool();
    await expect(x.do('memories', { project: x.project })).rejects.toThrow(why);
  },
  // コードの索引
  コードの索引を使うことにする: async (w) => {
    await (await w.tool()).do('setSettings', { code: true });
  },
  'メインセッションは、コードの索引を使えていて、使える言語サーバーは「{}」だけ': async (
    w,
    name,
  ) => {
    const x = await w.tool();
    const look = await x.do('lookCode', { project: x.project, task: null });
    expect(look).toEqual({
      ok: true,
      why: '',
      servers: [{ name, languages: ['typescript'] }],
      started: false,
    });
  },
  'メインセッションは、コードの索引を使えない': async (w) => {
    const x = await w.tool();
    expect((await x.do('lookCode', { project: x.project, task: null })).ok).toBe(false);
  },
  // できるまで繰り返す
  '準備コマンドが一度だけ失敗する「{}」に、上限{}回で、できるまで繰り返すセッション「{}」を追加する':
    async (w, name, rounds, goal) => {
      const x = await w.tool();
      const mark = path.join(x.data, 'prepared.txt').replaceAll('\\', '/');
      const prepare = `node -e "const f=require('fs');if(!f.existsSync('${mark}')){f.writeFileSync('${mark}','x');process.exit(1)}"`;
      const at = { ...(await w.folder(name)), prepare };
      const { id } = await x.do('addPlace', { project: x.project, ...at });
      await w.session({ place: id, goal, rounds: Number(rounds) });
    },
  '上限「{}」のゴールが、ツールに伝わる': async (w, rounds) => {
    await vi.waitFor(async () => expect(await sets(w)).toContain(`goal=${rounds}`), 20_000);
  },
  '指定を書き残すツールで、サンプルのフォルダを使っている': async (w) => {
    w.options = { bad: 'setlog' };
    await w.tool();
  },
  '指定を書き残すが、ゴールを始めないツールで、サンプルのフォルダを使っている': async (w) => {
    w.options = { bad: 'setlog,nogoal' };
    await w.tool();
  },
  'フォルダ「{}」に、上限{}回で、できるまで繰り返すセッション「{}」を直接追加する': async (
    w,
    name,
    rounds,
    goal,
  ) => {
    await w.session({ folder: await w.folder(name), goal, rounds: Number(rounds) });
  },
  '上限{}回で、できるまで繰り返すセッションを追加しようとすると、「{}」と断られる': async (
    w,
    rounds,
    why,
  ) => {
    const folder = await w.folder('打ち合わせメモ');
    await expect(w.session({ folder, rounds: Number(rounds) })).rejects.toThrow(why);
    expect((await w.view()).tasks).toEqual([]);
  },
  'ツールは、上限「{}」のゴールを1回だけ受け取った': async (w, rounds) =>
    expect((await sets(w)).filter((l) => l.startsWith('goal='))).toEqual([`goal=${rounds}`]),
  // 裏で動くコマンド
  '応答を待たせている「{}」を、裏に回す': async (w, command) => {
    const x = await w.tool();
    const tool = await x.until((v) => v.main?.front?.find((t) => t.title === command), command);
    await x.do('moveBack', { project: x.project, task: null, id: tool.id });
  },
  メインセッションの応答が終わる: async (w) => {
    const x = await w.tool();
    await x.until((v) => v.projects[0]?.main === 'idle' && v.projects[0].waiting === 0, '応答');
  },
  '裏で「{}」が動いている': async (w, command) =>
    expect((await backOf(w, command)).state).toBe('running'),
  '時間のかかるコマンドを、ツールの判断で裏で続けてよいことにする': async (w) => {
    await (await w.tool()).do('setSettings', { backs: true });
  },
  '時間のかかるコマンドを、ツールの判断では裏で続けないことにする': async (w) => {
    await (await w.tool()).do('setSettings', { backs: false });
  },
  '「{}」の許可を求められる': async (w, command) => {
    expect((await w.asked()).command).toBe(command);
  },
  許可を拒否する: async (w) => {
    const { id } = await w.asked();
    await (await w.tool()).do('permit', { id, yes: false });
  },
  裏で動くコマンドはない: async (w) => expect((await w.view()).main?.backs).toBeUndefined(),
  '裏で「{}」を動かしている': async (w, command) => await startBack(w, command),
  '止めても止まらないコマンドを、裏で動かしている': async (w) => {
    w.options = { bad: 'backstays' };
    await startBack(w, 'node watch.mjs');
  },
  '裏の「{}」の出力は「{}」で終わる': async (w, command, end) => {
    const x = await w.tool();
    const { id } = await backOf(w, command);
    const { text } = await x.do('backOut', { project: x.project, task: null, id });
    expect(text.endsWith(`\n${end}`)).toBe(true);
  },
  '裏の「{}」を止める': async (w, command) => await stopBack(w, command),
  '裏の「{}」を止めると、「{}」と断られる': async (w, command, why) =>
    await expect(stopBack(w, command)).rejects.toThrow(why),
  '裏の「{}」は「{}」になる': async (w, command, state) => {
    const x = await w.tool();
    await x.until(
      (v) => v.main?.backs?.some((b) => b.title === command && b.state === state),
      state,
    );
  },
  'メインセッションの会話に、「{}」と届く': async (w, text) => {
    const x = await w.tool();
    await x.until((v) => v.msgs.some((m) => m.who === 'main' && m.text === text), text);
  },
  // エージェントとスキル
  'Gitのないワークスペース「{}」がある': async (w, name) => {
    w.options = { bad: 'setlog' };
    const x = await w.tool();
    const dir = path.join(fs.mkdtempSync(path.join(TMP, 'kit-')), name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'メモ.txt'), 'メモ');
    await x.do('addPlace', { ...PLAIN, project: x.project, name, dir });
  },
  'プロジェクトのフォルダに、エージェント「{}」がある': async (w, name) => {
    w.options = { bad: 'setlog' };
    putIn(await mainDir(w), `agents/${name}.json`, agentFile(name));
  },
  'プロジェクトのフォルダに、MCPを使うエージェント「{}」がある': async (w, name) => {
    const mcpServers = { out: { command: 'x' } };
    putIn(await mainDir(w), `agents/${name}.json`, agentFile(name, { mcpServers }));
  },
  'プロジェクトのフォルダから、エージェント「{}」を消す': async (w, name) =>
    fs.rmSync(path.join(await mainDir(w), '.kiro', 'agents', `${name}.json`)),
  'ワークスペース「{}」に、エージェント「{}」がある': async (w, at, name) =>
    putIn((await workspaceOf(w, at)).dir, `agents/${name}.json`, agentFile(name)),
  'ワークスペース「{}」に、保存した指示「{}」とスキル「{}」がある': async (w, at, one, two) => {
    const { dir } = await workspaceOf(w, at);
    putIn(dir, `prompts/${one}.md`, '---\ndescription: 見直し\n---\n変更を見直してください。\n');
    putIn(dir, `skills/${two}/SKILL.md`, `---\nname: ${two}\ndescription: 出す手順\n---\n手順`);
  },
  '一覧に、ワークスペース「{}」の、保存した指示「{}」とスキル「{}」がある': async (
    w,
    at,
    one,
    two,
  ) => {
    const x = await w.tool();
    const { id } = await workspaceOf(w, at);
    const { items } = await x.do('kit', { project: x.project });
    const same = { place: id, where: at, bad: '', care: '' };
    expect(items).toEqual([
      { ...same, kind: 'prompt', name: one, about: '見直し', text: '変更を見直してください。' },
      { ...same, kind: 'skill', name: two, about: '出す手順', text: '' },
    ]);
  },
  'メインセッションのエージェントを「{}」にする': async (w, name) => await setAgent(w, null, name),
  'メインセッションのエージェントを、ツールの標準に戻す': async (w) => await setAgent(w, null, ''),
  'メインセッションのエージェントに「{}」を選ぶと、「{}」と断られる': async (w, name, why) =>
    await expect(setAgent(w, null, name)).rejects.toThrow(why),
  'ワークスペース「{}」のエージェントを「{}」にする': async (w, at, name) =>
    await setAgent(w, (await workspaceOf(w, at)).id, name),
  'ワークスペース「{}」に、セッション「{}」を直接追加する': async (w, at, goal) => {
    await w.session({ place: (await workspaceOf(w, at)).id, goal });
  },
  'ツールが受け取ったエージェントは「{}」だけ': async (w, all) =>
    expect(await agentsTold(w)).toEqual(list(all)),
  ツールが受け取ったエージェントはない: async (w) => expect(await agentsTold(w)).toEqual([]),
  // モデルとエフォート
  モデルの一覧を読み込む: async (w) => {
    await (await w.tool()).do('loadModels', { tool: 'kiro' });
  },
  'メインセッションのモデルを「{}」、エフォートを「{}」にする': async (w, model, effort) =>
    await setPick(w, null, model, effort),
  'ツールの設定で、モデルが「practice-b」になっている': (w) => {
    w.options = { bad: 'setlog,ownmodel' };
  },
  'ツールの一覧に、Autoがない': (w) => {
    w.options = { bad: 'setlog,noauto' };
  },
  '既定のモデルを「{}」、エフォートを「{}」にする': async (w, model, effort) => {
    await (await w.tool()).do('setStandard', { tool: 'kiro', model: picked(model), effort });
  },
  '既定のモデルは「{}」、エフォートは「{}」': async (w, model, effort) =>
    expect((await w.view()).settings.pick).toEqual({ model, effort }),
  '同時に実行する作業の数を「{}」にして保存する': async (w, max) => {
    const { hooks, backs, code, wtRoot, root, sendKey } = (await w.view()).settings;
    const args = { max: Number(max), hooks, backs, code, wtRoot, root, sendKey };
    await (await w.tool()).do('setSettings', args);
    expect((await w.view()).settings.max).toBe(Number(max));
  },
  'メインセッションのモデルを、既定に従うように戻す': async (w) => await setPick(w, null, '', ''),
  'ワークスペース「{}」のモデルを「{}」、エフォートを「{}」にする': async (
    w,
    name,
    model,
    effort,
  ) => await setPick(w, await placeId(w, name), model, effort),
  'ワークスペース「{}」と「{}」を追加してある': async (w, ...names) => {
    const x = await w.tool();
    for (const name of names)
      await x.do('addPlace', { project: x.project, ...(await w.folder(name)), base: 'main' });
  },
  '「{}」と「{}」に、セッション「{}」と「{}」を直接追加する': async (w, a, b, one, two) => {
    await w.session({ place: await placeId(w, a), goal: one });
    await w.session({ place: await placeId(w, b), goal: two });
  },
  'ワークスペース「{}」に、ワークフローを使うセッション「{}」を追加する': async (w, name, goal) => {
    await w.session({ place: await placeId(w, name), goal, flow: true });
  },
  'メインセッションが使ったモデルは「{}」、エフォートは「{}」と分かる': async (w, name, effort) => {
    const want = { name, effort: effortOf(effort) };
    await (
      await w.tool()
    ).until((v) => {
      const p = v.projects[0];
      return p?.main === 'idle' && p.used?.name === name && p.used.effort === want.effort;
    }, `モデル ${name} ${effort}`);
    expect((await w.view()).main?.use).toMatchObject(want);
  },
  '作業「{}」が使ったモデルは「{}」、エフォートは「{}」と分かる': async (
    w,
    title,
    name,
    effort,
  ) => {
    const { id } = await w.task(title);
    await (
      await w.tool()
    ).until((v) => {
      const used = v.tasks.find((t) => t.id === id)?.used;
      return used?.name === name && used.effort === effortOf(effort);
    }, `モデル ${name} ${effort}`);
  },
  '作業「{}」の段「{}」が使ったモデルは「{}」と分かる': async (w, title, step, name) => {
    const { id } = await w.task(title);
    await (
      await w.tool()
    ).until(
      (v) =>
        v.tasks
          .find((t) => t.id === id)
          ?.act?.stepUses.some((s) => s.title === step && s.use.name === name),
      `段 ${step} のモデル`,
    );
  },
  メインセッションが使ったモデルは分からない: async (w) => {
    const v = await w.view();
    expect([v.main?.use, v.projects[0]?.used]).toEqual([null, undefined]);
  },
  'モデルの一覧は、理由を付けて読み込めないと分かる': async (w) => {
    await expect((await w.tool()).do('loadModels', { tool: 'kiro' })).rejects.toThrow(
      'モデルの一覧を受け取れませんでした',
    );
    expect((await w.view()).models.kiro).toBeUndefined();
  },
  'ツールは、モデルもエフォートも指定されていない': async (w) =>
    expect((await sets(w)).filter((l) => !l.startsWith('new '))).toEqual([]),
  'ツールが受け取った指定は「{}」だけ': async (w, all) =>
    expect((await sets(w)).filter((l) => !l.startsWith('new '))).toEqual(list(all)),
  'メインセッションの会話は、1回しか始まっていない': async (w) => {
    const dir = (await w.view()).projects[0]?.dir;
    expect((await sets(w)).filter((l) => l === `new ${dir}`)).toHaveLength(1);
  },
  '「practice-b」のないツールで、アプリを起動し直す': async (w) => {
    await w.restart({ bad: 'nomodelb' });
  },
  '使っているフォルダを、ワークスペース「{}」として追加してある': async (w, name) => {
    const x = await w.tool();
    await x.do('addPlace', { ...PLAIN, project: x.project, name, dir: w.own });
  },
  'ワークスペース「{}」の名前を「{}」に変える': async (w, name, next) => {
    const id = await placeId(w, name);
    await (await w.tool()).do('savePlace', { ...PLAIN, id, name: next });
  },
  'ワークスペース「{}」の使用許可を取り消す': async (w, name) => {
    await (await w.tool()).do('removePlace', { id: await placeId(w, name) });
  },
  'メインセッションに「{}」と送る': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text });
  },
  'メインセッションが「{}」という理由で止まる': async (w, why) => {
    const x = await w.tool();
    const p = await x.until(
      (v) => v.projects[0]?.main === 'stopped' && v.projects[0],
      'メインセッションの停止',
    );
    expect(p.mainWhy).toContain(why);
    // 送った文は、再開した時に渡せるよう残っている
    expect(p.waiting).toBe(1);
  },
  'フォルダ「{}」で、3つの作業が質問で待つまで進める': async (w, name) => {
    const x = await w.tool();
    for (const goal of ['配送日を出す', '配送日の列を足す', '配送日を並べる']) {
      const place = await placeId(w, name);
      const where =
        place === '' ? { folder: { ...(await w.folder(name)), base: 'main' } } : { place };
      const id = await w.session({ ...where, goal });
      await x.task(id, 'question');
    }
  },
  '動いているツールは{}つ': async (w, n) => expect((await w.view()).running).toBe(Number(n)),
  '一覧を読み込む前は、「{}」と「{}」を選べない': async (w, model, effort) =>
    await expect(setPick(w, null, model, effort)).rejects.toThrow('一覧を読み込んでから'),
  '「{}」と「{}」は選べない': async (w, model, effort) => {
    await expect(setPick(w, null, model, effort)).rejects.toThrow(/一覧にありません|使えません/);
    expect((await w.view()).projects[0]?.pick).toBeUndefined();
  },

  // 前提
  サンプルのフォルダでアプリを開いている: async (w) => {
    // 日本語の1文字の途中で切れて届いても、読めること
    w.options = { bad: 'split' };
    await w.tool();
  },
  '任せ方は、{}にしている': (w, name) => {
    w.trust = trustNamed(name);
  },
  '記録の残るサンプルで、任せ方を計画だけ確認するにして開いている': async (w) => {
    w.trust = 'plan';
    const home = fs.mkdtempSync(path.join(TMP, 'sample-'));
    w.options = { home, args: ['--sample', '--kiro', fakeKiro(home)] };
    await w.tool();
  },
  '記録の残るサンプルで、受け取った文を書き残すツールを使っている': async (w) => {
    w.trust = 'plan';
    const home = fs.mkdtempSync(path.join(TMP, 'sample-'));
    w.options = { home, bad: 'record', args: ['--sample', '--kiro', fakeKiro(home)] };
    await w.tool();
  },
  'サンプルのフォルダで、任せ方を計画だけ確認するにして開いている': async (w) => {
    w.trust = 'plan';
    w.options = { bad: 'split' };
    await w.tool();
  },
  'メインセッションのツールが、コマンド「{}」を実行しようとする': (w, command) => {
    w.trust = 'plan';
    w.options = { env: { KM_MAINRUN: command } };
  },
  'メインセッションのツールが、成果物を1つ書いた後にコマンド「{}」を実行しようとする': (
    w,
    command,
  ) => {
    w.trust = 'plan';
    w.options = { env: { KM_MAINRUN: command } };
  },
  '記録の残るサンプルで、メインセッションのツールが、成果物を1つ書いた後にコマンド「{}」を実行しようとする':
    (w, command) => {
      w.trust = 'plan';
      const home = fs.mkdtempSync(path.join(TMP, 'sample-'));
      const args = ['--sample', '--kiro', fakeKiro(home)];
      w.options = { home, args, env: { KM_MAINRUN: command } };
    },
  'ツールが計画の前に調査を4つ始めようとし、アプリが1つずつ時間をかけて行う': (w) => {
    w.options = { bad: 'scout4', env: { KM_ACT_MS: '600', KM_SLOW: '3000' } };
  },
  'ツールが計画の前に調査を4つ始めようとし、アプリが1つずつ、調査より時間をかけて行う': (w) => {
    w.options = { bad: 'scout4', env: { KM_ACT_MS: '2500' } };
  },
  'ツールが、{}': (w, act) => {
    const run = /^コマンド「(.+)」を実行しようとする$/.exec(act)?.[1];
    const detour = /^コマンド「(.+)」を実行しようとし、拒否されたら別の方法で進める$/.exec(
      act,
    )?.[1];
    if (detour !== undefined)
      w.options = { bad: 'detour', env: { ...w.options.env, KM_RUN: detour } };
    else if (run !== undefined) w.options = { env: { ...w.options.env, KM_RUN: run } };
    else if (act === 'ゆっくり動く') w.options = { env: { KM_SLOW: '400' } };
    else if (act === '受け取った文を、ゆっくり読んで書き残す')
      w.options = { bad: 'record', env: { KM_SLOW: '600' } };
    else {
      const bad = ACTS[act];
      if (bad === undefined) throw new Error(`模擬のKiroにできないことです: ${act}`);
      w.options = { bad };
    }
  },
  'フォルダ「打ち合わせメモ」が、全体をバックアップできないほど大きい': (w) => {
    w.options = { env: { KM_KEEP_FILES: '1' } };
  },
  '自分のフォルダ「{}」でアプリを使っている': async (w, name) => {
    w.useOwn(name);
    await w.tool();
  },
  '自分のフォルダ「{}」で、受け取った文を書き残すツールを使っている': async (w, name) => {
    w.useOwn(name);
    w.options = { ...w.options, bad: 'record' };
    await w.tool();
  },
  'コマンドの許可には、すべて「許可」と答える': (w) => w.answerAll(() => true),
  'コマンドの許可に、すべて「許可」と答える': (w) => w.answerAll(() => true),
  'コミットだけを拒否し、ほかは許可する': (w) =>
    w.answerAll((a) => !/commit/.test(a.command ?? '')),
  'フォルダ「{}」は、Gitで管理していない': async (w, name) => {
    await w.tool();
    fs.rmSync(path.join(await w.dir(name), '.git'), { recursive: true, force: true });
  },
  'フォルダ「{}」に、MCPサーバーの登録がある': async (w, name) => {
    const dir = await w.dir(name);
    fs.mkdirSync(path.join(dir, '.kiro/settings'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.kiro/settings/mcp.json'),
      '{"mcpServers":{"a":{"command":"x"}}}',
    );
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'mcp');
  },

  // 依頼と作業
  注文に配送日を足すよう依頼する: async (w) => await request(w, 0),
  打ち合わせメモをまとめるよう依頼する: async (w) => await request(w, 1),
  注文のAPIを調べるよう依頼する: async (w) => await request(w, 2),
  '「メモ」をまとめるよう依頼する': async (w) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text: `「${w.own}」のメモをまとめて。` });
  },
  共通仕様を承認するところまで進める: agreed,
  '「{}」と、新しい依頼として送信する': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text, fresh: true });
  },
  '依頼は、新しい順に「{}」と、配送日の依頼の2つになる': async (w, title) => {
    const titles = ((await w.view()).projects[0]?.jobs ?? []).map((j) => j.title).toReversed();
    expect(titles).toEqual([title, expect.stringContaining('配送日')]);
  },
  '作業「{}」は、配送日の依頼のまま': async (w, title) => {
    const { jobs = [] } = (await w.view()).projects[0] ?? {};
    expect((await w.task(title)).job).toBe(jobs[0]?.id);
  },
  'フォルダ「{}」の元にするブランチを、ほかの名前に変える': async (w, name) => {
    git(await w.dir(name), 'branch', '-m', 'main', 'trunk');
  },
  '作業「{}」を開始する': async (w, title) => await w.start(title),
  '作業「{}」を、テストコマンドなしで開始する': async (w, title) =>
    await w.start(title, { test: '' }),
  '作業「{}」を共通仕様として承認する': async (w, title) => {
    const { id } = await w.becomes(title, '共通仕様の承認待ち');
    await (await w.tool()).do('approveAgreement', { id });
  },
  '作業「{}」に、メインセッションの提案どおり回答する': async (w, title) => {
    const x = await w.tool();
    const { id } = await w.task(title);
    const text = await x.until((v) => v.tasks.find((t) => t.id === id)?.proposal, '回答の提案');
    await x.do('sendProposal', { id, text });
  },
  '作業「{}」に、メインセッションの提案は付いていない': async (w, title) => {
    expect((await w.task(title)).proposal).toBeNull();
  },
  '作業「{}」に「{}」と修正を依頼する': async (w, title, text) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('answer', { id, text });
  },
  '作業「{}」に「{}」と直接送信する': async (w, title, text) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('tell', { id, text });
  },
  '段「{}」のセッションに、作業「{}」の指示「{}」を直接送信する': async (w, name, title, text) => {
    const t = await w.task(title);
    const step = t.flow?.run?.steps.find((s) => s.title === name)?.id ?? '';
    await (await w.tool()).do('tell', { id: t.id, text, step });
  },
  '作業「{}」を承認する': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('accept', { id });
  },
  '作業「{}」をマージ済みにする': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('merged', { id, sure: true });
  },
  'マージする前に、作業「{}」をマージ済みにする': async (w, title) => {
    const { missing } = await (
      await w.tool()
    ).do('merged', { id: (await w.task(title)).id, sure: false });
    w.missing = missing.map((m) => m.place);
  },
  'マージした後に、作業「{}」をマージ済みにする': async (w, title) => {
    const { id } = await w.task(title);
    expect(await (await w.tool()).do('merged', { id, sure: false })).toEqual({ missing: [] });
  },
  '「{}」のマージが見つからず、作業「{}」は「マージ待ち」のまま': async (w, place, title) => {
    expect(w.missing).toEqual([place]);
    expect((await w.task(title)).state).toBe('ready');
  },
  '作業「{}」を停止する': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('stop', { id });
  },
  '作業「{}」を再開する': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('resume', { id });
  },
  '作業「{}」のここまでの変更を検査する': async (w, title) => {
    const x = await w.tool();
    const { id } = await w.becomes(title, '停止中');
    await x.do('recheck', { id });
    await x.until((v) => v.tasks.find((t) => t.id === id)?.check, '検査の結果');
  },
  '作業「{}」のデータは、「{}」という理由で削除できない': async (w, title, why) => {
    const { area } = await w.task(title);
    const tried = (await w.tool()).do('cleanup', { id: area ?? '', sure: true });
    await expect(tried).rejects.toThrow(why);
  },
  '作業「{}」の再開した会話に、「{}」が渡される': async (w, title, text) => {
    const { id } = await w.task(title);
    await (
      await w.tool()
    ).until(
      (v) =>
        v.msgs.some(
          (m) => m.who === 'manager' && m.to === id && m.text.includes(`今回の指示:\n${text}`),
        ),
      text,
    );
  },
  '作業「{}」をもう一度検査する': async (w, title) => {
    const x = await w.tool();
    const { id, state } = await w.task(title);
    await x.do('recheck', { id });
    // 共通仕様は、検査の後も、承認を待つ状態に戻る
    await x.task(id, state === 'agree' ? 'agree' : 'check');
  },
  '作業「{}」をもう一度検査し、その途中でアプリが落ちて、もう一度起動する': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('recheck', { id });
    await w.crash();
  },
  '作業「{}」は、「{}」という理由で承認できない': async (w, title, why) => {
    const { id } = await w.task(title);
    await expect((await w.tool()).do('accept', { id })).rejects.toThrow(why);
  },
  '作業「{}」は、「{}」という理由で、共通仕様にできない': async (w, title, why) => {
    const { id } = await w.becomes(title, '共通仕様の承認待ち');
    await expect((await w.tool()).do('approveAgreement', { id })).rejects.toThrow(why);
  },
  'フォルダ「{}」を、ワークスペースに追加する': async (w, name) => {
    const x = await w.tool();
    await x.do('addPlace', { project: x.project, ...(await w.folder(name)) });
  },
  '「{}」の作業を1つ頼む': async (w, name) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text: `「${name}」の作業を1つ` });
  },
  '作業「{}」は終わっていると答える': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('asDone', { id });
  },
  'フォルダ「{}」に、セッション「{}」を直接追加する': async (w, name, goal) => {
    await w.session({ folder: await w.folder(name), goal });
  },
  'フォルダ「{}」に、ワークフローを使うセッション「{}」を直接追加する': async (w, name, goal) => {
    await w.session({ folder: await w.folder(name), goal, flow: true });
  },
  '「{}」に、続けてセッション「{}」を追加する': async (w, name, goal) => {
    await w.session({ place: await placeId(w, name), goal });
  },

  '同時に動かせる作業を1つにし、フォルダ「{}」のセッション「{}」を許可の確認で待たせる': async (
    w,
    name,
    goal,
  ) => {
    const x = await w.tool();
    w.answerAll(() => undefined);
    await x.do('setSettings', { ...(await x.view()).settings, max: 1 });
    const id = await w.session({ folder: await w.folder(name), goal });
    await x.until((v) => v.asks.some((a) => a.actor === id), '許可');
  },
  '作業「{}」は、順番を待っていると分かる': async (w, title) => {
    const t = await w.task(title);
    expect(t.next).toBeDefined();
    expect(t.why).toContain('同時に実行できる作業は1つまで');
    expect((await w.view()).turns.filter((n) => n.task === t.id)).toEqual([]);
  },
  '指示「{}」の記録は、1つだけある': async (w, text) => {
    expect((await w.view()).msgs.filter((m) => m.who === 'user' && m.text === text)).toHaveLength(
      1,
    );
  },
  '作業「{}」には、「{}」が1回だけ渡される': async (w, title, text) => {
    const x = await w.tool();
    const { id } = await w.task(title);
    const given = (v: View): number =>
      v.msgs
        .filter((m) => m.who === 'manager' && m.to === id)
        .reduce((n, m) => n + m.text.split(text).length - 1, 0);
    await x.until((v) => given(v) > 0, text, 40_000);
    expect(given(await x.view())).toBe(1);
  },

  // ワークフロー
  '作業「{}」を、ワークフローを使って開始する': async (w, title) => await w.start(title, {}, true),
  '作業「{}」の計画に、段「{}」と「{}」がある': async (w, title, one, two) => {
    expect((await w.task(title)).report?.plan?.map((p) => p.title)).toEqual([one, two]);
  },
  '作業「{}」の計画に、段「{}」が増える': async (w, title, added) => {
    const x = await w.tool();
    await x.until(
      (v) =>
        v.tasks.some(
          (t) => t.title === title && t.state === 'plan' && t.report?.plan?.at(-1)?.title === added,
        ),
      '直した計画',
    );
  },
  '作業「{}」の計画を承認する': async (w, title) => {
    const { id } = await w.becomes(title, '計画の承認待ち');
    await (await w.tool()).do('answerPlan', { id, yes: true });
  },
  '作業「{}」を、ワークフローを使わずに進める': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('answerPlan', { id, yes: false });
  },
  '作業「{}」のワークフローは、まだ始まっていない': async (w, title) => {
    expect((await w.task(title)).flow?.run ?? null).toBeNull();
  },
  '作業「{}」のワークフローは「{}」で、2つの段が済んでいる': async (w, title, label) => {
    const run = (await w.task(title)).flow?.run;
    expect(run && FLOW_LABEL[run.state]).toBe(label);
    expect(run?.steps.map((s) => s.state)).toEqual(['completed', 'completed']);
  },
  '作業「{}」のワークフローは「{}」で、段取りの段と、計画の段「{}」「{}」が済んでいる': async (
    w,
    title,
    label,
    one,
    two,
  ) => {
    const run = (await w.task(title)).flow?.run;
    expect(run && FLOW_LABEL[run.state]).toBe(label);
    expect(run?.steps.map((s) => [s.title, s.state, s.lead ?? false, s.extra])).toEqual([
      [LEAD_TITLE, 'completed', true, false],
      [one, 'completed', false, false],
      [two, 'completed', false, false],
    ]);
  },
  '黙っていると終わりとみなすまでの時間を、短くしている': (w) => {
    w.options = { ...w.options, env: { ...w.options.env, KM_SILENT_MS: String(SILENT_MS) } };
  },
  // 前の版は、この時間の2倍が過ぎると、許可を待っているKiroに次の文を渡していた
  '黙っていると終わりとみなす時間が過ぎても、同じ許可が表示されている': async (w) =>
    await w.sameAsk(SILENT_MS * 2 + 600),
  '終わった後の確認の許可だけは、すぐには答えない': (w) =>
    w.answerAll((a) => (a.command?.includes(CLOSING) === true ? undefined : true)),
  '許可に、終わった後の確認のコマンドが書いてある': async (w) => {
    await w.ask((a) => a.command?.includes(CLOSING) === true, '終わった後の確認の許可');
  },
  'ツールは、確認の途中で次の文を受け取っていない': async (w) => {
    const { data } = await w.tool();
    expect(fs.existsSync(path.join(data, 'practice-flowbutt'))).toBe(false);
  },
  '作業「{}」のワークフローの段「{}」は、知らせのとおりに始まりと終わりの時刻が残る': async (
    w,
    title,
    name,
  ) => {
    const run = (await w.task(title)).flow?.run;
    const step = run?.steps.find((s) => s.title === name);
    const times = [run?.at, step?.at, step?.ended, run?.ended].map((t) => t ?? '');
    expect(times).not.toContain('');
    expect(times).toEqual(times.toSorted());
  },
  '作業「{}」のワークフローで、段「{}」と「{}」が同時に「{}」になる': async (
    w,
    title,
    one,
    two,
    label,
  ) => {
    const t = await (
      await w.tool()
    ).until(
      (v) =>
        v.tasks.find((x) => {
          const steps = x.flow?.run?.steps ?? [];
          const now = (name: string): string | undefined =>
            steps.find((s) => s.title === name && FLOW_LABEL[s.state] === label)?.id;
          return x.title === title && now(one) !== undefined && now(two) !== undefined;
        }),
      '並べて進む段',
      40_000,
    );
    // 図では、同じまとまりの、別の列に入る
    const rows = flowRows(t.flow?.run?.steps ?? []);
    const lanes = rows.flatMap((r) => ('lanes' in r ? [r.lanes] : []));
    expect(lanes.map((l) => l.map((x) => x.map((s) => s.title)))).toEqual([[[one], [two]]]);
    await letGo(w);
  },
  '作業「{}」に様子を聞いた答えは「{}」で、最後の知らせの時刻は変わらない': async (
    w,
    title,
    label,
  ) => {
    const x = await w.tool();
    const signOf = async (want: (s: FlowSign) => boolean): Promise<FlowSign> =>
      await x.until(
        (v) => {
          const sign = v.tasks.find((t) => t.title === title)?.talk?.flow;
          return sign?.asked !== undefined && want(sign) ? sign : undefined;
        },
        '様子を聞いた答え',
        40_000,
      );
    const first = await signOf((s) => (s.asked?.at ?? '') > s.heard);
    const next = await signOf((s) => (s.asked?.at ?? '') > (first.asked?.at ?? ''));
    const { state = null } = next.asked ?? {};
    expect(state === null ? '不明' : FLOW_LABEL[state]).toBe(label);
    expect(next.heard).toBe(first.heard);
    await letGo(w);
  },
  '作業「{}」のワークフローは「{}」になっている': async (w, title, label) => {
    const run = (await w.task(title)).flow?.run;
    expect(run && FLOW_LABEL[run.state]).toBe(label);
  },
  '作業「{}」の検査は、ワークフローが終わった後に行っている': async (w, title) => {
    const { check, flow, id } = await w.task(title);
    const ended = flow?.run?.ended ?? '';
    expect(ended).not.toBe('');
    expect((check?.at ?? '') > ended).toBe(true);
    const told = (await w.view()).msgs.filter((m) => m.task === id && m.text.includes('検査しま'));
    expect(told).toHaveLength(1);
  },
  '作業「{}」に、注意点はない': async (w, title) => {
    const notes = (await w.task(title)).check?.notes ?? [];
    // サンプルのメモは、コマンドでも変えるので、その注意だけが出る
    expect(notes.filter((n) => !n.includes('コマンドなど'))).toEqual([]);
  },
  'ツールは、始めたワークフローの停止を受け取っている': async (w) => {
    const { data } = await w.tool();
    expect(fs.existsSync(path.join(data, 'practice-flowcancel'))).toBe(true);
  },
  '許可に、段「{}」の名前が付いている': async (w, step) => {
    expect((await w.asked()).label).toContain(`段「${step}」`);
  },
  '許可に、実行するコマンドが書いてある': async (w) => {
    expect((await w.asked()).command).toContain('node -e');
  },
  しばらく待つ: async (w) => await w.wait(),
  '作業「{}」は、まだ実行中': async (w, title) => {
    expect((await w.task(title)).state).toBe('running');
  },
  '作業「{}」の質問は「{}」になる': async (w, title, text) => {
    expect((await w.task(title)).report).toMatchObject({ status: 'question', question: text });
  },
  '作業「{}」には、前のワークフローで済んだ段「{}」を伝えている': async (w, title, step) => {
    const { id } = await w.task(title);
    const sent = (await w.view()).msgs.filter((m) => m.to === id).at(-1)?.text ?? '';
    expect(sent).toMatch(new RegExp(`前のワークフロー.*済んだ段: ${step}`, 'u'));
  },

  メインセッションを再開する: async (w) => {
    const x = await w.tool();
    await x.do('resumeMain', { project: x.project });
  },

  // 作業の結果
  '作業「{}」が「{}」になる': async (w, title, label) => {
    await w.becomes(title, label);
  },
  'しばらく待っても、作業「{}」は「{}」のまま': async (w, title, label) => {
    const { since } = await w.becomes(title, label);
    await w.wait();
    expect((await w.becomes(title, label)).since).toBe(since);
  },
  '作業「{}」で変わったファイルは「{}」になる': async (w, title, files) => {
    const t = await w.task(title);
    expect(t.check?.files.map((f) => f.file)).toEqual(list(files));
    const [first = ''] = list(files);
    const at = `/api/diff?id=${t.id}&file=${encodeURIComponent(first)}`;
    const { text } = (await (await (await w.tool()).fetch(at)).json()) as { text: string };
    expect(text).toMatch(/^[+-]/m);
  },
  '作業「{}」の検査が終わり、変わったファイルに「{}」が加わる': async (w, title, file) => {
    const x = await w.tool();
    const has = (t: TaskView): boolean =>
      t.title === title && t.state === 'check' && !t.checking && t.check !== null;
    await x.until(
      (v) => v.tasks.findLast((t) => has(t) && (t.check?.files ?? []).some((f) => f.file === file)),
      `作業「${title}」の変わったファイルに「${file}」`,
    );
  },
  '「{}」は、編集機能以外による変更と分かる': async (w, file) => {
    const files = (await w.view()).tasks.at(-1)?.check?.files ?? [];
    expect(files.filter((f) => f.origin === 'unknown').map((f) => f.file)).toEqual([file]);
  },
  '「{}」は、コマンドが動いていない間の変更と分かる': async (w, file) => {
    const files = (await w.view()).tasks.at(-1)?.check?.files ?? [];
    expect(files.filter((f) => f.origin === 'outside').map((f) => f.file)).toEqual([file]);
  },
  '作業「{}」のテストは合格している': async (w, title) => {
    expect((await w.task(title)).check?.test).toMatchObject({ ok: true });
  },
  '作業「{}」のテストは不合格になっている': async (w, title) => {
    expect((await w.task(title)).check?.test).toMatchObject({ ok: false });
  },
  '作業「{}」の注意点に「{}」とある': async (w, title, note) => {
    expect((await w.task(title)).check?.notes.join('\n')).toContain(note);
  },
  '作業「{}」の理由に「{}」とある': async (w, title, why) => {
    expect((await w.task(title)).why).toContain(why);
  },
  '作業「{}」には、一度だけ聞き直している': async (w, title) => {
    const { id } = await w.task(title);
    const { msgs } = await w.view();
    expect(msgs.filter((m) => m.who === id && m.text.includes('聞き直し'))).toHaveLength(1);
  },
  '指示「{}」は、まだ読まれていない': async (w, text) => {
    const v = await w.view();
    const order = orderIn(v, text);
    expect(order).toBeDefined();
    expect(order?.got).toBeUndefined();
    expect(v.tasks.flatMap((t) => t.orders ?? []).map((o) => o.text)).toEqual([text]);
  },
  '指示「{}」は、「{}」届く': async (w, text, how) => {
    const x = await w.tool();
    const m = await x.until((v) => {
      const found = orderIn(v, text);
      return found?.got === undefined ? null : found;
    }, `指示「${text}」が届くこと`);
    expect(m.way).toBe(WAYS[how]);
    expect((await w.view()).tasks.flatMap((t) => t.orders ?? [])).toEqual([]);
  },
  '作業「{}」のツールへは、アプリから{}回だけ文を渡している': async (w, title, times) => {
    const { id } = await w.task(title);
    const { msgs } = await w.view();
    expect(msgs.filter((m) => m.who === 'manager' && m.to === id)).toHaveLength(Number(times));
  },
  'メインセッションには、「{}」を直接送ったことが伝わる': async (w, text) => {
    const { msgs } = await w.view();
    expect(msgs.filter((m) => m.to === 'main' && m.text.includes(text))).toHaveLength(1);
  },
  '作業「{}」の会話には、操作「{}」、指示「{}」、返事「{}」が、この順に並ぶ': async (
    w,
    ...args
  ) => {
    const [title = '', ...wanted] = args;
    inOrder(await talkIn(w, title), wanted);
  },
  '段「{}」の会話（作業「{}」）には、操作「{}」、指示「{}」、返事「{}」が、この順に並ぶ': async (
    w,
    ...args
  ) => {
    const [name = '', title = '', ...wanted] = args;
    const step = (await w.task(title)).flow?.run?.steps.find((s) => s.title === name)?.id;
    inOrder(await talkIn(w, title, step), wanted);
  },
  '作業「{}」の会話に、操作「{}」が残っている': async (w, title, tool) =>
    inOrder(await talkIn(w, title), [tool]),
  '作業「{}」で、終わらないコマンドが動いている': async (w, title) => {
    const { id } = await w.task(title);
    const x = await w.tool();
    await x.until(
      (v) =>
        v.tasks
          .find((t) => t.id === id)
          ?.act?.tools.some((c) => c.status === 'in_progress' && !c.title.startsWith('編集')),
      '動いているコマンド',
    );
  },
  '作業「{}」の今の操作を止めて、すぐに渡す': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('cut', { id });
  },
  '作業「{}」の操作は、「{}」という理由で止められない': async (w, title, why) => {
    const { id } = await w.task(title);
    await expect((await w.tool()).do('cut', { id })).rejects.toThrow(why);
  },
  '作業「{}」には、「{}」と伝えている': async (w, title, text) => {
    const { id } = await w.task(title);
    const sent = (await w.view()).msgs.filter((m) => m.who === 'manager' && m.to === id);
    expect(sent.at(-1)?.text).toContain(text);
  },
  '許可の履歴に、「{}」の拒否が1つある': async (w, by) => {
    const { perms } = await w.view();
    expect(perms.filter((p) => !p.yes && p.by === by)).toHaveLength(1);
  },
  '作業「{}」には、途中まで変えた「{}」を伝えている': async (w, title, file) => {
    const { id } = await w.task(title);
    const sent = (await w.view()).msgs.filter((m) => m.to === id).at(-1)?.text ?? '';
    expect(sent).toContain('途中まで進んだ作業の続き');
    expect(sent).toContain(file);
  },
  '作業「{}」のフォルダで、承認した共通仕様を読める': async (w, title) => {
    const area = await (await w.tool()).area((await w.task(title)).id);
    const [id = ''] = fs
      .readdirSync(path.join(area.dir, '.kiro-manager'))
      .filter((f) => !f.startsWith('.'));
    const copy = path.join(area.dir, '.kiro-manager', id, 'openapi.json');
    expect(fs.readFileSync(copy, 'utf8')).toContain('deliveryDate');
  },
  '作業「{}」のコミットは、まだない': async (w, title) => {
    expect(await w.commits(title)).toBe('');
  },
  作業は1つもない: async (w) => {
    expect((await w.view()).tasks).toEqual([]);
  },
  作業用コピーは作られていない: async (w) => {
    expect((await w.view()).areas).toEqual([]);
  },
  '作業「{}」の作業用コピーは、作られていない': async (w, title) => {
    expect((await w.task(title)).area).toBeNull();
  },
  元のフォルダは変わっていない: (w) => w.untouched(),
  '内容が空のセッションは、追加できない': async (w) => {
    await expect(w.session({ folder: await w.folder('backend'), goal: ' ' })).rejects.toThrow(
      '[goal]',
    );
  },
  'システムのフォルダを使うセッションは、追加できない': async (w) => {
    const folder = { ...PLAIN, name: 'x', dir: systemPath('/etc') };
    await expect(w.session({ folder })).rejects.toThrow('使えません');
  },
  // メインセッションと会話
  'メインセッションが、依頼の完了を報告する': async (w) => {
    const x = await w.tool();
    await x.until(
      (v) => finishesOf(v.projects.find((p) => p.id === x.project) ?? {}).length > 0,
      '完了の報告',
    );
    // 次の依頼へ進めるように、確かめたことにする
    await readAll(w);
  },
  'メインセッションに、調査の結果「{}」が伝わる': async (w, text) => {
    const v = await w.view();
    expect(v.msgs.some((m) => m.to === 'main' && m.text.includes(text))).toBe(true);
  },
  メインセッションは動いていない: async (w) => {
    expect((await w.view()).projects[0]).toMatchObject({ main: 'idle', started: false });
  },
  'メインセッションが、「{}」という理由で停止する': async (w, why) => {
    const x = await w.tool();
    const p = await x.until((v) => v.projects.find((q) => q.main === 'stopped'), '停止');
    expect(p.mainWhy).toContain(why);
    const v = await x.view();
    expect(v.running).toBe(0);
    expect(v.turns[0]).toMatchObject({ label: 'メインセッションが停止中', task: null });
  },
  'プロジェクトのフォルダにMCPサーバーの登録ができ、メインセッションのツールが落ちる': async (
    w,
  ) => {
    const x = await w.tool();
    const { dir = '' } = (await x.view()).projects.find((p) => p.id === x.project) ?? {};
    fs.mkdirSync(path.join(dir, '.kiro/settings'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.kiro/settings/mcp.json'),
      '{"mcpServers":{"a":{"command":"x"}}}',
    );
    for (const p of running(x)) if (p.cwd === dir) process.kill(p.pid, 'SIGKILL');
    await x.until(() => running(x).every((p) => p.cwd !== dir), 'Kiroの終了');
  },
  '確認が必要なものに、「{}」と「{}」がある': async (w, ...labels) => {
    const x = await w.tool();
    const all = (v: View): boolean => labels.every((l) => v.turns.some((t) => t.label === l));
    await x.until(all, labels.join('、'));
  },
  'メインセッションが応答している間に、すべて停止する': async (w) => {
    const x = await w.tool();
    await x.until((v) => v.projects[0]?.main === 'running', '応答');
    await x.do('stopAll', { project: x.project });
    // 遅いPCでは、止める直前に応答が終わる。その時は、残りの操作を行わずに落ち着く
    await x.until((v) => v.projects[0]?.main !== 'running', 'メインセッションの停止');
  },
  メインセッションから返事が届く: async (w) => {
    await (await w.tool()).until((v) => v.msgs.some((m) => m.who === 'main'), '返事');
  },
  'メインセッションの途中の文は、残っていない': async (w) => {
    const x = await w.tool();
    await x.until((v) => v.projects[0]?.main === 'idle', '返事の終わり');
    expect((await x.view()).main?.live).toBe('');
  },
  '会話に「{}」という知らせが、{}回だけ表示される': async (w, text, n) => {
    const count = (v: View): number => v.msgs.filter((m) => m.text.includes(text)).length;
    await (await w.tool()).until((v) => count(v) === Number(n), `${n}回の知らせ`);
  },
  'しばらく待っても、知らせは増えない': async (w) => {
    await w.wait();
    expect((await w.view()).msgs.filter((m) => m.who === 'manager')).toHaveLength(3);
  },
  '会話のカードのあった所に、「{}」と残る': async (w, text) => {
    const x = await w.tool();
    const m = await x.until((v) => v.msgs.findLast((n) => n.text.startsWith(text)), text);
    // 置く所は、答えた時刻ではなく、カードが出た時刻で決まる
    expect(m).toMatchObject({ to: 'main', task: expect.any(String), asked: expect.any(String) });
    expect((m.asked ?? '') <= m.at).toBe(true);
  },
  '会話には、開始を許可した記録が、提案のあった所に残っている': async (w) => {
    const x = await w.tool();
    // メインセッションが、報告への返事を書き終わるのを待つ
    const v = await x.until(
      (n) => n.projects.every((p) => p.main === 'idle') && n.msgs.at(-1)?.who === 'main' && n,
      '返事の終わり',
    );
    const at = v.msgs.find((m) => m.text.includes('の開始を許可しました'));
    expect(at?.asked).toBeDefined();
    const all = timeline(v.msgs, v.turns).map((i) => i.id);
    // 後から起きた出来事と、今のカードより上にある
    expect(all.indexOf(at?.id ?? '')).toBeLessThan(all.length - 1);
    w.before = order(v);
  },
  '会話とカードは、終了する前と同じ順に並んでいる': async (w) => {
    expect(w.before).toContain('［カード］');
    expect(order(await w.view())).toBe(w.before);
  },

  // 作業に任せる成果物
  '作業のツールが、コマンド「{}」を実行しようとする': async (w, command) => {
    w.trust = 'plan';
    w.options = { env: { KM_RUN: command } };
    await w.tool();
  },
  '記録の残るサンプルで、作業のツールが、コマンド「{}」を実行しようとする': async (w, command) => {
    w.trust = 'plan';
    const home = fs.mkdtempSync(path.join(TMP, 'sample-'));
    const args = ['--sample', '--kiro', fakeKiro(home)];
    w.options = { home, args, env: { KM_RUN: command } };
    await w.tool();
  },
  'プロジェクトのフォルダに、作業が作った「{}」がある': async (w, file) => {
    const at = await w.inProject(file);
    await (await w.tool()).until(() => readOr(at).includes('作業が作った成果物'), at, 40_000);
  },
  'プロジェクトのフォルダの「{}」に、「{}」の内容が入っている': async (w, made, given) => {
    const [at, from] = [await w.inProject(made), await w.inProject(given)];
    const body = fs.readFileSync(from, 'utf8');
    await (await w.tool()).until(() => readOr(at).includes(body), at, 40_000);
  },
  'プロジェクトのフォルダの「{}」は、外のフォルダへのリンクで、中に「{}」がある': async (
    w,
    link,
    file,
  ) => {
    const at = await w.inProject(link);
    const out = fs.mkdtempSync(path.join(TMP, 'out-'));
    fs.writeFileSync(path.join(out, file), MINE);
    fs.symlinkSync(out, at, 'junction');
  },
  '作業「{}」のワークスペースは「{}」と分かる': async (w, title, name) => {
    const t = (await w.view()).tree.find((x) => x.title === title);
    expect(t?.place).toBe(name);
  },
  '作業「{}」には、{}回だけ指示を渡している': async (w, title, n) => {
    const { id } = await w.task(title);
    const given = (await w.view()).msgs.filter((m) => m.who === 'manager' && m.to === id);
    expect(given).toHaveLength(Number(n));
  },

  // メインセッションの成果物
  '「{}」と依頼する': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text });
  },
  'プロジェクトのフォルダに「{}」ができる': async (w, file) => {
    const x = await w.tool();
    await x.until((v) => ownFiles(v).includes(file), file);
    expect(fs.readFileSync(await w.inProject(file), 'utf8')).toContain('メインセッションの追記');
  },
  'プロジェクトのフォルダに、自分で書いた「{}」がある': async (w, file) => {
    fs.writeFileSync(await w.inProject(file), MINE);
  },
  'プロジェクトのフォルダの「{}」の中に、自分で書いた「{}」がある': async (w, name, file) => {
    fs.writeFileSync(path.join(await w.inProject(name), file), MINE);
  },
  'プロジェクトのフォルダの「{}」は、自分で書いた内容になる': async (w, file) => {
    expect(fs.readFileSync(await w.inProject(file), 'utf8')).toBe(MINE);
  },
  'プロジェクトのフォルダの「{}」を、自分で書き換える': async (w, file) => {
    fs.writeFileSync(await w.inProject(file), MINE);
  },
  'プロジェクトのフォルダの中の「{}」を、ワークスペースに追加してある': async (w, name) => {
    const x = await w.tool();
    const dir = await w.inProject(name);
    fs.mkdirSync(dir);
    await x.do('addPlace', { project: x.project, dir, ...PLAIN, name });
  },
  'プロジェクトのフォルダの中の「{}」を、「{}」という名前でワークスペースに追加してある': async (
    w,
    folder,
    name,
  ) => {
    const x = await w.tool();
    const dir = await w.inProject(folder);
    fs.mkdirSync(dir, { recursive: true });
    await x.do('addPlace', { project: x.project, dir, ...PLAIN, name });
  },
  // ワークスペースに入るファイル
  'プロジェクトのフォルダの隣の「{}」を、ワークスペースに追加してある': async (w, name) => {
    const x = await w.tool();
    const dir = path.join(path.dirname(await mainDir(w)), name);
    fs.mkdirSync(dir);
    await x.do('addPlace', { project: x.project, dir, ...PLAIN, name });
  },
  'プロジェクトのフォルダに、自分で作ったフォルダ「{}」がある': async (w, name) => {
    fs.mkdirSync(await w.inProject(name));
  },
  'プロジェクトのフォルダの隣の「{}」に「{}」ができる': async (w, name, file) => {
    const made = path.join(path.dirname(await mainDir(w)), name, file);
    await (await w.tool()).until(() => fs.existsSync(made), `${name}の${file}`, 40_000);
  },
  '左のツリーに、作業は増えていない': async (w) => {
    expect((await w.view()).tree).toEqual([]);
  },
  'メインセッションの成果物は「{}」になる': async (w, files) => {
    const x = await w.tool();
    await x.until((v) => ownFiles(v).join('、') === files, files);
  },
  '成果物「{}」の差分に「{}」とある': async (w, file, text) => {
    const x = await w.tool();
    const t = (await x.view()).tasks.find((n) => n.own === true);
    const r = await x.fetch(`/api/diff?id=${t?.id ?? ''}&file=${encodeURIComponent(file)}`);
    expect(await r.text()).toContain(text);
  },
  '成果物「{}」を元に戻す': async (w, file) => {
    const x = await w.tool();
    const v = await x.until((n) => n.projects[0]?.main === 'idle' && n, '応答の終わり');
    const { id = '' } = v.tasks.findLast((n) => n.own === true) ?? {};
    expect((await x.do('undo', { id, files: [file], force: false })).done).toEqual([file]);
  },
  'すぐに「{}」と、新しい依頼として送信する': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text, fresh: true });
  },
  '依頼「{}」の成果物は「{}」になる': async (w, title, file) => {
    const x = await w.tool();
    const files = (v: View): string[] =>
      v.tasks.filter((t) => t.own === true && t.title === title).flatMap(changedIn);
    await x.until((v) => files(v).length > 0, title);
    expect(files(await x.view())).toEqual([file]);
  },

  // 計画
  '停止した作業「{}」を中止する': async (w, title) => {
    await (await w.tool()).do('dropTask', { id: (await w.task(title)).id });
  },
  '中止した作業「{}」には、もう一度の中止も、送信も、「{}」と断られる': async (w, title, why) => {
    const x = await w.tool();
    const { id } = await w.task(title);
    await expect(x.do('dropTask', { id })).rejects.toThrow(why);
    await expect(x.do('answer', { id, text: '続けて' })).rejects.toThrow(why);
  },
  '順番待ちの作業「{}」を中止する': async (w, title) => {
    await (await w.tool()).do('dropTask', { id: (await w.task(title)).id });
  },
  '作業「{}」は、一度も始まっていない': async (w, title) => {
    const t = (await w.view()).tasks.find((x) => x.title === title);
    expect([t?.state, t?.begun]).toEqual(['dropped', false]);
  },
  '「{}」のテストは、終わるまで時間がかかる': async (w, name) => {
    const x = await w.tool();
    const test = 'node -e "setTimeout(() => {}, 2500)"';
    await x.do('addPlace', { project: x.project, ...(await w.folder(name)), base: 'main', test });
  },
  '「{}」のテストは、終わるまで時間がかかり、動いた回数を数えられる': async (w, name) => {
    const x = await w.tool();
    // 動くたびに、1文字を書き足す
    w.before = path.join(x.data, 'tests.txt').replaceAll('\\', '/');
    const test = `node -e "require('fs').appendFileSync('${w.before}','x');setTimeout(() => {}, 2500)"`;
    await x.do('addPlace', { project: x.project, ...(await w.folder(name)), base: 'main', test });
  },
  '「{}」の準備コマンドは、動いた回数を数えられる': async (w, name) => {
    const x = await w.tool();
    w.before = path.join(x.data, 'prepares.txt').replaceAll('\\', '/');
    const prepare = `node -e "require('fs').appendFileSync('${w.before}','x')"`;
    await x.do('addPlace', {
      project: x.project,
      ...(await w.folder(name)),
      base: 'main',
      prepare,
    });
  },
  '「{}」に、続けてセッション「{}」を追加し、すぐに停止する': async (w, name, goal) => {
    const id = await w.session({ place: await placeId(w, name), goal });
    await (await w.tool()).do('stop', { id });
  },
  '「{}」の準備コマンドは、1回も動いていない': async (w) => {
    await w.wait();
    expect(readOr(w.before)).toBe('');
  },
  '「{}」のテストは、やり直した時に1回だけ動いている': async (w) => {
    // 余分に始まった検査があれば、書き終わるまで待つ
    await w.wait();
    expect(readOr(w.before).length - w.tests).toBe(1);
  },
  '作業「{}」をもう一度検査し、その途中で計画を再開する': async (w, title) => {
    const x = await w.tool();
    const { id } = await w.task(title);
    w.tests = readOr(w.before).length;
    await x.do('recheck', { id });
    await x.do('resumePlan', { id: (await w.going('paused')).id });
  },
  '作業「{}」のテストが始まったら検査を停止し、すぐにもう一度検査する': async (w, title) => {
    const x = await w.tool();
    const { id } = await w.task(title);
    while (!fs.existsSync(w.before)) await sleep(5);
    await x.do('stop', { id });
    w.tests = readOr(w.before).length;
    await x.do('recheck', { id });
  },
  '作業「{}」が、検査に入る': async (w, title) => {
    await (
      await w.tool()
    ).until((v) => v.tasks.some((t) => t.title === title && t.checking), title, 40_000);
  },
  '作業「{}」は、テストに合格している': async (w, title) => {
    const t = (await w.view()).tasks.find((x) => x.title === title);
    expect(t?.check?.test?.ok).toBe(true);
  },
  '計画「{}」の承認を待つカードが出る': async (w, goal) => {
    const plan = await w.planned(goal);
    w.seenPlan = plan.id;
    expect((await w.view()).turns).toContainEqual(
      expect.objectContaining({ id: plan.id, label: '計画の承認', title: goal, task: null }),
    );
  },
  '計画の手順は「{}」になる': async (w, steps) => {
    const v = await w.view();
    const plan = await w.planned();
    const place = (s: Plan['steps'][number]): string =>
      v.places.find((p) => p.id === s.place)?.name ?? s.look?.name ?? '';
    expect(plan.steps.map((s) => `${place(s)}: ${s.title}`)).toEqual(list(steps));
  },
  計画を承認する: async (w) => {
    await approveAll(w);
  },
  '計画「{}」を、すべての手順でワークフローを使うことにして承認する': async (w, goal) => {
    const plan = await w.planned();
    expect(plan.goal).toBe(goal);
    await approveAll(
      w,
      plan.steps.map((x) => x.id),
    );
  },
  計画を中止する: async (w) => {
    await (await w.tool()).do('dropPlan', { id: (await w.planned()).id });
  },
  一時停止した計画を中止する: async (w) => {
    await (await w.tool()).do('dropPlan', { id: (await w.going('paused')).id });
  },
  計画を再開する: async (w) => {
    await (await w.tool()).do('resumePlan', { id: (await w.going('paused')).id });
  },
  すべて停止する: async (w) => {
    const x = await w.tool();
    w.seenPlan = (await x.view()).plans.find((p) => p.state === 'active')?.id ?? '';
    await x.do('stopAll', { project: x.project });
  },
  '初めの調査が始まったら、すぐにすべて停止する': async (w) => {
    const x = await w.tool();
    await x.until((v) => v.tasks.length > 0, '初めの調査');
    await x.do('stopAll', { project: x.project });
  },
  '初めの調査が始まったら、「{}」と送ってから、すべて停止する': async (w, text) => {
    const x = await w.tool();
    await x.until((v) => v.tasks.length > 0, '初めの調査');
    // 遅いPCでは、文の返事を待つ間に、次の操作が進む。待たずに、続けて停止を送る
    const said = x.do('say', { project: x.project, text });
    await sleep(30);
    await x.do('stopAll', { project: x.project });
    await said;
  },
  'メインセッションは「{}」という理由で止まっていて、送った文は残っている': async (w, why) => {
    const [p] = (await w.view()).projects;
    expect(p).toMatchObject({ main: 'stopped', mainWhy: why });
    expect(p?.waiting).toBeGreaterThan(0);
  },
  '初めの調査が終わったら、すぐにすべて停止する': async (w) => {
    const x = await w.tool();
    await x.until((v) => v.tasks[0]?.state === 'done', '初めの調査の完了');
    await x.do('stopAll', { project: x.project });
  },
  'メインセッションの返事が、{}回になる': async (w, n) => {
    await (
      await w.tool()
    ).until((v) => v.msgs.filter((m) => m.who === 'main').length === Number(n), `${n}回の返事`);
  },
  'しばらく待っても、メインセッションの返事は、{}回のまま': async (w, n) => {
    await w.wait();
    await sleep(2000);
    const v = await w.view();
    expect(v.msgs.filter((m) => m.who === 'main')).toHaveLength(Number(n));
    expect(v.projects[0]?.main).toBe('idle');
  },
  // 遅いPCでは、停止が届く前に、次の調査の確認まで進むことがある。数は決めず、止めた後に進まないことを見る
  'しばらく待っても、動いている作業はなく、作業は増えない': async (w) => {
    const before = (await w.view()).tasks.map((t) => t.state);
    await w.wait();
    const after = (await w.view()).tasks.map((t) => t.state);
    expect(after).toEqual(before);
    expect(after.filter(isLive)).toEqual([]);
  },
  'しばらく待っても、調査は1つだけで、「{}」のまま': async (w, label) => {
    await w.wait();
    expect((await w.view()).tasks.map((t) => STATE_LABEL[t.state])).toEqual([label]);
  },
  '作業「{}」のツールが落ちたら、すぐに停止する': async (w, title) => {
    const x = await w.tool();
    const { id } = await w.task(title);
    // 落ちる直前に、この印を残す
    const mark = path.join(await w.dir('打ち合わせメモ'), 'src/途中.txt');
    while (!fs.existsSync(mark)) await sleep(2);
    await sleep(5);
    await x.do('stop', { id });
  },
  'すべて停止し、作業が止まり終わる前に計画を再開する': async (w) => {
    const x = await w.tool();
    const stopped = x.do('stopAll', { project: x.project });
    const plan = await x.until((v) => v.plans.find((p) => p.state === 'paused'), '一時停止', 5000);
    await x.do('resumePlan', { id: plan.id });
    await stopped;
  },
  すべて再開する: async (w) => {
    const x = await w.tool();
    await x.do('resumeAll', { project: x.project });
  },
  '計画が出ている会話で「{}」と返事をする': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text, plan: w.seenPlan });
  },
  '「{}」と返事をし、新しい計画が出る': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text });
    await x.until(
      (v) => v.plans.some((p) => p.state === 'proposed' && p.id !== w.seenPlan),
      '新しい計画',
    );
  },
  '前の計画が出ていた時に書き始めた「{}」を送る': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text, plan: w.seenPlan });
  },
  '前の計画は、もう承認できない': async (w) => {
    const tried = (await w.tool()).do('approvePlan', { id: w.seenPlan, places: [] });
    await expect(tried).rejects.toThrow('もう承認を待っていません');
  },
  '計画は「{}」になる': async (w, state) => {
    expect(state).toBe('進行中');
    await w.going('active');
  },
  'しばらく待っても、計画は「{}」のまま': async (w, state) => {
    expect(state).toBe('承認待ち');
    await w.wait();
    await w.planned();
    expect((await w.view()).plans.map((p) => p.state)).toEqual(['proposed']);
  },
  '計画は「{}」という理由で一時停止する': async (w, why) => {
    const plan = await w.going('paused');
    expect(plan.pause?.why).toContain(why);
  },
  '計画のカードには、追加の計画だと書いてある': async (w) => {
    expect((await w.planned()).adds).toBe((await w.going('active')).id);
  },
  計画は1つもない: async (w) => {
    expect((await w.view()).plans).toEqual([]);
  },
  'フォルダ「{}」と「{}」は、ワークスペースに追加してある': async (w, ...names) => {
    const x = await w.tool();
    for (const name of names) {
      const { dir, ...input } = await w.folder(name);
      await x.do('addPlace', { project: x.project, dir, ...input, base: 'main', test: 'npm test' });
    }
  },
  '作業「{}」が始まる': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).until((v) => v.tasks.some((t) => t.id === id && t.begun), title);
  },
  'しばらく待っても、始まった作業はない': async (w) => {
    await w.wait();
    expect((await w.view()).tasks.filter((t) => t.state !== 'proposed')).toEqual([]);
  },
  '作業「{}」の質問には、メインセッションが答えている': async (w, title) => {
    const { id } = await w.task(title);
    const { msgs } = await w.view();
    expect(msgs.filter((m) => m.to === 'main' && m.text.includes('に直接伝え'))).toEqual([]);
    expect(msgs.some((m) => m.to === id && m.text.includes('YYYY-MM-DD の形のまま'))).toBe(true);
  },
  '利用者に確認したのは、コマンドのほかには「{}」だけになる': async (w, labels) => {
    const { msgs } = await w.view();
    const asked = msgs.filter((m) => m.asked !== undefined && !m.text.includes('コマンドを許可'));
    expect(asked.map((m) => labelOf(m.text))).toEqual(list(labels));
  },
  依頼の完了を確認済みにする: async (w) => {
    await readAll(w);
  },
  '確認が必要なものは、1つもない': async (w) => {
    expect((await w.view()).turns).toEqual([]);
  },
  '急いで答えるものは、1つもない': async (w) => {
    const { turns } = await w.view();
    expect(turns.map((t) => t.kind)).toEqual(['finish']);
    expect(pressing(turns)).toEqual([]);
  },
  'ホームに出す依頼「{}」は、「{}」で、変更{}ファイル、マージ待ち{}件になる': async (
    w,
    title,
    label,
    files,
    merges,
  ) => {
    const item = (await w.view()).requests.find((r) => r.title === title);
    expect(item).toMatchObject({ files: Number(files), merges: Number(merges), tested: true });
    expect(REQUEST_LABEL[item?.state ?? 'talk']).toBe(label);
    expect(item?.report).toBeDefined();
  },
  'メインセッションが応答している間、ホームで「進行中」と出る依頼は「{}」だけ': async (
    w,
    title,
  ) => {
    const x = await w.tool();
    const v = await x.until((n) => n.projects[0]?.main === 'running' && n, '応答');
    expect(v.requests.filter((r) => r.state === 'run').map((r) => r.title)).toEqual([title]);
  },
  '依頼「{}」をマージ済みにする': async (w, title) => {
    expect(await mergeAll(w, title)).toEqual([]);
  },
  'マージする前に、依頼「{}」をマージ済みにする': async (w, title) => {
    w.missing = await mergeAll(w, title);
  },
  '「{}」と「{}」のマージが見つからず、まだ完了にならない': async (w, ...places) => {
    expect(w.missing.toSorted()).toEqual(places.toSorted());
    const { tasks, turns } = await w.view();
    expect(tasks.filter((t) => t.state === 'ready')).toHaveLength(places.length);
    expect(turns.some((t) => t.kind === 'finish')).toBe(true);
  },
  '作業のブランチを、すべて自分でマージする': async (w) => {
    const v = await w.view();
    for (const t of v.tasks.filter((x) => x.state === 'ready')) {
      const place = v.places.find((p) => p.id === t.place);
      const area = v.areas.find((a) => a.id === t.area);
      git(place?.dir ?? '', 'merge', '--no-edit', '-q', area?.branch ?? '');
    }
  },
  '確認が必要なものは「{}」だけになる': async (w, label) => {
    const x = await w.tool();
    await x.until((v) => v.turns.length === 1 && v.turns[0]?.label === label, label);
    await w.still();
    expect((await x.view()).turns.map((t) => t.label)).toEqual([label]);
  },
  'しばらく待っても、{}は動かない': async (w) => await w.still(),
  '「{}」と、進行中の依頼に書き足す': async (w, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text });
  },
  'メインセッションが「{}」と質問する': async (w, text) => {
    await (await w.tool()).until((v) => v.projects[0]?.question?.text === text, text, 40_000);
  },
  '質問のカードは、1つも出ていない': async (w) => {
    const v = await w.view();
    expect(v.projects.flatMap((p) => questionsOf(p))).toEqual([]);
    expect(v.turns.filter((t) => t.kind === 'question')).toEqual([]);
  },
  'メインセッションの質問に「{}」と回答する': async (w, answer) => {
    const x = await w.tool();
    const text = (await x.view()).projects[0]?.question?.text ?? '';
    await x.do('say', { project: x.project, text: `質問「${text}」への回答: ${answer}` });
  },
  '作業「{}」に、「{}」が伝わる': async (w, title, text) => {
    const { id } = await w.task(title);
    await (
      await w.tool()
    ).until((v) => v.msgs.some((m) => m.to === id && m.text.includes(text)), text);
  },
  '会話に「{}」とは出ない': async (w, text) => {
    const x = await w.tool();
    const said = (await x.view()).msgs.filter((m) => m.project === x.project);
    expect(said.length).toBeGreaterThan(0);
    expect(said.filter((m) => m.text.includes(text))).toEqual([]);
  },
  '会話に「{}」と出る': async (w, text) => {
    const x = await w.tool();
    await x.until(
      (v) => v.msgs.some((m) => m.to === 'main' && m.text.includes(text)),
      text,
      40_000,
    );
  },
  '作業「{}」のカードが、会話に出ている': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).until((v) => v.turns.some((t) => t.task === id), title);
  },
  同時に動かせる作業は1つにしている: async (w) => {
    const x = await w.tool();
    await x.do('setSettings', { ...(await x.view()).settings, max: 1 });
  },
  '注文に配送日を足すよう依頼し、共通仕様が決まるところまで進める': async (w) => {
    await request(w, 0);
    await run(w, '計画を承認する');
    const x = await w.tool();
    // 共通仕様の作業のコマンドだけを許可する。次の作業は、初めの許可で待つ
    for (;;) {
      const v = await x.until((n) => (n.tasks.length > 1 || n.asks.length > 0) && n, '共通仕様');
      if (v.tasks.some((t) => t.title === AGREE && t.state === 'done')) break;
      for (const a of v.asks.filter((q) =>
        v.tasks.some((t) => t.id === q.actor && t.title === AGREE),
      ))
        await x.do('permit', { id: a.id, yes: true }).catch(() => undefined);
    }
    await x.until((v) => v.asks.length > 0, '次の作業の許可');
  },
  'しばらく待っても、依頼の完了は報告されない': async (w) => {
    await w.wait();
    expect((await w.view()).projects.flatMap((p) => p.finishes ?? [])).toEqual([]);
  },
  // プロジェクトの記憶と指示
  'プロジェクトの指示を「{}」に変える': async (w, text) => {
    const x = await w.tool();
    await x.do('setProjectGuide', { project: x.project, text });
  },
  '記憶に「{}」を足す': async (w, text) => {
    const x = await w.tool();
    await x.do('setNote', { project: x.project, id: null, text });
  },
  '記憶「{}」を「{}」に直す': async (w, text, next) => {
    const x = await w.tool();
    await x.do('setNote', { project: x.project, id: (await noteOf(w, text)).id, text: next });
  },
  '記憶「{}」を削除する': async (w, text) => {
    const x = await w.tool();
    await x.do('dropNote', { project: x.project, id: (await noteOf(w, text)).id });
  },
  '記憶は「{}」で、「{}」から残したと分かる': async (w, text, from) => {
    expect((await notes(w)).map((n) => [n.text, FROM_LABEL[n.from]])).toEqual([[text, from]]);
  },
  記憶は1つもない: async (w) => expect(await notes(w)).toEqual([]),
  'メインセッションが最後に受け取った文に「{}」とある': async (w, text) =>
    expect((await received(w)).at(-1)).toContain(text),
  'メインセッションが受け取った文のうち、「{}」があるのは1つもない': async (w, text) =>
    expect((await received(w)).filter((q) => q.includes(text))).toEqual([]),
  'プロジェクトの指示は{}文字まで、記憶は1つ{}文字までで、{}件まで保存できる': async (
    w,
    guide,
    note,
    most,
  ) => {
    const x = await w.tool();
    const { project } = x;
    await x.do('setProjectGuide', { project, text: long(guide) });
    await expect(x.do('setProjectGuide', { project, text: long(guide, 1) })).rejects.toThrow(
      '[text]',
    );
    await expect(x.do('setNote', { project, id: null, text: long(note, 1) })).rejects.toThrow(
      '[text]',
    );
    for (let i = 0; i < Number(most); i++)
      await x.do('setNote', { project, id: null, text: long(note) });
    await expect(x.do('setNote', { project, id: null, text: 'x' })).rejects.toThrow('[text]');
    expect(await notes(w)).toHaveLength(Number(most));
  },
  '会話の使用量を{}%と知らせるツールを使っている': (w, percent) => {
    w.options = { bad: 'record', env: { KM_FILLED: percent } };
  },

  '自分のフォルダ「{}」で、使用量を{}%と知らせるツールを使っている': (w, name, percent) => {
    w.useOwn(name);
    w.options.env = { KM_FILLED: percent };
  },
  クレジットを知らせないツールを使っている: (w) => {
    w.options = { bad: 'nocredit' };
  },
  '会話の途中で、古い会話を短くまとめるツールを使っている': (w) => {
    w.options = { bad: 'compact' };
  },
  '1回だけ、応答が長さの上限で途中で終わるツールを使っている': (w) => {
    w.options = { bad: 'toolong' };
  },
  'メインセッションのクレジットは「{}」、前回の応答は「{}」': async (w, all, last) =>
    await (
      await w.tool()
    ).until((v) => {
      const { credits, lately } = v.projects[0]?.chat ?? {};
      return credits?.toFixed(2) === all && lately?.toFixed(2) === last;
    }, `クレジット ${all}`),
  メインセッションのクレジットは分からない: async (w) => {
    const { chat } = (await w.view()).projects[0] ?? {};
    expect([typeof chat?.id, chat?.credits, chat?.lately]).toEqual([
      'string',
      undefined,
      undefined,
    ]);
  },
  'メインセッションが会話を短くまとめた回数は{}回': async (w, n) =>
    await (
      await w.tool()
    ).until((v) => v.projects[0]?.chat?.compacted === Number(n), '短くまとめた回数'),
  'メインセッションの使用量の内訳は、「{}」「{}」「{}」の順で始まる': async (w, ...wanted) => {
    const x = await w.tool();
    const parts = await x.until((v) => v.projects[0]?.chat?.parts, '使用量の内訳');
    const texts = parts.map((p) => `${partLabel(p.kind, 'kiro')} ${p.percent}%`);
    expect(texts.slice(0, wanted.length)).toEqual(wanted);
  },
  'メインセッションの会話を、今まとめる': async (w) => {
    const x = await w.tool();
    await x.do('pack', { project: x.project, task: null });
  },
  'メインセッションの会話をまとめている間に「{}」と送り、返事を待つ': async (w, text) => {
    const x = await w.tool();
    const before = replies(await x.view());
    const packed = x.do('pack', { project: x.project, task: null });
    await x.until((v) => v.main?.packing, 'まとめている途中');
    await x.do('say', { project: x.project, text });
    await packed;
    await x.until((v) => replies(v) > before && v.projects[0]?.main === 'idle', '返事');
  },
  'メインセッションの会話をまとめている間に「{}」と送ってから、エージェントを「{}」にして、返事を待つ':
    async (w, text, agent) => {
      const x = await w.tool();
      const before = replies(await x.view());
      const packed = x.do('pack', { project: x.project, task: null });
      await x.until((v) => v.main?.packing, 'まとめている途中');
      await x.do('say', { project: x.project, text });
      // 送った文が、まとめ終わるのを待ち始めてから、変える
      await x.until((v) => v.projects[0]?.main === 'running', '応答の始まり');
      await setAgent(w, null, agent);
      await packed;
      await x.until((v) => replies(v) > before && v.projects[0]?.main === 'idle', '返事');
    },
  '作業「{}」の会話をまとめている間に「{}」と送ってから、ワークスペース「{}」のエージェントを「{}」にして、報告を待つ':
    async (w, title, text, at, agent) => {
      const x = await w.tool();
      const { id } = await w.task(title);
      const act = (v: View): View['tasks'][number]['act'] =>
        v.tasks.find((t) => t.id === id)?.act ?? null;
      const packed = x.do('pack', { project: x.project, task: id });
      await x.until((v) => act(v)?.packing, 'まとめている途中');
      await x.do('tell', { id, text });
      const place = (await workspaceOf(w, at)).id;
      // 送った文が、まとめ終わるのを待ち始めてから、変える。この間、ツールはまだまとめている
      await sleep(300);
      await setAgent(w, place, agent);
      await packed;
      await x.until(
        (v) => v.msgs.findLast((m) => m.who === 'manager' && m.to === id)?.text.includes(text),
        '渡した文',
      );
    },
  'メインセッションのIDは、前と同じ': async (w) =>
    expect((await w.view()).projects[0]?.chat?.id).toBe(w.chatId),
  'メインセッションの最後の返事は、正しく読めている': async (w) =>
    expect((await w.view()).msgs.findLast((m) => m.who === 'main')?.bad).toBe(''),
  会話をまとめられないツールを使っている: (w) => {
    w.options = { bad: 'packno' };
  },
  'メインセッションの会話は、「{}」という理由でまとめられない': async (w, why) => {
    const x = await w.tool();
    await expect(x.do('pack', { project: x.project, task: null })).rejects.toThrow(why);
  },
  コマンドの隔離が効いているツールを使っている: (w) => {
    w.options = { env: { KM_SANDBOX: 'active' } };
  },
  'メインセッションの、コマンドの隔離は「{}」と分かる': async (w, text) => {
    const { sandbox } = (await w.view()).projects[0]?.chat ?? {};
    expect(sandbox === undefined ? '' : SANDBOX_LABEL[sandbox]).toContain(text);
  },
  // サブエージェント
  '仕事の一部を、サブエージェントに任せるツールを使っている': (w) => {
    w.options = { bad: 'subs' };
  },
  サブエージェントのコマンドが終わらないツールを使っている: (w) => {
    w.options = { bad: 'subs,subhold' };
  },
  '作業「{}」の会話に、返事「{}」、サブエージェント「{}」と「{}」、返事「{}」が、この順に並ぶ':
    async (w, title, before, one, two, after) => {
      const all = await talkIn(w, title);
      inOrder(all, [before, `「${one}」、サブエージェント「${two}」`, after]);
    },
  '作業「{}」のサブエージェント「{}」は「{}」で、返事「{}」と、答え「{}」がある': async (
    w,
    title,
    name,
    look,
    text,
    answer,
  ) => {
    const t = await subIn(w, title, name);
    expect(SUB_LABEL[subLook(t)]).toBe(look);
    expect(t.sub.text).toContain(text);
    // 同じ文を、途中の返事と答えの両方には出さない
    expect(t.sub.text).not.toContain(answer);
    expect(t.sub.answer).toBe(answer);
  },
  '作業「{}」のサブエージェント「{}」は「{}」で、操作「{}」と、答え「{}」がある': async (
    w,
    title,
    name,
    look,
    command,
    answer,
  ) => {
    const t = await subIn(w, title, name);
    expect(SUB_LABEL[subLook(t)]).toBe(look);
    expect(t.sub.marks.map((m) => [m.tool.title, m.tool.status])).toEqual([[command, 'completed']]);
    expect(t.sub.answer).toBe(answer);
  },
  '作業「{}」の返事に、「{}」は混ざっていない': async (w, title, text) => {
    const { id } = await w.task(title);
    const mine = (await w.view()).msgs.filter((m) => m.who === id);
    expect(mine.length).toBeGreaterThan(0);
    for (const m of mine) expect(m.text).not.toContain(text);
  },
  '作業「{}」の報告に、「{}」はない': async (w, title, text) => {
    const { report } = await w.task(title);
    expect(report?.summary).not.toContain(text);
    expect(report?.status).toBe('done');
  },
  '許可に、サブエージェント「{}」の名前が付いている': async (w, name) => {
    expect((await w.asked()).label).toContain(`サブエージェント「${name}」`);
  },
  '作業「{}」のサブエージェント「{}」は、今「{}」と分かる': async (w, title, name, look) => {
    const { id } = await w.task(title);
    await (
      await w.tool()
    ).until((v) => {
      const t = v.tasks.find((x) => x.id === id);
      const all = t === undefined ? [] : entriesOf(v.msgs, t);
      const subs = all.flatMap((e) => (e.kind === 'subs' ? e.tools : []));
      const hit = subs.findLast((x) => x.sub.name === name);
      return hit !== undefined && SUB_LABEL[subLook(hit)] === look;
    }, `サブエージェント「${name}」が「${look}」`);
  },
  'メインセッションの返事か記録に、サブエージェント「{}」と「{}」が付いている': async (
    w,
    ...names
  ) => {
    const { msgs } = await w.view();
    const subs = msgs.flatMap((m) => pastSubs(m.marks));
    expect(subs.map((t) => t.sub.name)).toEqual(names);
    expect(subs.map((t) => t.status)).toEqual(['completed', 'completed']);
  },
  'メインセッションの返事の、どれにも「{}」はない': async (w, text) => {
    const mine = (await w.view()).msgs.filter((m) => m.who === 'main');
    for (const m of mine) expect(m.text).not.toContain(text);
  },
  // 考えた内容
  考えた内容を知らせないツールを使っている: (w) => {
    w.options = { bad: 'nothink' };
  },
  '考えた内容の中に報告の枠を書き、会話の使用量を80%と知らせるツールを使っている': (w) => {
    w.options = { bad: 'record,thinkblock', env: { KM_FILLED: '80' } };
  },
  '考えた内容の中に、報告の枠を書くツールを使っている': (w) => {
    w.options = { bad: 'thinkblock' };
  },
  'メインセッションの最後の返事に、考えた内容「{}」が残っている': async (w, text) => {
    const m = (await w.view()).msgs.findLast((x) => x.who === 'main');
    expect(m?.text).not.toContain(text);
    expect((await thoughtOf(w, m?.thought)).text).toContain(text);
  },
  'メインセッションの最後の返事に、考えた内容はない': async (w) => {
    const v = await w.view();
    expect(v.msgs.findLast((x) => x.who === 'main')).not.toHaveProperty('thought');
  },
  '作業「{}」の返事に、考えた内容「{}」が残っている': async (w, title, text) => {
    const { id } = await w.task(title);
    const m = (await w.view()).msgs.findLast((x) => x.who === id);
    expect(m?.text).not.toContain(text);
    expect((await thoughtOf(w, m?.thought)).text).toContain(text);
  },
  'メインセッションが受け取った文の、どれにも「{}」はない': async (w, text) =>
    expect((await received(w)).join('\n')).not.toContain(text),
  '考えている途中の内容「{}」を、応答が終わる前に読める': async (w, text) => {
    const x = await w.tool();
    const live = await x.until((v) => v.main?.thought, '考えている内容');
    expect((await thoughtOf(w, live.id)).text).toContain(text);
    expect(live.size).toBeGreaterThan(0);
  },
  使用量を知らせないツールを使っている: (w) => {
    w.options = { env: { KM_FILLED: 'none' } };
  },
  '使用量を{}%と、1回だけ知らせるツールを使っている': (w, percent) => {
    w.options = { bad: 'fillonce', env: { KM_FILLED: percent } };
  },
  'メインセッションのIDが分かり、使用量は「{}」': async (w, text) => {
    const x = await w.tool();
    const v = await x.until(
      (now) => (filledText(now.projects[0]?.chat?.filled ?? null) === text ? now : undefined),
      `使用量 ${text}`,
    );
    const id = v.projects[0]?.chat?.id;
    expect(id).toMatch(/^s\d+-\d+$/);
    expect(v.main?.session).toBe(id);
    w.chatId = id ?? '';
  },
  'メインセッションのIDは、前と違う': async (w) =>
    expect([w.chatId, '', undefined]).not.toContain((await w.view()).projects[0]?.chat?.id),
  'メインセッションは終了していて、前と同じIDと、使用量「{}」が残っている': async (w, text) => {
    const v = await w.view();
    const chat = v.projects[0]?.chat;
    expect(v.main).toBeNull();
    expect(chat?.id).toBe(w.chatId);
    expect(filledText(chat?.filled ?? null)).toBe(text);
  },
  '作業「{}」のIDが分かり、使用量は「{}」': async (w, title, text) => {
    const { id } = await w.task(title);
    const x = await w.tool();
    const chat = await x.until((v) => {
      const now = v.tasks.find((t) => t.id === id)?.chat;
      return now !== undefined && filledText(now.filled) === text ? now : undefined;
    }, `使用量 ${text}`);
    w.chatId = chat.id;
  },
  '作業「{}」のIDは、前と違う': async (w, title) =>
    expect([w.chatId, '', undefined]).not.toContain((await w.task(title)).chat?.id),
  '作業「{}」の2つの段に、別々のIDと、使用量「{}」が残っている': async (w, title, text) => {
    const { chat, stepChats = {} } = await w.task(title);
    const steps = Object.values(stepChats);
    expect(steps.map((s) => filledText(s.filled))).toEqual([text, text]);
    expect(new Set([chat?.id, ...steps.map((s) => s.id)]).size).toBe(3);
  },

  '会話の「{}」より古い分を読むと、「{}」とその返事だけが返る': async (w, now, before) => {
    const x = await w.tool();
    const at = (await x.view()).msgs.find((m) => m.who === 'user' && m.text === now)?.id ?? '';
    const r = await x.fetch(`/api/past?project=${x.project}&before=${at}`);
    const { msgs, older } = (await r.json()) as Pick<View, 'msgs' | 'older'>;
    expect(msgs.map((m) => m.who)).toEqual(['user', 'main']);
    expect([msgs[0]?.text, older]).toEqual([before, 0]);
  },

  // 複数の依頼
  '配送日の追加とメモのまとめを、1つの文で依頼する': async (w) => {
    const x = await w.tool();
    const [first = '', second = ''] = (await x.view()).examples;
    await x.do('say', { project: x.project, text: `${first}\nあと、${second}` });
  },
  '配送日の追加と、同じbackendの調査を、1つの文で依頼する': async (w) => {
    const x = await w.tool();
    const [first = '', , third = ''] = (await x.view()).examples;
    await x.do('say', { project: x.project, text: `${first}\nあと、${third}` });
  },
  '調査「{}」は、初めて使うフォルダの許可を待つ': async (w, title) => {
    expect((await w.becomes(title, STATE_LABEL.proposed)).look).not.toBeNull();
  },
  '調査「{}」は、フォルダを聞かずに、開始だけを待つ': async (w, title) => {
    const t = await w.becomes(title, STATE_LABEL.proposed);
    expect(t.look).toBeNull();
    expect((await w.view()).places.find((p) => p.id === t.place)?.name).toBe('backend');
  },
  '依頼は「{}」と「{}」の2つになる': async (w, ...titles) =>
    expect((await requests(w)).map((r) => r.job.title)).toEqual(titles),
  '計画「{}」を承認する': async (w, goal) => await approveAll(w, [], goal),
  '依頼「{}」の完了が報告される': async (w, title) => {
    const x = await w.tool();
    const id = await requestId(w, title);
    await x.until((v) => finishOf(v, x.project, id), `「${title}」の完了`, 60_000);
  },
  '依頼「{}」は「{}」になる': async (w, title, label) => await requestBecomes(w, title, label),
  '依頼「{}」は「{}」のまま': async (w, title, label) => {
    await requestBecomes(w, title, label);
    await w.wait();
    const id = await requestId(w, title);
    expect((await requests(w)).find((r) => r.job.id === id)?.label).toBe(label);
  },
  'その計画は、追加の計画ではない': async (w) => expect((await w.planned()).adds).toBeNull(),
  'その計画は、依頼「{}」への追加になっている': async (w, title) => {
    const plan = await w.planned();
    const id = await requestId(w, title);
    expect(plan.job).toBe(id);
    expect((await w.view()).plans.find((p) => p.id === plan.adds)?.job).toBe(id);
  },
  '起動に時間のかかるツールで、サンプルのフォルダを開いている': async (w) => {
    w.options = { bad: 'split,slowstart' };
    await w.tool();
  },
  同時に動かせる作業を8つにする: async (w) => {
    const x = await w.tool();
    await x.do('setSettings', { ...(await x.view()).settings, max: 8 });
  },
  'フォルダ「{}」に、調査のセッションを7つ、続けて追加する': async (w, name) => {
    await w.session({ folder: await w.folder(name), kind: 'research', goal: '調査1' });
    const place = await placeId(w, name);
    for (const n of [2, 3, 4, 5, 6, 7]) {
      await sleep(100);
      await w.session({ place, kind: 'research', goal: `調査${n}` });
    }
  },
  '7つの調査は、1つも止まらずに終わる': async (w) => {
    const x = await w.tool();
    const v = await x.until(
      (n) => n.tasks.length === 7 && n.tasks.every((t) => !isLive(t.state)) && n,
      '調査の終わり',
      40_000,
    );
    expect(v.tasks.map((t) => [t.title, t.state])).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => [`調査${n}`, 'done']),
    );
  },
  '作業「{}」のツールは、もう動いていない': async (w, title) => {
    const { id } = await w.task(title);
    await (await w.tool()).until((v) => v.tasks.some((t) => t.id === id && t.act === null), '停止');
  },
  'メインセッションが受け取った文のうち、「{}」があるのは1つ': async (w, text) =>
    expect((await received(w)).filter((q) => q.includes(text))).toHaveLength(1),
  同時に動かせる作業を3つにする: async (w) => {
    const x = await w.tool();
    await x.do('setSettings', { ...(await x.view()).settings, max: 3 });
  },
  '作業「{}」のコマンドだけに、「許可」と答える': async (w, title) => {
    const { id } = await w.task(title);
    w.answerAll((a) => (a.actor === id ? true : undefined));
  },
  '完了の報告は、依頼ごとに1つずつある': async (w) => {
    const v = await w.view();
    const jobs = finishesOf(v.projects[0] ?? {}).map((f) => f.job);
    expect(jobs).toHaveLength(2);
    expect(new Set(jobs).size).toBe(2);
    expect(v.turns.filter((t) => t.kind === 'finish').map((t) => t.job)).toEqual(jobs);
  },
  '依頼「{}」の完了を確認済みにする': async (w, title) => {
    const x = await w.tool();
    await x.do('keepGoing', { project: x.project, job: await requestId(w, title) });
  },
  '完了の報告のカードは「{}」だけになる': async (w, title) => {
    const { turns } = await w.view();
    expect(turns.filter((t) => t.kind === 'finish').map((t) => t.job)).toEqual([
      await requestId(w, title),
    ]);
  },
  '依頼「{}」を停止する': async (w, title) => {
    const x = await w.tool();
    await x.do('stopRequest', { project: x.project, job: await requestId(w, title) });
  },
  'メインセッションが応答している間に、その依頼を停止しようとすると、「{}」と断られる': async (
    w,
    why,
  ) => {
    const x = await w.tool();
    const v = await x.until((n) => n.projects[0]?.main === 'running' && n, '応答');
    const job = requestList(v, x.project).at(-1)?.job.id ?? '';
    await expect(x.do('stopRequest', { project: x.project, job })).rejects.toThrow(why);
  },
  '依頼「{}」を再開する': async (w, title) => {
    const x = await w.tool();
    const job = await requestId(w, title);
    const plan = await x.until(
      (v) => v.plans.find((p) => p.job === job && p.state === 'paused'),
      `「${title}」の一時停止`,
    );
    await x.do('resumePlan', { id: plan.id });
  },
  '依頼「{}」の質問と、依頼「{}」の質問が、両方出ている': async (w, ...titles) => {
    const x = await w.tool();
    const ids: string[] = [];
    for (const title of titles) ids.push(await requestId(w, title));
    const v = await x.until(
      (n) => ids.every((id) => questionOf(n, x.project, id) !== undefined) && n,
      '2つの質問',
    );
    expect(v.turns.filter((t) => t.kind === 'question').map((t) => t.job)).toEqual(ids);
  },
  '依頼「{}」の質問に「{}」と回答する': async (w, title, answer) => {
    const x = await w.tool();
    const q = questionOf(await x.view(), x.project, await requestId(w, title));
    const text = `質問「${q?.text ?? ''}」への回答: ${answer}`;
    await x.do('say', { project: x.project, text, question: q?.id ?? '' });
  },
  '依頼「{}」の質問は、まだ出ている': async (w, title) => {
    const x = await w.tool();
    expect(questionOf(await x.view(), x.project, await requestId(w, title))).toBeDefined();
  },
  '依頼「{}」を送り先にして、「{}」と送信する': async (w, title, text) => {
    const x = await w.tool();
    await x.do('say', { project: x.project, text, job: await requestId(w, title) });
  },
  '計画が2つ出ている会話で「{}」と返事をする': async (w, text) => {
    const x = await w.tool();
    await x.until((v) => v.plans.filter((p) => p.state === 'proposed').length === 2, '2つの計画');
    await x.do('say', { project: x.project, text });
  },
  '作業「{}」への指示に、共通仕様は書いていない': async (w, title) =>
    expect(await given(w, title)).not.toContain('で承認済みです'),
  '作業「{}」への指示に、共通仕様が書いてある': async (w, title) =>
    expect(await given(w, title)).toContain('で承認済みです'),
  '記録を2.12の形に直し、質問「{}」と完了の報告「{}」を残して、もう一度起動する': async (
    w,
    text,
    finish,
  ) => {
    const x = await w.tool();
    const { id } = await w.planned();
    await ledger(w, (db) => {
      const row = db.prepare("SELECT json FROM doc WHERE kind='project' AND id=?").get(x.project);
      const {
        finishes: _,
        agreements: _a,
        more: _m,
        ...old
      } = JSON.parse(String(row?.['json'])) as Project;
      const doc = { ...old, question: { text, options: [] }, finish, nudged: false };
      const save = db.prepare('UPDATE doc SET json=? WHERE kind=? AND id=?');
      save.run(JSON.stringify(doc), 'project', x.project);
    });
    await w.restart();
    expect((await w.planned()).id).toBe(id);
  },
  '質問「{}」と、完了の報告「{}」のカードが出ている': async (w, text, finish) => {
    const { turns, projects } = await w.view();
    expect(turns.map((t) => [t.kind, t.title])).toEqual(
      expect.arrayContaining([
        ['question', text],
        ['finish', finish],
      ]),
    );
    // 前の版の欄は、空にしてある
    expect(projects[0]?.finish).toBeNull();
  },
  '調査のうち3つは「{}」になり、残りの1つは「{}」になる': async (w, over, left) => {
    for (const n of [1, 2, 3]) await w.becomes(`調査${n}`, over);
    await w.becomes('調査4', left);
  },
  '任せ方を、{}に変える': async (w, name) => {
    const x = await w.tool();
    await x.do('setTrust', { project: x.project, trust: trustNamed(name) });
  },

  // 発言への返信
  '依頼「{}」の完了の報告に、「{}」と返信する': async (w, title, text) => {
    const id = await requestId(w, title);
    await replyTo(w, text, (v) => v.turns.find((t) => t.kind === 'finish' && t.job === id)?.id);
  },
  '自分の初めの文に、「{}」と返信する': async (w, text) => await replyTo(w, text, firstOfMine),
  '計画「{}」のカードに、「{}」と返信する': async (w, goal, text) => {
    const { id } = await w.planned(goal);
    await replyTo(w, text, () => id);
  },
  '一時停止した計画「{}」のカードに、「{}」と返信する': async (w, goal, text) =>
    await replyTo(
      w,
      text,
      (v) => v.turns.find((t) => t.label === '計画の一時停止' && t.title === goal)?.id,
    ),
  '依頼「{}」の質問のカードに、「{}」と返信する': async (w, title, text) => {
    const id = await requestId(w, title);
    await replyTo(w, text, (v) => v.turns.find((t) => t.kind === 'question' && t.job === id)?.id);
  },
  'メインセッションが応答している間に、自分の初めの文へ「{}」と返信する': async (w, text) => {
    await request(w, 0);
    await replyTo(w, text, (v) =>
      v.projects.some((p) => p.main === 'running') ? firstOfMine(v) : undefined,
    );
  },
  'もうないカードに、「{}」と返信する': async (w, text) => {
    const x = await w.tool();
    w.before = String((await x.view()).msgs.length);
    const tried = x.do('say', { project: x.project, text, reply: `${x.project}-finish-k99` });
    w.refused.error = await tried.then(
      () => '',
      (e: unknown) => String(e),
    );
  },
  '「{}」と断られ、会話には何も残らない': async (w, text) => {
    expect(w.refused.error).toContain(text);
    expect(String((await w.view()).msgs.length)).toBe(w.before);
  },
  '自分の初めの文と、メインセッションの初めの返事は、どの依頼のものとも記録されていない': async (
    w,
  ) => expect(await firstJobs(w)).toEqual([undefined, undefined]),
  '自分の初めの文と、メインセッションの初めの返事は、依頼「{}」のもの': async (w, title) => {
    const id = await requestId(w, title);
    expect(await firstJobs(w)).toEqual([id, id]);
  },
  'メインセッションが受け取った文に、返信先として「{}」が引用されている': async (w, text) => {
    const quotes = await quotesIn(w);
    expect(quotes).toHaveLength(1);
    const lines = (quotes[0] ?? '').split('\n').slice(1, -1);
    expect(lines.every((l) => l.startsWith('> '))).toBe(true);
    expect(lines.join('\n')).toContain(text);
  },
  'しばらく待っても、質問「{}」は出たまま': async (w, text) => {
    await w.still();
    expect((await w.view()).projects[0]?.question?.text).toBe(text);
  },
  送り先のない文として渡っている: async (w) => {
    const all = await received(w);
    expect(all.at(-1)).toContain('利用者から:\nこれは今週中に');
  },
  '計画「{}」は、依頼「{}」のもの': async (w, goal, title) =>
    expect((await w.planned(goal)).job).toBe(await requestId(w, title)),
  '自分の文「{}」に、返信先と、依頼「{}」が記録されている': async (w, text, title) => {
    const m = (await w.view()).msgs.find((x) => x.who === 'user' && x.text === text);
    expect(m?.reply?.who).toBe('card');
    expect(m?.job).toBe(await requestId(w, title));
  },
  '依頼「{}」の計画は、承認を待ったまま': async (w, title) => {
    const id = await requestId(w, title);
    await w.wait();
    expect((await w.view()).plans.find((p) => p.job === id)?.state).toBe('proposed');
  },
  '計画「{}」は承認されている': async (w, goal) => {
    const x = await w.tool();
    const over = (v: View): boolean =>
      v.plans.some((p) => p.goal === goal && (p.state === 'active' || p.state === 'done'));
    await x.until(over, `計画「${goal}」の承認`);
  },
  '会話の記録を2.21の形に直して、もう一度起動する': async (w) => {
    await ledger(w, (db) => {
      const save = db.prepare("UPDATE doc SET json=? WHERE kind='msg' AND id=?");
      for (const row of db.prepare("SELECT id, json FROM doc WHERE kind='msg'").all()) {
        const { job: _, reply: _r, ...old } = JSON.parse(String(row['json'])) as Message;
        save.run(JSON.stringify(old), String(row['id']));
      }
    });
    await w.restart();
  },

  // 許可
  許可が表示される: async (w) => {
    await w.asked();
  },
  '許可「{}」が表示される': async (w, command) => {
    await w.ask((a) => a.command === command, `許可「${command}」`);
  },
  'しばらく待っても、同じ許可が表示されている': async (w) => await w.sameAsk(),
  許可は一度も表示されていない: (w) => w.neverAsked(),
  '許可の注意に「{}」とある': async (w, care) => {
    await w.ask((a) => a.care.join('\n').includes(care), `注意「${care}」のある許可`);
  },
  許可に注意は付いていない: async (w) => {
    expect((await w.asked()).care).toEqual([]);
  },
  '許可に、実行するフォルダとして、ワークスペースの外のフォルダが書いてある': async (w) => {
    const a = await w.asked();
    const area = await (await w.tool()).area(a.actor);
    expect(a.cwd).toBe(path.dirname(area.dir));
  },
  '「次から確認しない」は選べない': async (w) => {
    // コマンドでなければ、案そのものがない
    expect((await w.asked()).learn?.bar).not.toBe('');
  },
  '表示された許可に「{}」と答える': async (w, answer) => {
    const { id } = await w.asked();
    await (await w.tool()).do('permit', { id, yes: answer.startsWith('許可') });
  },
  拒否したファイルは作られていない: async (w) => {
    const v = await w.view();
    const { cwd = '' } = v.areas[0] ?? {};
    const [file = ''] = v.perms.at(-1)?.files ?? [];
    expect(cwd).not.toBe('');
    expect(file).not.toBe('');
    expect(fs.existsSync(path.resolve(cwd, file))).toBe(false);
  },
  'ツールに「常に許可」は渡っていない': async (w) => {
    expect(fs.existsSync(path.join((await w.tool()).data, 'practice-ALWAYS'))).toBe(false);
  },
  '許可の履歴に「{}」が「{}」と残る': async (w, what, answer) => {
    expect((await w.view()).perms.at(-1)).toMatchObject({ what, yes: answer === '許可' });
  },
  '許可の履歴に「{}」という理由の「{}」が残る': async (w, why, answer) => {
    expect((await w.view()).perms.at(-1)).toMatchObject({
      by: expect.stringContaining(why),
      yes: answer === '許可',
    });
  },
  '許可の履歴の最後は「{}」になっている': async (w, answer) => {
    const v = await w.view();
    expect(v.asks).toEqual([]);
    expect(v.perms.at(-1)).toMatchObject({ yes: answer === '許可' });
  },
  '許可の履歴は、すべて「{}」による「{}」になっている': async (w, by, answer) => {
    const { perms } = await w.view();
    expect(perms.length).toBeGreaterThan(1);
    for (const p of perms) expect(p).toMatchObject({ by, yes: answer === '許可' });
  },
  '許可の履歴が、前から{}件ある': async (w, count) => {
    w.options = { home: fs.mkdtempSync(path.join(TMP, 'perms-')) };
    w.options.args = ['--sample', '--kiro', fakeKiro(w.options.home ?? '')];
    const { project } = await w.tool();
    await w.close();
    await ledger(w, (db) => {
      const put = db.prepare("INSERT INTO doc (kind,id,json) VALUES ('perm',?,?)");
      for (let i = 1; i <= Number(count); i++) {
        const id = `p${String(i).padStart(7, '0')}`;
        const perm = { id, project, actor: 'main', label: '', what: `${i}`, files: [], yes: true };
        put.run(id, JSON.stringify({ ...perm, by: 'あなた', at: new Date().toISOString() }));
      }
    });
    await w.restart();
  },
  '許可の履歴は新しい{}件で、古い{}件が残っていると分かる': async (w, count, left) => {
    const { perms, permsLeft } = await w.view();
    expect([perms.length, permsLeft]).toEqual([Number(count), Number(left)]);
    expect(perms.at(-1)?.what).toBe(String(Number(count) + Number(left)));
  },
  '自動承認を{}にする': async (w, on) => {
    const x = await w.tool();
    await x.do('setAuto', { project: x.project, on: on === 'オン' });
  },
  自動承認はオンになっている: async (w) => {
    expect((await w.view()).projects.map((p) => p.auto)).toEqual([true]);
  },
  '起動し直しても自動承認を残す設定を、{}にする': async (w, on) => {
    const x = await w.tool();
    await x.do('setAutoKeep', { project: x.project, on: on === 'オン' });
  },
  '任せ方は、{}になっている': async (w, name) => {
    const x = await w.tool();
    const p = (await x.view()).projects.find((n) => n.id === x.project);
    expect(p === undefined ? '' : TRUST[trustOf(p)]).toBe(name);
  },
  '起動し直しても自動承認を残す設定は、{}になっている': async (w, on) => {
    const x = await w.tool();
    const p = (await x.view()).projects.find((n) => n.id === x.project);
    expect(p?.autoKeep === true).toBe(on === 'オン');
  },
  '打ち合わせメモのフォルダは、もうワークスペースになっている': async (w) => {
    const x = await w.tool();
    await x.do('addPlace', { project: x.project, ...(await w.folder('打ち合わせメモ')) });
  },
  自動承認はオフになっている: async (w) => {
    expect((await w.view()).projects.map((p) => p.auto)).toEqual([false]);
  },

  // 自動承認の範囲
  'プッシュ先のあるワークスペースで、見つけられない書き方のプッシュを、ツールが実行しようとする':
    async (w) => {
      const way =
        "require('child_process').spawnSync('git',['pu'+'sh','origin','HEAD:refs/heads/kari'])";
      w.options = { env: { KM_RUN: `node -e "${way}"` } };
      const x = await w.tool();
      w.own = fs.mkdtempSync(path.join(TMP, 'hub-'));
      git(w.own, 'init', '--bare');
      const backend = path.join(x.data, 'places', 'backend');
      git(backend, 'remote', 'add', 'origin', w.own);
      // 止めていなければ届くことを、先に確かめる
      git(backend, 'push', 'origin', 'HEAD:refs/heads/before');
      expect(git(w.own, 'branch', '--list')).toContain('before');
    },
  'プッシュ先に、ブランチは届いていない': (w) => {
    expect(git(w.own, 'branch', '--list')).not.toContain('kari');
  },
  '自動承認の範囲を「{}」にする': async (w, name) => await setRange(w, rangeNamed(name)),
  '「{}」だけを「{}」に変えて、範囲「{}」を使う': async (w, kind, effect, name) =>
    await setRange(w, { ...rangeNamed(name), [kindNamed(kind)]: effectNamed(effect) }),
  '確かめずに、自動承認の範囲を「{}」にしようとする': async (w, name) => {
    const x = await w.tool();
    const args = { project: x.project, range: rangeNamed(name), rules: [], sure: false };
    const { saved, loose } = await x.do('setRange', args);
    w.wide = { saved, wide: loose.map((k) => KINDS[k].name) };
  },
  '範囲は「{}」のままで、「{}」が確認なしになると伝わる': async (w, name, kind) => {
    expect(w.wide.saved).toBe(false);
    expect(w.wide.wide).toContain(kind);
    expect(await rangeNow(w)).toBe(name);
  },
  '「{}」を許可にした範囲を保存しようとする': async (w, kind) => {
    const range = { ...RANGES.known.range, [kindNamed(kind)]: 'allow' as const };
    const tried = setRange(w, range);
    w.refused.error = await tried.then(
      () => '',
      (e: unknown) => String(e),
    );
  },
  '自動承認の範囲は「{}」になっている': async (w, name) => {
    expect(await rangeNow(w)).toBe(name);
  },
  '許可の履歴のどこかに、「{}」が「{}」と残る': async (w, what, answer) =>
    await permitted(w, (p) => p.what === what && p.yes === (answer === '許可')),
  'ツールに、拒否した理由「{}」が伝わっている': async (w, why) => {
    const read = (v: View): Message | undefined =>
      v.msgs.find((m) => /途中の指示「[^」]*/.test(m.text) && m.text.includes(why));
    await (await w.tool()).until(read, `理由「${why}」`);
  },
  '会話に「{}」を拒否した記録が残る': async (w, kind) => {
    const { msgs } = await w.view();
    const line = msgs.find((m) => m.who === 'manager' && m.text.includes('の操作を拒否しました'));
    expect(line?.text).toContain(kind);
  },

  // 許可のルール
  'アプリ全体に、ルール「{}」を足す': async (w, rule) => await addRule(w, 'app', rule),
  '開いているプロジェクトに、ルール「{}」を足す': async (w, rule) =>
    await addRule(w, 'project', rule),
  '許可の履歴に、「{}」が、ルール「{}（{}）」による「{}」と残る': async (
    w,
    what,
    rule,
    of,
    answer,
  ) =>
    await permitted(
      w,
      (p) =>
        p.what === what && p.by === `ルール: ${rule}（${of}）` && p.yes === (answer === '許可'),
    ),
  '許可の履歴に「{}」という理由の「{}」が、いつか残る': async (w, why, answer) =>
    await permitted(w, (p) => p.by.includes(why) && p.yes === (answer === '許可')),
  '確かめずに、アプリ全体に、ルール「{}」を足そうとする': async (w, rule) => {
    const args = { project: null, id: null, rule: ruleOf(rule), sure: false };
    w.wide = await (await w.tool()).do('saveRule', args);
  },
  'ルールは保存されず、「{}」も確認なしで動くと伝わる': async (w, command) => {
    expect(w.wide.saved).toBe(false);
    expect(w.wide.wide).toContain(command);
    expect((await w.view()).ruleSet.rules).toEqual([]);
  },
  'アプリ全体のルールは「{}」になっている': async (w, names) => {
    const { rules } = (await w.view()).ruleSet;
    expect(rules.map(ruleName)).toEqual(quoted(`「${names}」`));
  },
  '開いているプロジェクトのルールは「{}」になっている': async (w, names) => {
    const rules = await ownRules(w);
    expect(rules.map(ruleName)).toEqual(quoted(`「${names}」`));
  },
  'アプリ全体のルールは、まだない': async (w) => {
    expect((await w.view()).ruleSet).toEqual({ rules: [], sources: [] });
  },
  'コマンド「{}」を試すと、「{}」になり、理由に「{}」とある': async (w, text, effect, why) => {
    const x = await w.tool();
    const tried = await x.do('tryRule', { project: x.project, target: 'shell', text });
    expect(EFFECT_LABEL[tried.effect]).toBe(effect);
    expect(tried.why.join('\n')).toContain(why);
  },
  'ツールの設定で許可されたコマンド「{}」を、ツールが確認を求めずに実行する': (w, command) => {
    w.options = { env: { KM_FREE: command } };
  },

  // 自動承認の相談
  '自動承認について「{}」とツールに相談する': async (w, text) => {
    const x = await w.tool();
    await x.do('askAdvice', { project: x.project, text, plan: null });
  },
  '相談の案が届き、「{}」は「{}」、「{}」は「{}」になっている': async (w, a, x, b, y) => {
    const { plan } = await advised(w);
    expect(plan?.range).toMatchObject({
      [kindNamed(a)]: effectNamed(x),
      [kindNamed(b)]: effectNamed(y),
    });
  },
  '範囲を「{}」にした時の例では、「{}」は「{}」になる': async (w, name, command, effect) => {
    const x = await w.tool();
    const args = { project: x.project, range: rangeNamed(name), rules: [] };
    const { samples } = await x.do('lookRange', args);
    const after = samples.find((s) => s.command === command)?.after;
    expect(after === undefined ? '' : EFFECT_LABEL[after]).toBe(effect);
  },
  '相談のツールは、どのファイルも変えていない': async (w) => {
    const x = await w.tool();
    await x.until((v) => v.running === 0, '相談のKiroの終わり');
    const { dir = '' } = (await x.view()).projects.find((p) => p.id === x.project) ?? {};
    const left = [path.join(x.data, 'advice'), dir].flatMap((d) =>
      fs.readdirSync(d, { recursive: true }).filter((f) => String(f).endsWith('note.txt')),
    );
    expect(left).toEqual([]);
  },
  '相談の案が届いたら、その案を使う': async (w) => {
    const { plan } = await advised(w);
    const x = await w.tool();
    if (plan === null) throw new Error('案がありません');
    const { saved } = await x.do('setRange', { project: x.project, ...plan, sure: true });
    expect(saved).toBe(true);
  },
  '「{}」は「{}」で、「{}」は「{}」の範囲になっている': async (w, a, x, b, y) => {
    const { project } = await w.tool();
    const p = (await w.view()).projects.find((n) => n.id === project);
    expect(rangeOf(p ?? {})).toMatchObject({
      [kindNamed(a)]: effectNamed(x),
      [kindNamed(b)]: effectNamed(y),
    });
  },
  '相談の案が届いたら、続けて「{}」と話す': async (w, text) => {
    const { plan } = await advised(w);
    const x = await w.tool();
    await x.do('askAdvice', { project: x.project, text, plan });
  },
  '相談の案が届いたら、「{}」を「{}」に直し、続けて「{}」と話す': async (w, kind, to, text) => {
    const { plan } = await advised(w);
    const x = await w.tool();
    if (plan === null) throw new Error('案がありません');
    const range = { ...plan.range, [kindNamed(kind)]: effectNamed(to) };
    await x.do('askAdvice', { project: x.project, text, plan: { ...plan, range } });
  },
  '相談のツールが、{}案を返す': (w, act) => {
    const bad = BAD_ADVICE[act];
    if (bad === undefined) throw new Error(`知らない案です: ${act}`);
    w.options = { ...w.options, bad };
  },
  '相談は「{}」で終わり、使える案はない': async (w, why) => {
    const { state, plan, why: got } = await advised(w);
    expect({ state, plan }).toEqual({ state: 'failed', plan: null });
    expect(got).toContain(why);
  },
  '自動承認の相談を、返事を待たずに終えて、すぐに「{}」と相談し直す': async (w, text) => {
    const x = await w.tool();
    const closed = x.do('closeAdvice', { project: x.project });
    await x.do('askAdvice', { project: x.project, text, plan: null });
    await closed;
  },
  '相談の案が届いたら、相談を終える': async (w) => {
    await advised(w);
    const x = await w.tool();
    await x.do('closeAdvice', { project: x.project });
  },
  '相談は残っておらず、相談のツールも動いていない': async (w) => {
    const v = await w.view();
    expect(v.projects.map((p) => p.advice)).toEqual([null]);
    expect(v.running).toBe(0);
  },

  // 確認のカードからのルール
  '書き方の案は「{}」と「{}」になっている': async (w, exact, wider) => {
    expect((await w.asked()).learn).toEqual({ parts: [{ exact, wider }], whole: false, bar: '' });
  },
  '書き方を「{}」にして、{}で次から確認しないことにする': async (w, pattern, where) => {
    const { id } = await w.asked();
    const learn = { patterns: [pattern], app: where === 'アプリ全体', sure: false };
    const x = await w.tool();
    w.refused.error = await x.do('permit', { id, yes: true, learn }).then(
      ({ done, wide }) => {
        w.wide = { saved: done, wide };
        return '';
      },
      (e: unknown) => String(e),
    );
  },
  '許可は、もう表示されていない': async (w) => {
    expect((await w.view()).asks).toEqual([]);
  },
  'このプロジェクトに、ルール「{}」がある': async (w, rule) => {
    expect((await ownRules(w)).map(ruleName)).toEqual([ruleName(ruleOf(rule))]);
  },
  'アプリ全体に、ルール「{}」がある': async (w, rule) => {
    expect((await w.view()).ruleSet.rules.map(ruleName)).toEqual([ruleName(ruleOf(rule))]);
    expect(await ownRules(w)).toEqual([]);
  },
  'このプロジェクトに、許可のルールは1つもない': async (w) => {
    expect(await ownRules(w)).toEqual([]);
  },
  '理由「{}」を付けて断られる': (w, why) => {
    expect(w.refused.error).toContain(why);
  },
  '危険なコマンドの例が示され、許可はまだ待っている': async (w) => {
    expect(w.wide.saved).toBe(false);
    expect(w.wide.wide.length).toBeGreaterThan(0);
    await w.sameAsk();
  },
  '「次から確認しない」は選べず、理由に「{}」とある': async (w, why) => {
    const { learn } = await w.asked();
    expect(learn?.parts).toEqual([]);
    expect(learn?.bar).toContain(why);
  },

  // permissions.yamlの取り込み
  'Kiroの設定に、許可「{}」と拒否「{}」を書いたpermissions.yamlがある': (w, yes, no) =>
    kiroSettings(w, `rules:\n${yamlRule('allow', yes)}${yamlRule('deny', no)}`),
  'Kiroの設定に、許可「{}」だけを書いたpermissions.yamlがある': (w, yes) =>
    kiroSettings(w, `rules:\n${yamlRule('allow', yes)}`),
  'Kiroの設定に、MCPの許可と、コマンドの許可「{}」を書いたpermissions.yamlがある': (w, yes) =>
    kiroSettings(
      w,
      `rules:\n  - { capability: mcp, match: ["a/*"], effect: allow }\n${yamlRule('allow', yes)}`,
    ),
  'Kiroの設定に、読めないpermissions.yaml（{}）がある': (w, how) => {
    const text = BROKEN[how];
    if (text === undefined) throw new Error(`知らない様子です: ${how}`);
    kiroSettings(w, text);
  },
  '作業のKiroは、コマンド「{}」を実行しようとする': (w, command) => {
    w.options = { ...w.options, env: { ...w.options.env, KM_RUN: command } };
  },
  'permissions.yamlが1つ見つかり、「{}」と分かる': async (w, label) => {
    expect(FILE_LABEL[(await oneFile(w)).state]).toBe(label);
  },
  'permissions.yamlを、アプリ全体に取り込む': async (w) => {
    w.yaml = fs.readFileSync(w.kiro, 'utf8');
    const { stamp } = await preview(w);
    const args = { project: null, file: w.kiro, stamp };
    expect(await (await w.tool()).do('importRules', args)).toEqual({ changed: false });
  },
  'permissions.yamlは、元のまま': (w) => {
    expect(fs.readFileSync(w.kiro, 'utf8')).toBe(w.yaml);
  },
  '取り込む前の内容に、使えない項目として「{}」が出る': async (w, name) => {
    const { unusable, bad } = await preview(w);
    expect(bad).toBe('');
    expect(unusable.map((u) => u.text).join('\n')).toContain(name);
  },
  '取り込む前の内容は、「{}」という理由で読めない': async (w, why) => {
    const read = await preview(w);
    expect(read.bad).toContain(why);
    expect(read.rules).toEqual([]);
  },
  'permissions.yamlを取り込もうとしても断られ、ルールはまだない': async (w) => {
    const { stamp } = await preview(w);
    const args = { project: null, file: w.kiro, stamp };
    await expect((await w.tool()).do('importRules', args)).rejects.toThrow('取り込めません');
    expect((await w.view()).ruleSet.rules).toEqual([]);
  },
  'permissions.yamlを、許可「{}」だけに書き換える': (w, yes) =>
    fs.writeFileSync(w.kiro, `rules:\n${yamlRule('allow', yes)}`),
  '内容を見た後に、permissions.yamlを、許可「{}」だけに書き換えて取り込もうとする': async (
    w,
    yes,
  ) => {
    const { stamp } = await preview(w);
    fs.writeFileSync(w.kiro, `rules:\n${yamlRule('allow', yes)}`);
    const args = { project: null, file: w.kiro, stamp };
    w.changedFile = (await (await w.tool()).do('importRules', args)).changed;
  },
  '内容が変わったと伝わり、ルールはまだない': async (w) => {
    expect(w.changedFile).toBe(true);
    expect((await w.view()).ruleSet.rules).toEqual([]);
  },
  'permissions.yamlの許可で、プッシュが確認なしに動くと分かる': async (w) => {
    expect((await oneFile(w)).pushes).toBe(true);
  },
  'permissions.yamlに、拒否「{}」を足す': (w, no) =>
    fs.appendFileSync(w.kiro, yamlRule('deny', no)),
  'permissions.yamlの許可では、プッシュは動かないと分かる': async (w) => {
    expect((await oneFile(w)).pushes).toBe(false);
  },

  // フォルダとファイル
  '作業「{}」の「{}」を元に戻す': async (w, title, file) => await undo(w, title, file, false),
  '作業「{}」の「{}」を、上書きして元に戻す': async (w, title, file) =>
    await undo(w, title, file, true),
  '作業「{}」の「{}」を再適用する': async (w, title, file) => {
    const { id } = await w.task(title);
    await (await w.tool()).do('redo', { id, files: [file] });
  },
  '「{}」は、まだ元に戻っていないと分かる': (w, file) => {
    expect(w.changed).toEqual([file]);
  },
  'フォルダ「{}」に「{}」がある': async (w, name, file) => {
    expect(fs.existsSync(path.join(await w.dir(name), file))).toBe(true);
  },
  'フォルダ「{}」に「{}」はない': async (w, name, file) => {
    expect(fs.existsSync(path.join(await w.dir(name), file))).toBe(false);
  },
  'フォルダ「{}」の「{}」に、自分で「{}」と書き足す': async (w, name, file, text) => {
    const x = await w.tool();
    // 作業の準備が終わってから変える
    await x.until((v) => v.tasks.at(-1)?.state !== 'preparing', '準備の終わり');
    fs.appendFileSync(path.join(await w.dir(name), file), `${text}\n`);
  },
  'フォルダ「{}」の「{}」に「{}」とある': async (w, name, file, text) => {
    expect(fs.readFileSync(path.join(await w.dir(name), file), 'utf8')).toContain(text);
  },
  'フォルダ「{}」の「{}」は、作業の前の内容になる': async (w, name, file) => {
    const now = fs.readFileSync(path.join(await w.dir(name), file), 'utf8');
    expect(now).toContain('- ');
    expect(now).not.toContain('追記');
    expect(now).not.toContain('入れました');
  },
  '作業「{}」のデータを削除する': async (w, title) => {
    const x = await w.tool();
    const { id } = await x.area((await w.task(title)).id);
    const { preview } = await x.do('cleanup', { id, sure: false });
    expect(preview?.dirty).toEqual([]);
    await x.do('cleanup', { id, sure: true });
  },
  '作業「{}」のデータは、削除できない': async (w, title) => {
    const x = await w.tool();
    const { id } = await x.area((await w.task(title)).id);
    await expect(x.do('cleanup', { id, sure: true })).rejects.toThrow('削除できません');
  },
  '作業「{}」の作業用コピーはない': async (w, title) => {
    const area = await (await w.tool()).area((await w.task(title)).id);
    expect(fs.existsSync(area.dir)).toBe(false);
  },
  '作業「{}」のブランチは残っている': async (w, title) => {
    const { branch } = await (await w.tool()).area((await w.task(title)).id);
    expect(git(await w.dir('backend'), 'branch', '--list', branch)).toContain(branch);
  },
  '作業「{}」の作業用コピーに、自分で「{}」を置く': async (w, title, file) => {
    const area = await (await w.tool()).area((await w.task(title)).id);
    fs.writeFileSync(path.join(area.dir, file), 'x');
  },
  '作業「{}」の作業用コピーに「{}」が残っている': async (w, title, file) => {
    const area = await (await w.tool()).area((await w.task(title)).id);
    expect(fs.existsSync(path.join(area.dir, file))).toBe(true);
  },
  '作業「{}」の「{}」は、もう元に戻せない': async (w, title, file) => {
    await expect(undo(w, title, file, false)).rejects.toThrow('バックアップを削除');
  },

  // プロジェクト
  'プロジェクト「{}」がある': async (w, name) => {
    await (await w.tool()).do('newProject', { name, folder: name });
  },
  前のプロジェクトに戻る: async (w) => {
    const x = await w.tool();
    const others = (await x.view()).projects.filter((p) => p.id !== x.project);
    expect(others).toHaveLength(1);
    x.project = others[0]?.id ?? '';
  },
  'プロジェクト「{}」を開く': async (w, name) => {
    (await w.tool()).project = await projectId(w, name);
  },
  '表示名「{}」、フォルダ名「{}」でプロジェクトを作る': async (w, name, folder) => {
    const { id } = await (await w.tool()).do('newProject', { name, folder });
    w.ids.set(name, id);
  },
  '「{}」の表示名を「{}」に変える': async (w, name, next) => {
    await (await w.tool()).do('renameProject', { id: await projectId(w, name), name: next });
  },
  '「{}」のフォルダ名を「{}」に変える': async (w, name, folder) => {
    await (await w.tool()).do('moveProject', { id: await projectId(w, name), folder });
  },
  'プロジェクトの一覧は「{}」になる': async (w, names) => {
    expect((await w.view()).projects.map((p) => p.name)).toEqual(list(names));
  },
  '既定のフォルダの中は「{}」になる': async (w, names) => {
    const root = path.join((await w.tool()).data, 'projects');
    expect(fs.readdirSync(root).toSorted()).toEqual(list(names));
  },
  '表示名「{}」、フォルダ名「{}」では作れず、「{}」の誤りと分かる': async (
    w,
    name,
    folder,
    field,
  ) => {
    const x = await w.tool();
    await expect(x.do('newProject', { name, folder })).rejects.toThrow(
      field === '表示名' ? '[name]' : '[folder]',
    );
  },
  'プロジェクト「{}」のフォルダに「{}」を置く': async (w, name, file) => {
    fs.writeFileSync(path.join(await projectDir(w, name), file), 'x');
  },
  'プロジェクトを作らずに、自分のフォルダ「{}」でアプリを使っている': async (w, name) => {
    w.useOwn(name);
    w.bare = true;
    await w.tool();
  },
  プロジェクトの一覧は空になる: async (w) => {
    expect((await w.view()).projects).toEqual([]);
  },
  '既定のフォルダは、まだ作られていない': async (w) => {
    expect(fs.existsSync((await w.view()).settings.root)).toBe(false);
  },

  // プロジェクトの削除
  'マージ待ちの作業と、確認待ちのGitのない作業がある': async (w) => {
    await agreed(w);
    await w.start('注文APIに配送日を足す');
    await w.becomes('注文APIに配送日を足す', 'マージ待ち');
    await w.session({ folder: await w.folder('打ち合わせメモ') });
    await w.becomes('メモをまとめる', '結果の確認待ち');
  },
  'プロジェクト「{}」を削除する': async (w, name) => await remove(w, name),
  'プロジェクト「{}」を、フォルダも一緒に削除する': async (w, name) => await remove(w, name, true),
  'プロジェクト「{}」を削除する前に、消えるものを調べる': async (w, name) => {
    await loss(w, name);
  },
  '調べた内容のまま、削除しようとする': async (w) => {
    const { id = '', preview: { stamp = '' } = {} } = w.loss ?? {};
    const args = { id, sure: true, stamp, folder: false };
    const { preview, changed } = await (await w.tool()).do('deleteProject', args);
    expect(changed).toBe(true);
    if (preview !== null) w.loss = { id, preview };
  },
  'プッシュを止めるGitの設定は、外れていない': async (w) => {
    const x = await w.tool();
    const file = path.join(x.data, 'git-push', `${x.project}.gitconfig`);
    expect(fs.readFileSync(file, 'utf8')).toContain(STOPPED_BY);
  },
  'プロジェクト「{}」の記録は、1つも残っていない': async (w, name) => {
    expect(await recorded(w, name)).toEqual([]);
  },
  'しばらく待っても、プロジェクト「{}」の記録は、1つも残っていない': async (w, name) => {
    await w.wait();
    expect(await recorded(w, name)).toEqual([]);
  },
  '作業用コピー、バックアップ、共通仕様の写しは、1つも残っていない': async (w) => {
    const { data } = await w.tool();
    const { wtRoot } = (await w.view()).settings;
    const all = [wtRoot, path.join(data, 'keep'), path.join(data, 'agreements')];
    expect(all.flatMap(inFolder)).toEqual([]);
  },
  'フォルダ「{}」のGitに、作業用コピーの記録は残っていない': async (w, name) => {
    expect(inFolder(path.join(await w.dir(name), '.git/worktrees'))).toEqual([]);
  },
  'フォルダ「{}」に、作業のブランチが残っている': async (w, name) => {
    expect(git(await w.dir(name), 'branch', '--list', 'kiro/*')).toContain('kiro/f');
  },
  '前とは別の「{}」になり、会話もモデルの指定も空になっている': async (w, name) => {
    const v = await w.view();
    expect(v.projects.find((p) => p.name === name)?.id).not.toBe(w.loss?.id);
    expect(v.projects.find((p) => p.name === name)?.started).toBe(false);
    expect(v.projects.find((p) => p.name === name)?.pick).toBeUndefined();
    expect([v.msgs, v.tasks, v.places, v.perms]).toEqual([[], [], [], []]);
  },
  '作業用コピーの「{}」が失われると分かる': (w, file) => {
    expect(w.loss?.preview.copies.flatMap((c) => c.dirty)).toEqual([file]);
  },
  '作業「{}」のブランチは、まだマージしていないと分かる': async (w, title) => {
    const { branch } = await (await w.tool()).area((await w.task(title)).id);
    expect(w.loss?.preview.copies.find((c) => c.branch === branch)?.merged).toBe(false);
  },
  '「{}」を元に戻せなくなると分かる': (w, file) => {
    expect(w.loss?.preview.backups.flatMap((b) => b.files)).toContain(file);
  },
  'メインセッションの成果物の「{}」は、元に戻せなくなると分かる': (w, file) => {
    expect(w.loss?.preview.backups).toEqual([
      expect.objectContaining({ place: 'メインセッションの成果物', files: [file] }),
    ]);
  },
  '作業は0件で、プロジェクトのフォルダの「{}」は消えないと分かる': async (w, file) => {
    expect(w.loss?.preview).toMatchObject({ tasks: 0, copies: [] });
    w.before = await w.inProject(file);
    expect(fs.existsSync(w.before)).toBe(true);
  },
  '成果物「{}」は、プロジェクトのフォルダに残っている': (w, file) => {
    expect(fs.readFileSync(w.before, 'utf8')).toContain('まとめ');
    expect(w.before).toContain(file);
  },
  まだ何も消えていない: async (w) => {
    const v = await w.view();
    expect(v.projects).toHaveLength(1);
    expect(v.msgs.length).toBeGreaterThan(0);
    const copies = v.areas.filter((a) => a.mode === 'worktree');
    expect(copies.length).toBeGreaterThan(0);
    expect(copies.every((a) => fs.existsSync(a.dir))).toBe(true);
    expect(inFolder(path.join((await w.tool()).data, 'keep'))).not.toEqual([]);
  },
  'プロジェクト「{}」の作業は、許可を待ったまま': async (w, name) => {
    (await w.tool()).project = await projectId(w, name);
    await w.sameAsk();
    const v = await w.view();
    expect([v.tasks.length, v.places.length, v.areas.length]).toEqual([1, 1, 1]);
    expect(v.msgs.length).toBeGreaterThan(0);
  },
  '既定のフォルダの中身は「{}」になる': (w, names) => {
    expect(fs.readdirSync(w.at('projects')).toSorted()).toEqual(list(names));
  },
  'プロジェクト「{}」のフォルダに、「{}」へのリンクを置く': async (w, name, folder) => {
    fs.symlinkSync(w.at(folder), path.join(await projectDir(w, name), 'リンク'));
  },
  'プロジェクト「{}」のフォルダが、{}': async (w, name, what) => {
    const inner = path.join(await projectDir(w, name), '中');
    if (what === '利用者の作ったものである') {
      await remove(w, name);
      w.ids.delete(name);
      const { id } = await (await w.tool()).do('newProject', { name, folder: name });
      w.ids.set(name, id);
    } else if (what === '前の版で作ったものである') {
      await editProject(w, name, { made: false });
    } else if (what === '中にGitのリポジトリを持つ') repo(inner);
    else {
      fs.mkdirSync(inner);
      const x = await w.tool();
      x.project = await projectId(w, what.includes('ほか') ? 'マイプロジェクト' : name);
      await x.do('addPlace', { project: x.project, dir: inner, ...PLAIN, name: '中' });
    }
  },
  'プロジェクト「{}」のフォルダは、「{}」という理由で消せない': async (w, name, why) => {
    const { folder } = await loss(w, name);
    expect(folder?.why).toContain(why);
  },
  'フォルダも一緒に消そうとしても断られ、何も消えていない': async (w) => {
    const x = await w.tool();
    const { id = '', preview: { stamp = '', folder = null } = {} } = w.loss ?? {};
    const before = (await x.view()).projects.length;
    const tried = x.do('deleteProject', { id, sure: true, stamp, folder: true });
    await expect(tried).rejects.toThrow('フォルダは削除できません');
    expect((await x.view()).projects).toHaveLength(before);
    expect(fs.existsSync(folder?.dir ?? '')).toBe(true);
  },
  'プロジェクト「{}」に、作業用コピーとバックアップが残っている': async (w, name) => {
    const x = await w.tool();
    w.answerAll(() => true);
    repo(w.at('api'));
    x.project = await projectId(w, name);
    w.ids.set(name, x.project);
    for (const folder of ['仕事', 'api']) {
      const base = folder === 'api' ? 'main' : '';
      const at = { ...PLAIN, name: folder, base, dir: w.at(folder) };
      await w.session({ folder: at, goal: `${folder}をまとめる` });
      await w.becomes(`${folder}をまとめる`, '結果の確認待ち');
    }
  },
  'プロジェクト「{}」を削除している途中で、アプリが落ち、もう一度起動する': async (w, name) => {
    // 削除を始めたと記録した直後に落ちた時の、記録とフォルダの形
    await editProject(w, name, { hidden: true, deleting: { left: [], agreements: [] } });
  },
  '作業用コピーのファイルを、ほかのプログラムが使っている': async (w) => {
    const area = (await w.view()).areas.find((a) => a.mode === 'worktree');
    w.own = path.join(area?.dir ?? '', 'a.txt');
    w.release = await lock(w.own);
  },
  '一覧にない「{}」に、消せなかった作業用コピーと理由が出ている': async (w, name) => {
    const { left } = await shelved(w, name);
    expect(left).toEqual([
      { dir: path.dirname(w.own), why: expect.stringContaining('ほかのプログラム') },
    ]);
  },
  'ほかのプログラムを閉じて、一覧にない「{}」をもう一度削除する': async (w, name) => {
    await w.release?.();
    w.release = null;
    await remove(w, name);
  },
  '一覧にないプロジェクトは、もうない': async (w) => {
    expect((await w.view()).shelf).toEqual([]);
  },
  '一覧にないプロジェクトは「{}」になる': async (w, names) => {
    expect((await w.view()).shelf.map((p) => [p.name, p.left])).toEqual(
      list(names).map((n) => [n, null]),
    );
  },
  '一覧にない「{}」を削除する': async (w, name) => {
    await shelved(w, name);
    await remove(w, name);
  },
  '一覧にない「{}」を、一覧に戻す': async (w, name) => {
    await (await w.tool()).do('showProject', { id: (await shelved(w, name)).id });
  },
  '一覧にない「{}」は、「{}」という理由で、一覧に戻せない': async (w, name, why) => {
    const { id } = await shelved(w, name);
    await expect((await w.tool()).do('showProject', { id })).rejects.toThrow(why);
  },
  'プロジェクト「{}」は、前の版で一覧から外してある': async (w, name) => {
    await editProject(w, name, { hidden: true });
  },
  'プロジェクト「{}」を、別の画面でも開いている': async (w, name) => {
    const v = await w.view();
    expect(v.projects.find((p) => p.id === (w.ids.get(name) ?? p.id))).toBeDefined();
    w.other = {
      project: v.projects[0]?.id ?? '',
      ask: v.asks[0]?.id ?? '',
      task: v.tasks[0]?.id ?? '',
    };
  },
  '別の画面には、会話も作業も出ない': async (w) => {
    const x = await w.tool();
    x.project = w.other.project;
    const v = await x.view();
    expect([v.projects, v.msgs, v.tasks, v.asks, v.places]).toEqual([[], [], [], [], []]);
  },
  '別の画面から依頼しても、許可しても、作業を再開しても断られる': async (w) => {
    const x = await w.tool();
    const { project, ask, task } = w.other;
    await expect(x.do('say', { project, text: 'こんにちは。' })).rejects.toThrow('見つかりません');
    await expect(x.do('permit', { id: ask, yes: true })).rejects.toThrow('終わって');
    await expect(x.do('resume', { id: task })).rejects.toThrow('見つかりません');
  },

  // プロジェクトのフォルダ
  'フォルダ「{}」を指定して、プロジェクト「{}」を作る': async (w, folder, name) => {
    const { id } = await (await w.tool()).do('newProject', { name, folder: '', dir: w.at(folder) });
    w.ids.set(name, id);
  },
  'プロジェクト「{}」のフォルダは「{}」になる': async (w, name, folder) => {
    expect(await projectDir(w, name)).toBe(w.at(folder));
    expect(fs.statSync(w.at(folder)).isDirectory()).toBe(true);
  },
  'プロジェクト「{}」のフォルダは「{}」のまま': async (w, name, folder) => {
    expect(await projectDir(w, name)).toBe(w.at(folder));
  },
  '「{}」の中身は「{}」だけのまま': (w, folder, names) => {
    expect(fs.readdirSync(w.at(folder)).toSorted()).toEqual(list(names));
    expect(fs.readFileSync(w.at('仕事/a.txt'), 'utf8')).toBe(FIRST);
  },
  '「{}」の中身は「{}」になる': (w, folder, names) => {
    expect(fs.readdirSync(w.at(folder)).toSorted()).toEqual(list(names));
  },
  '既定のフォルダは「{}」だけのまま': (w, names) => {
    expect(fs.readdirSync(w.at('projects'))).toEqual(list(names));
  },
  'プロジェクト「{}」に依頼する': async (w, name) => {
    const x = await w.tool();
    x.project = await projectId(w, name);
    await x.do('say', { project: x.project, text: 'こんにちは。' });
  },
  'メインセッションが、フォルダ「{}」で返事をする': async (w, folder) => {
    const x = await w.tool();
    await x.until((v) => v.msgs.some((m) => m.who === 'main'), '返事');
    const at = running(x).filter((p) => p.cwd === w.at(folder));
    expect(at.length).toBeGreaterThan(0);
  },
  'フォルダ「{}」を確認すると、「{}」と分かる': async (w, folder, note) => {
    const { dir, notes } = await (await w.tool()).do('lookProject', { dir: w.at(folder) });
    expect(dir).toBe(w.at(folder));
    expect(notes.join('\n')).toContain(note);
  },
  'フォルダ「{}」は、まだない': (w, folder) => {
    expect(fs.existsSync(w.at(folder))).toBe(false);
  },
  'フォルダ「{}」は、「{}」という理由でプロジェクトにできない': async (w, folder, why) => {
    const x = await w.tool();
    const dir = w.at(folder);
    const before = (await x.view()).projects.length;
    for (const run of [
      async () => await x.do('lookProject', { dir }),
      async () => await x.do('newProject', { name: '別', folder: '', dir }),
    ]) {
      const error = await run().then(
        () => '',
        (e: unknown) => String(e),
      );
      expect(error).toContain(why);
      expect(error).toContain('[dir]');
    }
    expect((await x.view()).projects).toHaveLength(before);
  },
  'フォルダ「{}」はGitのリポジトリで、.kiroにhooksがある': (w, folder) => {
    fs.mkdirSync(path.join(w.at(folder), '.kiro/hooks'), { recursive: true });
    git(w.at(folder), 'init', '-q', '-b', 'main');
    git(w.at(folder), 'add', '-A');
    const who = ['-c', 'user.name=a', '-c', 'user.email=a@example.invalid'];
    git(w.at(folder), ...who, 'commit', '-qm', '初め');
  },
  '既定のフォルダを「{}」に変える': async (w, folder) => {
    const x = await w.tool();
    const { settings } = await x.view();
    await x.do('setSettings', { ...settings, root: w.at(folder) });
  },
  '作業用コピーの保存先を「{}」に変える': async (w, folder) => {
    const x = await w.tool();
    const { settings } = await x.view();
    await x.do('setSettings', { ...settings, wtRoot: w.at(folder) });
  },
  '既定のフォルダは「{}」のまま': async (w, folder) => {
    expect((await w.view()).settings.root).toBe(w.at(folder));
  },
  '既定のフォルダは「{}」に変えられず、「{}」と分かる': async (w, folder, why) => {
    const x = await w.tool();
    const { settings } = await x.view();
    const tried = x.do('setSettings', { ...settings, root: w.at(folder) });
    await expect(tried).rejects.toThrow(why);
    expect((await x.view()).settings.root).toBe(settings.root);
  },
  '作業用コピーの保存先は「{}」に変えられず、「{}」と分かる': async (w, folder, why) => {
    const x = await w.tool();
    const { settings } = await x.view();
    const tried = x.do('setSettings', { ...settings, wtRoot: w.at(folder) });
    await expect(tried).rejects.toThrow(why);
    expect((await x.view()).settings.wtRoot).toBe(settings.wtRoot);
  },
  '作業用コピーの保存先は、「//」に続けて「{}」を書いたパスに変えられず、「{}」と分かる': async (
    w,
    folder,
    why,
  ) => {
    const x = await w.tool();
    const { settings } = await x.view();
    const tried = x.do('setSettings', { ...settings, wtRoot: `//${w.at(folder)}` });
    await expect(tried).rejects.toThrow(why);
    expect((await x.view()).settings.wtRoot).toBe(settings.wtRoot);
  },
  'アプリを終了して、既定のフォルダに「{}」を指定して起動する': async (w, folder) => {
    const { home } = await w.tool();
    await w.restart({ args: ['--kiro', fakeKiro(home), '--root', w.at(folder)] });
  },
  '既定のフォルダの中の「{}」は、「{}」という理由でプロジェクトにできない': async (
    w,
    folder,
    why,
  ) => {
    const x = await w.tool();
    const { settings, projects } = await x.view();
    await expect(x.do('newProject', { name: folder, folder })).rejects.toThrow(why);
    expect((await x.view()).projects).toHaveLength(projects.length);
    expect(fs.existsSync(path.join(settings.root, folder))).toBe(false);
  },
  '既定のフォルダが「{}」だった前の版の記録にして、同じフォルダを指定して起動する': async (
    w,
    folder,
  ) => {
    const { home } = await w.tool();
    await ledger(w, (db) => {
      db.prepare(
        "UPDATE doc SET json=json_set(json,'$.root',?) WHERE kind='kv' AND id='settings'",
      ).run(w.at(folder));
    });
    await w.restart({ args: ['--kiro', fakeKiro(home), '--root', w.at(folder)] });
  },
  '既定のフォルダを指定せずに、自分のフォルダ「{}」でアプリを使っている': async (w, name) => {
    w.useOwn(name);
    w.options = { ...w.options, args: ['--kiro', fakeKiro(w.options.home ?? '')] };
    await w.tool();
    // 起動した場所の「projects」が、初めの値
    expect((await w.view()).settings.root).toBe(w.at('projects'));
  },
  '画面に、「{}」を既定のフォルダにしなかった理由が、「{}」と出る': async (w, folder, why) => {
    const { rootKept } = await w.view();
    expect(rootKept?.asked).toBe(w.at(folder));
    expect(rootKept?.why).toContain(why);
  },
  '画面に、既定のフォルダにしなかった知らせは出ない': async (w) => {
    expect((await w.view()).rootKept).toBeNull();
  },
  'アプリを終了して、既定のフォルダを指定せずに起動する': async (w) => {
    const { home } = await w.tool();
    await w.restart({ args: ['--kiro', fakeKiro(home)] });
  },
  'アプリを終了し、「{}」を消して、「{}」に別のフォルダを置いて起動する': async (
    w,
    gone,
    other,
  ) => {
    const { home } = await w.tool();
    await w.close();
    fs.rmSync(w.at(gone), { recursive: true });
    fs.mkdirSync(w.at(other), { recursive: true });
    await w.restart({ args: ['--kiro', fakeKiro(home)] });
  },
  '「{}」の中に、フォルダ「{}」がある': (w, folder, name) => {
    fs.mkdirSync(path.join(w.at(folder), name));
  },
  '「{}」は、ワークスペースにできる': async (w, folder) => {
    const x = await w.tool();
    const { dir } = await x.do('look', { project: x.project, dir: w.at(folder) });
    expect(dir).toBe(w.at(folder));
  },
  '「{}」は、「{}」という理由でワークスペースにできない': async (w, folder, why) => {
    const x = await w.tool();
    const tried = x.do('look', { project: x.project, dir: w.at(folder) });
    await expect(tried).rejects.toThrow(why);
  },
  '「{}」をワークスペースにする前に、「{}」と分かる': async (w, folder, note) => {
    const x = await w.tool();
    const { notes } = await x.do('look', { project: x.project, dir: w.at(folder) });
    expect(notes.join('\n')).toContain(note);
  },
  '「{}」をワークスペースにする前に、「{}」という注意は出ない': async (w, folder, note) => {
    const x = await w.tool();
    const { notes } = await x.do('look', { project: x.project, dir: w.at(folder) });
    expect(notes.join('\n')).not.toContain(note);
  },
  '「{}」の一覧には、フォルダ「{}」だけが並ぶ': async (w, folder, names) => {
    const { items, more } = await (await w.tool()).do('browse', { dir: w.at(folder) });
    expect(items.map((i) => i.name)).toEqual(list(names));
    expect(items.map((i) => i.dir)).toEqual(list(names).map((n) => path.join(w.at(folder), n)));
    expect(more).toBe(0);
  },
  '「{}」の1つ上へ戻れる': async (w, folder) => {
    const x = await w.tool();
    expect((await x.do('browse', { dir: w.at(folder) })).up).toBe(x.home);
    expect((await x.do('browse', { dir: '/' })).up).toBe('');
  },
  '初めの一覧には、ユーザーフォルダとドライブが並ぶ': async (w) => {
    const x = await w.tool();
    const { up, items } = await x.do('browse', { dir: '' });
    expect(up).toBeNull();
    expect(items.map((i) => i.dir)).toEqual([x.home, ...drives()]);
  },
  'ネットワークの先のフォルダと、ないフォルダの一覧は出せない': async (w) => {
    const x = await w.tool();
    for (const dir of ['//server/x', String.raw`\\server\x`, w.at('ない'), w.at('仕事/a.txt'), 'a'])
      await expect(x.do('browse', { dir }), dir).rejects.toThrow('[dir]');
  },
  'コマンドの許可を待っている作業が、プロジェクト「{}」から「{}」で動いている': async (
    w,
    name,
    folder,
  ) => {
    const x = await w.restart({ env: { KM_RUN: 'rm x' } });
    x.project = await projectId(w, name);
    await w.session({ folder: { ...PLAIN, name: folder, dir: w.at(folder) } });
    await w.asked();
  },
  '「{}」のフォルダ名は、「{}」という理由で変えられない': async (w, name, why) => {
    const id = await projectId(w, name);
    const tried = (await w.tool()).do('moveProject', { id, folder: '別の名前' });
    await expect(tried).rejects.toThrow(why);
  },

  // 複数のフォルダ
  '「{}」の中に、.kiroのあるリポジトリ「frontend」と「backend」がある': (w, folder) => {
    makeSamples(w.at(folder));
    fs.rmSync(path.join(w.at(folder), '打ち合わせメモ'), { recursive: true });
  },
  '「{}」を、プロジェクト「{}」のワークスペースに追加する': async (w, folder, name) => {
    const x = await w.tool();
    x.project = await projectId(w, name);
    const seen = await x.do('look', { project: x.project, dir: w.at(folder) });
    const input = { name: seen.name, base: seen.git?.base ?? '', test: seen.test };
    await x.do('addPlace', { project: x.project, dir: seen.dir, ...PLAIN, ...input });
  },
  'フロントとバックに配送日を足すよう、名前だけで依頼する': async (w) => {
    const x = await w.tool();
    const text = '注文に配送日を足して。APIは「backend」、画面は「frontend」です。';
    await x.do('say', { project: x.project, text });
  },
  '作業「{}」は、フォルダの確認なしで開始できる': async (w, title) => {
    expect((await w.becomes(title, '開始の許可待ち')).look).toBeNull();
    await w.start(title);
  },
  '作業「{}」は、「{}」の作業用コピーで、「{}」を読める': async (w, title, name, file) => {
    const x = await w.tool();
    const { id } = await w.task(title);
    await x.until((v) => v.tasks.find((t) => t.id === id && t.area !== null), '作業用コピー');
    const area = await x.area(id);
    expect(area).toMatchObject({ mode: 'worktree', place: await placeId(w, name) });
    await x.until(() => fs.existsSync(path.join(area.cwd, file)), file);
  },
  '「{}」と「{}」は、まだ変わっていない': (w, one, two) => {
    for (const dir of [w.at(one), w.at(two)]) {
      expect(git(dir, 'status', '--porcelain')).toBe('');
      expect(git(dir, 'log', '--format=%s').trim()).toBe('サンプル');
    }
  },
  '左のツリーに、「{}」の「{}」と、「{}」の「{}」が並ぶ': async (w, ...names) => {
    const { tree, projects } = await w.view();
    const { id } = projects.find((p) => p.name === '店') ?? {};
    const [a, first, b, second] = names;
    expect(tree.map((t) => [t.project, t.place, t.title])).toEqual([
      [id, a, first],
      [id, b, second],
    ]);
  },
  'プロジェクト「{}」の候補は「{}」になる': async (w, name, names) => {
    const x = await w.tool();
    const { items } = await x.do('nearby', { project: await projectId(w, name) });
    expect(items.map((i) => i.name).toSorted()).toEqual(list(names));
  },
  'プロジェクト「{}」に依頼し、返事を受け取る': async (w, name) => {
    const x = await w.tool();
    x.project = await projectId(w, name);
    await x.do('say', { project: x.project, text: 'こんにちは。' });
    await x.until(
      (v) =>
        v.projects.find(
          (p) => p.id === x.project && p.main === 'idle' && v.msgs.some((m) => m.who === 'main'),
        ),
      '返事',
    );
  },
  '会話に「{}」と残る': async (w, text) => {
    expect((await w.view()).msgs.at(-1)?.text).toContain(text);
  },
  'メインセッションには、次の依頼と一緒に「{}」のパスが渡る': async (w, name) => {
    const x = await w.tool();
    const waiting = (v: View): number => v.projects.find((p) => p.id === x.project)?.waiting ?? 0;
    expect(waiting(await x.view())).toBe(1);
    await x.do('say', { project: x.project, text: `「${name}」のメモをまとめて。` });
    const t = await x.until((v) => v.tasks.find((n) => n.project === x.project), '提案');
    expect(t.place).toBe(await placeId(w, name));
    await x.until((v) => waiting(v) === 0, '受け取り');
  },
  '「{}」の.kiroに、Gitの対象外にしたファイル「{}」がある': (w, folder, file) => {
    fs.appendFileSync(path.join(w.at(folder), '.git/info/exclude'), `${file}\n`);
    fs.writeFileSync(path.join(w.at(folder), '.kiro/steering', file), '# 新しい決まり\n');
  },
  '「{}」の「{}」を、コミットせずに書き換える': (w, folder, file) => {
    fs.appendFileSync(path.join(w.at(folder), file), '- 足した決まり\n');
  },

  // ワークスペース
  'プロジェクト「{}」のフォルダを、ワークスペースに追加する': async (w, name) => {
    const x = await w.tool();
    x.project = await projectId(w, name);
    const dir = await projectDir(w, name);
    await x.do('addPlace', { project: x.project, dir, ...PLAIN, name });
  },
  'ワークスペースは、変えた後のフォルダを指す': async (w) => {
    const x = await w.tool();
    const v = await x.view();
    const dir = v.projects.find((p) => p.id === x.project)?.dir ?? '';
    expect(path.basename(dir)).toBe('shop');
    expect(v.places.map((p) => p.dir)).toEqual([dir]);
  },
  'フォルダ「{}」を、ワークスペース「{}」として追加する': async (w, folder, name) => {
    const x = await w.tool();
    const dir = await w.dir(folder);
    const seen = await x.do('look', { project: x.project, dir });
    expect(seen).toMatchObject({ name: folder, git: { sub: '', base: 'main' }, test: 'npm test' });
    await x.do('addPlace', { project: x.project, dir, ...PLAIN, name, base: 'main' });
  },
  '同じフォルダ「{}」は、もう一度追加できない': async (w, folder) => {
    const x = await w.tool();
    const args = { project: x.project, dir: await w.dir(folder), ...PLAIN };
    await expect(x.do('addPlace', { ...args, name: '別', base: 'main' })).rejects.toThrow('[dir]');
  },
  'ワークスペース「{}」の説明を「{}」に直す': async (w, name, about) => {
    const input = { ...PLAIN, name, base: 'main', about };
    await (await w.tool()).do('savePlace', { id: await placeId(w, name), ...input });
  },
  'ワークスペース「{}」の説明は「{}」になる': async (w, name, about) => {
    expect((await w.view()).places).toEqual([expect.objectContaining({ name, about })]);
  },
  'ワークスペース「{}」を外す': async (w, name) => {
    await (await w.tool()).do('removePlace', { id: await placeId(w, name) });
  },
  'ワークスペースの一覧は「{}」になる': async (w, names) => {
    expect((await w.view()).places.map((p) => p.name)).toEqual(list(names));
  },
  ワークスペースの一覧は空になる: async (w) => {
    expect((await w.view()).places).toEqual([]);
  },
  'フォルダ「{}」は残っている': async (w, name) => {
    expect(fs.existsSync(await w.dir(name))).toBe(true);
  },
  'いちばん上のフォルダ、システムのフォルダ、ホームのフォルダは、ワークスペースにできない': async (
    w,
  ) => {
    const x = await w.tool();
    for (const dir of [systemPath('/'), systemPath('/etc'), x.home, path.join(x.data, 'keep')])
      await cannotLook(x, dir);
  },
  '存在しないフォルダと、ネットワークの先のフォルダも、ワークスペースにできない': async (w) => {
    const x = await w.tool();
    for (const dir of ['/ない', 'a/b', '//server/x']) await cannotLook(x, dir);
  },
  'リポジトリの中のフォルダは、Gitのあるフォルダとして扱う': async (w) => {
    const x = await w.tool();
    const dir = path.join(await w.dir('backend'), 'src');
    expect((await x.do('look', { project: x.project, dir })).git).toMatchObject({ sub: 'src' });
  },
  'Gitで管理していないフォルダと、コミットのないリポジトリは、理由を付けてGitのないフォルダとして扱う':
    async (w) => {
      const x = await w.tool();
      const draft = path.join(await w.dir('backend'), '下書き');
      const none = path.join(x.home, '空のリポジトリ');
      for (const dir of [draft, none]) fs.mkdirSync(dir);
      git(none, 'init', '-q');
      for (const [dir, why] of [
        [draft, 'Gitで管理していない'],
        [none, 'コミットが1つもない'],
      ] as const) {
        const look = await x.do('look', { project: x.project, dir });
        expect(look.git).toBeNull();
        expect(look.notes[0]).toContain(why);
      }
    },
  'Gitが読めないリポジトリは、理由を付けて断り、ワークスペースにしない': async (w) => {
    const x = await w.tool();
    const dir = path.join(x.home, '読めないリポジトリ');
    fs.mkdirSync(dir);
    git(dir, 'init', '-q');
    fs.writeFileSync(path.join(dir, '.git', 'config'), '[壊れた設定\n');
    const why = 'Gitがこのフォルダのリポジトリを読めません';
    await expect(x.do('look', { project: x.project, dir })).rejects.toThrow(why);
    const added = x.do('addPlace', { project: x.project, dir, ...PLAIN, name: '読めない' });
    await expect(added).rejects.toThrow(why);
    expect((await x.view()).places).toEqual([]);
  },

  // セッションへの指示
  '作業のセッションの基本の指示を「{}」に変える': async (w, base) =>
    await guide(w, 'task', { base }),
  '作業のセッションの追加の指示を「{}」に変える': async (w, extra) =>
    await guide(w, 'task', { extra }),
  'メインセッションの基本の指示を「{}」に変える': async (w, base) =>
    await guide(w, 'main', { base }),
  'メインセッションの追加の指示を「{}」に変える': async (w, extra) =>
    await guide(w, 'main', { extra }),
  メインセッションの基本の指示を空にする: async (w) => await guide(w, 'main', { base: ' \n' }),
  作業のセッションの基本の指示を空にする: async (w) => await guide(w, 'task', { base: ' \n' }),
  '作業のセッションの基本の指示を、初めの内容に戻す': async (w) =>
    await guide(w, 'task', { base: (await guideOf(w, 'task')).first }),
  '作業のセッションの基本の指示は「{}」になっている': async (w, base) =>
    expect(await guideOf(w, 'task')).toMatchObject({ base, own: true }),
  '作業のセッションの基本の指示は、アプリの初めの内容に従う': async (w) => {
    const g = await guideOf(w, 'task');
    expect(g).toMatchObject({ base: g.first, own: false, before: null });
    expect(g.first).not.toBe('');
  },
  '作業「{}」に渡した文に「{}」とある': async (w, title, text) => {
    const { id } = await w.task(title);
    const x = await w.tool();
    // 再開した作業には、Kiroの準備ができてから渡る
    await x.until((v) => v.msgs.findLast((n) => n.to === id)?.text.includes(text), text);
  },
  '作業「{}」に渡した文に「{}」とはない': async (w, title, text) =>
    expect(await given(w, title)).not.toContain(text),
  '新しい返事は{}件': async (w, n) => {
    const x = await w.tool();
    await x.until((v) => v.projects[0]?.fresh === Number(n), `${n}件の新しい返事`);
  },
  会話をいちばん下まで見る: async (w) => {
    const x = await w.tool();
    const id = (await x.view()).msgs.at(-1)?.id ?? '';
    await x.do('setSeen', { project: x.project, id });
  },
  '遅れて、会話の初めだけを見たことが届く': async (w) => {
    const x = await w.tool();
    const id = (await x.view()).msgs[0]?.id ?? '';
    await x.do('setSeen', { project: x.project, id });
  },
  '見た所の記録がない前の版の記録にして、起動し直す': async (w) => {
    await ledger(w, (db) => {
      db.exec("UPDATE doc SET json=json_remove(json,'$.seen') WHERE kind='project'");
    });
    await w.restart();
  },
  'メインセッションに「{}」と送り、返事を待つ': async (w, text) => {
    const x = await w.tool();
    const before = replies(await x.view());
    await x.do('say', { project: x.project, text });
    await x.until((v) => replies(v) > before && v.projects[0]?.main === 'idle', '返事');
  },
  'メインセッションが受け取った文のうち、「{}」があるのは{}つ目だけ': async (w, text, n) => {
    const hits = (await received(w)).flatMap((q, i) => (q.includes(text) ? [i + 1] : []));
    expect(hits).toEqual([Number(n)]);
  },
  'メインセッションが受け取った文のうち、「{}」があるのは{}つ目と{}つ目': async (
    w,
    text,
    one,
    two,
  ) => {
    const hits = (await received(w)).flatMap((q, i) => (q.includes(text) ? [i + 1] : []));
    expect(hits).toEqual([Number(one), Number(two)]);
  },
  'メインセッションが{}つ目に受け取った文は、{}文字より短い': async (w, n, size) => {
    const said = (await received(w))[Number(n) - 1] ?? '';
    expect(said).toContain('```manager');
    expect(said.length).toBeLessThan(Number(size));
  },
  '会話に「{}」という文はない': async (w, text) =>
    expect((await w.view()).msgs.filter((m) => m.text.includes(text))).toEqual([]),
  '会話に「{}」と残っている': async (w, text) =>
    expect((await w.view()).msgs.filter((m) => m.text.includes(text))).toHaveLength(1),
  'メインセッションの会話は、設定で見える全文で始まっている': async (w) => {
    const g = await guideOf(w, 'main');
    const [first = ''] = await received(w);
    const [seen = ''] = compose(g.samples[0]?.parts ?? [], g).split('（ここに');
    expect(seen).toContain('短く答える。');
    expect(first.startsWith(seen)).toBe(true);
  },
  '初めの内容が違う前の版で書き換えたことにして、起動し直す': async (w) => {
    const { data } = await w.tool();
    await w.close();
    const [file = ''] = fs.readdirSync(data).filter((f) => /\.(?:db|sqlite)$/.test(f));
    const db = new DatabaseSync(path.join(data, file));
    db.exec("UPDATE doc SET json=json_set(json,'$.from','前の版の指示。') WHERE kind='guide'");
    db.close();
    await w.restart();
  },
  '作業のセッションの初めの内容が、書き換えた後に変わったと分かる': async (w) =>
    expect((await guideOf(w, 'task')).before).toBe('前の版の指示。'),
  作業のセッションの初めの内容が変わったという知らせはない: async (w) =>
    expect((await guideOf(w, 'task')).before).toBeNull(),
  // アプリが入れる部分
  ...fixedSteps('作業のセッション'),
  'メインセッションの「{}」を「{}」に書き換える': async (w, name, text) =>
    await setFixed(w, fixedNamed('メインセッション', name), text),
  'メインセッションの、計画で進める時のアプリの決まりを「{}」に書き換える': async (w, text) =>
    await setFixed(w, 'main-rules-lead', text),
  'メインセッションの返答の書き方の終わりに「{}」と足す': async (w, more) => {
    for (const id of ['main-reply-lead', 'main-reply-each'] as const)
      await setFixed(w, id, `${(await fixedOf(w, id)).text}\n${more}`);
  },

  // 指示の書き換えの相談
  '書き換えの案が届き、案に「{}」とある': async (w, text) => {
    const t = await talked(w);
    expect(t.state).toBe('ready');
    expect(t.plan).toContain(text);
  },
  '書き換えの案に「{}」とある': async (w, text) => expect((await talked(w)).plan).toContain(text),
  '相談の返事が届き、書き換えの案はない': async (w) => {
    const t = await talked(w);
    expect({ state: t.state, plan: t.plan }).toEqual({ state: 'ready', plan: null });
    expect(t.talk.at(-1)).toMatchObject({ who: 'kiro' });
    expect(t.talk.at(-1)?.text).not.toContain('案なし');
  },
  '書き換えの案が届いたら、続けて「{}」と話す': async (w, text) => {
    const t = await talked(w);
    await askFixed(w, t.item, (await fixedOf(w, t.item)).text, text);
  },
  '書き換えの相談は「{}」で終わり、使える案はない': async (w, why) => {
    const { state, plan, why: got } = await talked(w);
    expect({ state, plan }).toEqual({ state: 'failed', plan: null });
    expect(got).toContain(why);
  },
  '返事を待たずに相談を終えて、すぐに「{}」と相談し直す': async (w, text) => {
    const x = await w.tool();
    const closed = x.do('closeFixed', { project: x.project });
    await askFixed(w, 'task-role', (await fixedOf(w, 'task-role')).text, text);
    await closed;
  },
  '書き換えの相談は1つだけ残り、相談のツールは動いていない': async (w) => {
    const x = await w.tool();
    // 案を見せた後に、相談のツールを止め終わる
    await x.until((v) => v.running === 0, '相談のツールの停止');
    expect((await x.view()).projects.map((p) => p.fixedTalk?.state)).toEqual(['ready']);
  },
  '書き換えの案が届いたら、相談を終える': async (w) => {
    await talked(w);
    const x = await w.tool();
    await x.do('closeFixed', { project: x.project });
  },
  '書き換えの相談は残っておらず、相談のツールも動いていない': async (w) => {
    const x = await w.tool();
    const v = await x.until((n) => (n.running === 0 ? n : null), '相談のツールの終わり');
    expect(v.projects.map((p) => p.fixedTalk)).toEqual([undefined]);
  },
  '相談のツールが受け取った文に「{}」とある': async (w, text) => {
    await talked(w);
    const { data, home } = await w.tool();
    const kept = path.join(data, 'practice-record');
    const file = fs.existsSync(kept) ? kept : path.join(home, 'p-record');
    const all = fs.readFileSync(file, 'utf8').trim().split('\n');
    const asked = all.map((l) => JSON.parse(l) as string).filter((q) => q.includes('<<<案 '));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(text);
  },

  '作業のセッションの基本の指示と追加の指示は、{}文字まで保存できる': async (w, max) => {
    const most = '長'.repeat(Number(max));
    for (const field of ['base', 'extra'] as const) {
      await guide(w, 'task', { [field]: most });
      await expect(guide(w, 'task', { [field]: `${most}い` })).rejects.toThrow(`[${field}]`);
      expect((await guideOf(w, 'task'))[field]).toBe(most);
    }
  },

  // 起動とインストール
  アプリを終了する: async (w) => await w.close(),
  'アプリを終了し、そのアドレスをほかのプログラムが使い始める': async (w) => {
    await w.close();
    await w.squat();
  },
  ほかのプログラムを止める: async (w) => await w.leave(),
  アプリを起動する: async (w) => {
    await w.restart();
  },
  '画面のアドレスは、前と同じ': async (w) => expect((await w.tool()).url).toBe(w.first?.url),
  '画面のアドレスは、前と違う': async (w) => {
    const { url } = await w.tool();
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(url).not.toBe(w.first?.url);
  },
  '前の鍵では、何もできない': async (w) => {
    const x = await w.tool();
    expect(x.key).not.toBe(w.first?.key);
    const headers = { 'x-key': w.first?.key ?? '' };
    expect((await x.fetch('/api/state', { headers })).status).toBe(401);
    expect((await x.fetch('/api/hello', { headers })).status).toBe(401);
  },
  'コンソールウィンドウに「{}」とある': async (w, text) => {
    const x = await w.tool();
    // 知らせは、URLのすぐ後に届く
    for (let i = 0; i < 40 && !x.output().includes(text); i++) await sleep(50);
    expect(x.output()).toContain(text);
  },
  'この画面は、インストール{}': async (w, can) => {
    const x = await w.tool();
    const ok = can === 'できる';
    for (const at of ['/manifest.webmanifest', '/sw.js', '/offline.html'])
      expect((await fetch(x.url + at)).ok, at).toBe(ok);
    expect((await x.view()).temporary).toBe(!ok);
  },
  'インストールする時の名前は「{}」になる': async (w, name) => {
    const r = await fetch(`${(await w.tool()).url}/manifest.webmanifest`);
    expect(r.headers.get('content-type')).toContain('application/manifest+json');
    expect(await r.json()).toMatchObject({ name, start_url: '/', display: 'standalone' });
  },
  '前の版の画面から、自動承認をオンにしようとする': async (w) => {
    const x = await w.tool();
    const r = await x.fetch('/api/do', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-app': '2.3.0' },
      body: JSON.stringify({ op: 'setAuto', project: x.project, on: true }),
    });
    w.refused = { status: r.status, error: ((await r.json()) as { error: string }).error };
  },
  '「{}」するように断られる': (w, what) => {
    expect(w.refused.status).toBe(426);
    expect(w.refused.error).toContain(what);
  },
  自動承認はオフのまま: async (w) => {
    expect((await w.view()).projects.map((p) => p.auto)).toEqual([false]);
  },
  その画面をブラウザーで開いたことがある: async (w) => await w.visitor.first((await w.tool()).url),
  'ブラウザーで開くと、「{}」で起動する案内が出る': async (w, how) => {
    const page = await w.visitor.open();
    expect(page).toContain('アプリが起動していません');
    expect(page).toContain(how);
  },
  'ブラウザーで開くと、いつもの画面が出る': async (w) =>
    expect(await w.visitor.open()).toBe('index.html'),

  // ファイルの一覧と、後でやること
  '成果物「{}」の中身は、自分で書き換えた内容になっている': async (w, file) => {
    const x = await w.tool();
    const { dir = '' } = (await x.view()).projects[0] ?? {};
    const { text } = (await contentOf(w, file)) as { text?: string };
    expect(text).toBe(fs.readFileSync(path.join(dir, file), 'utf8'));
  },
  '成果物として「{}」の中身を読もうとしても、断られる': async (w, file) =>
    expect(await contentOf(w, file)).toEqual({
      error: 'この作業が作成か変更したファイルではありません。',
    }),
  '後でやることに「{}」を書き留める': async (w, text) => {
    const x = await w.tool();
    await x.do('addLater', { project: x.project, text });
  },
  '後でやること「{}」を始める': async (w, text) => {
    const x = await w.tool();
    const all = (await x.view()).projects[0]?.later ?? [];
    await x.do('startLater', {
      project: x.project,
      id: all.find((l) => l.text === text)?.id ?? '',
    });
  },
  'アプリに残っている後でやることは「{}」になる': async (w, text) =>
    expect((await w.view()).projects[0]?.later?.map((l) => l.text)).toEqual([text]),
  'アプリに残っている後でやることは、1つもない': async (w) =>
    expect((await w.view()).projects[0]?.later).toEqual([]),
  '会話には、まだ何もない': async (w) => expect((await w.view()).msgs).toEqual([]),
  'メインセッションに「{}」と送信されている': async (w, text) =>
    expect((await w.view()).msgs.filter((m) => m.who === 'user').map((m) => m.text)).toEqual([
      text,
    ]),

  // 検索
  '「{}」を検索すると、記憶「{}」と、会話「{}」が見つかる': async (w, query, note, talk) => {
    const hits = await search(w, query);
    expect(hits).toContain(`記憶: ${note}`);
    expect(hits).toContain(`会話: ${talk}`);
  },
  '「{}」を検索すると、「{}」の「{}」が見つかる': async (w, query, kind, text) =>
    expect(await search(w, query)).toEqual([`${kind}: ${text}`]),
  '「{}」を検索すると、何も見つからない': async (w, query) =>
    expect(await search(w, query)).toEqual([]),

  // 渡したファイル
  'ファイル「{}」を付けて、「{}」と送信する': sendWith,
  '画像「{}」を付けて、「{}」と送信する': sendWith,
  '計画が出ている会話で、ファイル「{}」を付けて「{}」と返事をする': async (w, name, text) => {
    await sendWith(w, name, text, w.seenPlan);
    const x = await w.tool();
    await x.until((v) => v.projects[0]?.main === 'idle', '応答');
  },
  'メインセッションが受け取った文に、「{}」の場所があり、そこにコピーがある': async (w, name) => {
    const file = await toldPath(w, name);
    expect(path.basename(file)).toBe(name);
    expect(fs.existsSync(file)).toBe(true);
  },
  'メインセッションは、そのコピーを確認なしに読める': async (w) => {
    const x = await w.tool();
    const [file = ''] = copies(x.data);
    const own = x.data;
    const scope = {
      root: path.join(x.home, 'x'),
      own,
      reads: [path.join(own, 'attached', x.project)],
    };
    const tool = { kind: 'read', title: 'read', locations: [{ path: file }] };
    expect(judge(tool, scope)).toMatchObject({ auto: 'allow' });
  },
  'メインセッションは、画像を{}枚受け取っている': async (w, n) => {
    expect(await pictures(w)).toBe(Number(n));
  },
  'メインセッションは、画像を1枚も受け取っていない': async (w) => {
    expect(await pictures(w)).toBe(0);
  },
  '10MBを超えるファイルを渡すと、「{}」と断られる': async (w, why) => {
    const x = await w.tool();
    await expect(x.attach('動画.mp4', Buffer.alloc(10 * 1024 * 1024 + 1))).rejects.toThrow(why);
  },
  'ファイルを{}件付けて送信すると、「{}」と断られる': async (w, n, why) => {
    const x = await w.tool();
    const files: string[] = [];
    for (let i = 0; i < Number(n); i++) files.push(await x.attach(`${i}.txt`, Buffer.from('a')));
    await expect(x.do('say', { project: x.project, text: '見て', files })).rejects.toThrow(why);
  },
  'ファイル「{}」を選んだまま、送信しない': async (w, name) => {
    await (await w.tool()).attach(name, Buffer.from('a'));
  },
  '渡したファイルのコピーは「{}」だけになっている': async (w, name) =>
    expect(copies((await w.tool()).data).map((f) => path.basename(f))).toEqual([name]),
  '渡したファイルのコピーは、1つも残っていない': async (w) =>
    expect(copies((await w.tool()).data)).toEqual([]),

  // 画面への知らせ
  '画面と同じ受け取り方で、今の状態を受け取る': async (w) => await w.receive(),
  '届いた部分に、「{}」がある': (w, name) => {
    expect(Object.keys(w.wire.parts)).toContain(PART[name]);
  },
  '届いた部分に、{}はない': (w, names) => {
    const got = Object.keys(w.wire.parts);
    for (const [, name = ''] of names.matchAll(/「(.+?)」/g)) {
      expect(PART[name], name).toBeDefined();
      expect(got, name).not.toContain(PART[name]);
    }
  },
  '届いた部分は、1つもない': async (w) => {
    // 返事の後に遅れて届く知らせで、変わることがある。落ち着いた後は、何も届かない
    for (let i = 0; i < 40 && Object.keys(w.wire.parts).length > 0; i++) {
      await sleep(50);
      await w.receive();
    }
    expect(Object.keys(w.wire.parts)).toEqual([]);
  },
  '届いたものは、全部を受け取った時と同じ内容になる': async (w) => {
    const x = await w.tool();
    let whole = await x.view();
    // 2つの受け取りの間に進んだ時は、受け取り直して比べる
    for (let i = 0; i < 40 && !isDeepStrictEqual(w.taken, whole); i++) {
      await sleep(50);
      await w.receive();
      whole = await x.view();
    }
    expect(w.taken).toEqual(whole);
  },
  '画面が持っていない部分を、持っていることにして、今の状態を受け取る': async (w) => {
    const x = await w.tool();
    // 2つの受け取りの間に、返事の後の知らせで変わった時は、受け取り直す
    for (let i = 0; i < 40 && (i === 0 || Object.keys(w.wire.parts).length > 0); i++) {
      const r = await x.fetch(`/api/state?project=${x.project}`, { headers: { 'x-have': '-' } });
      const now = (await r.json()) as Wire;
      await w.receive(haveText(now.sums));
    }
  },
  '届いた分は、持っている分と合わせられない': (w) => {
    expect(w.wire.parts).toEqual({});
    expect(w.taken).toBeNull();
  },
  '何も持っていないことにして、今の状態を受け取る': async (w) => await w.receive(''),

  // 起動し直す時
  'アプリを終了して、もう一度起動する': async (w) => {
    await w.restart();
  },
  'アプリが急に落ち、もう一度起動する': async (w) => await w.crash(),
  '前に動いていたツールは、1つも残っていない': async (w) => {
    const x = await w.tool();
    const left = (): number[] => running(x).map((p) => p.pid);
    for (let i = 0; i < 50 && left().length > 1; i++) await sleep(100);
    expect(await stillOurs(x, left())).toEqual([x.process.pid]);
  },
  'プロジェクト「メモ」と「店」に、確認待ちの作業がある': async (w) => {
    const home = fs.mkdtempSync(path.join(TMP, 'move-'));
    const old = path.join(home, 'old', 'projects');
    const [memo, api] = [path.join(old, 'メモ'), path.join(old, '店', 'api')];
    for (const dir of [memo, api]) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'a.txt'), FIRST);
    }
    git(api, 'init', '-q', '-b', 'main');
    git(api, 'add', '-A');
    git(api, '-c', 'user.name=a', '-c', 'user.email=a@example.invalid', 'commit', '-qm', '初め');
    w.options = { home, args: ['--kiro', fakeKiro(home), '--root', old] };
    w.answerAll(() => true);
    const x = await w.tool();
    for (const [name, dir] of [
      ['店', api],
      ['メモ', memo],
    ] as const) {
      const { id } = await x.do('newProject', { name, folder: name });
      x.project = id;
      await x.do('say', { project: id, text: `「${dir}」のメモをまとめて。` });
      await w.start('打ち合わせメモをまとめる');
      await w.becomes('打ち合わせメモをまとめる', '結果の確認待ち');
    }
  },
  '既定のフォルダを移動して、移動先を指定して起動する': async (w) => {
    const { home } = await w.tool();
    await w.close();
    const next = path.join(home, 'kiro-projects');
    fs.renameSync(path.join(home, 'old', 'projects'), next);
    fs.rmSync(path.join(home, 'old'), { recursive: true });
    w.own = next;
    await w.restart({ args: ['--kiro', fakeKiro(home), '--root', next] });
  },
  'どのプロジェクトも、移動先のフォルダで開く': async (w) => {
    expect((await w.view()).projects.map((p) => [p.name, p.dir])).toEqual([
      ['マイプロジェクト', path.join(w.own, 'my-project')],
      ['店', path.join(w.own, '店')],
      ['メモ', path.join(w.own, 'メモ')],
    ]);
  },
  'プロジェクト「{}」の会話が残っている': async (w, name) => {
    (await w.tool()).project = await projectId(w, name);
    const v = await w.view();
    expect(v.msgs.some((m) => m.who === 'user')).toBe(true);
    expect(v.projects.find((p) => p.name === name)?.dir).toBe(path.join(w.own, name));
  },
  'プロジェクト「{}」の変更を、移動先で元に戻せる': async (w, name) => {
    (await w.tool()).project = await projectId(w, name);
    const made = path.join(w.own, name, 'まとめ.md');
    expect(fs.existsSync(made)).toBe(true);
    await undo(w, '打ち合わせメモをまとめる', 'まとめ.md', false);
    expect(fs.existsSync(made)).toBe(false);
  },
  'プロジェクト「{}」の作業用コピーは、移動したリポジトリとつながっている': async (w, name) => {
    (await w.tool()).project = await projectId(w, name);
    const [area] = (await w.view()).areas;
    const repo = path.join(w.own, w.folders.get(name) ?? name, 'api');
    expect(git(repo, 'worktree', 'list', '--porcelain')).toContain(area?.dir.replaceAll('\\', '/'));
    expect(git(area?.dir ?? '', 'status', '--short')).toContain('?? まとめ.md');
  },

  // フォルダの付け直し
  'アプリを終了し、「{}」を「{}」へ移動して起動する': async (w, from, to) =>
    await whileClosed(w, async () => await renameWhenFree(w.at(from), w.at(to))),
  'アプリを終了し、「{}」を「{}」へコピーし、コピーから「{}」を消して起動する': async (
    w,
    from,
    to,
    gone,
  ) =>
    await whileClosed(w, () => {
      fs.cpSync(w.at(from), w.at(to), { recursive: true });
      fs.rmSync(path.join(w.at(to), gone), { recursive: true });
    }),
  '開いたまま、「{}」を「{}」へ移動する': (w, from, to) => {
    fs.mkdirSync(path.dirname(w.at(to)), { recursive: true });
    fs.renameSync(w.at(from), w.at(to));
  },
  'アプリを終了し、プロジェクト「メモ」と「店」のフォルダを、別々に移動して起動する': async (w) => {
    const dirs = await Promise.all(Object.keys(PLACES).map(async (n) => await projectDir(w, n)));
    await whileClosed(w, async () => {
      fs.mkdirSync(w.at('別の場所'));
      for (const [i, to] of Object.values(PLACES).entries())
        await renameWhenFree(dirs[i] ?? '', w.at(to));
    });
    w.own = w.at('別の場所');
  },
  'プロジェクト「メモ」と「店」のフォルダを、移動先に付け直す': async (w) => {
    for (const [name, to] of Object.entries(PLACES)) {
      await relink(w, 'プロジェクト', name, to);
      w.matches.push(w.moved?.match ?? '');
    }
    // 店は、移動した先で、フォルダの名前も変えている
    w.folders.set('店', '支店');
  },
  'どちらの場所も、選ぶ時に「同じフォルダ」と分かっている': (w) =>
    expect(w.matches).toEqual(['same', 'same']),
  'プロジェクト「{}」の作業を承認し、マージ済みにできる': async (w, name) => {
    const x = await w.tool();
    x.project = await projectId(w, name);
    const [t] = (await x.view()).tasks;
    await x.do('accept', { id: t?.id ?? '' });
    await x.do('merged', { id: t?.id ?? '', sure: true });
    expect((await x.view()).tasks[0]?.state).toBe('done');
  },
  '{}「{}」のフォルダは、見つからないと分かる': async (w, kind, name) => {
    const { project, place } = await spot(w, kind, name);
    const v = await w.view();
    const of = place === null ? v.projects : v.places;
    expect(of.find((x) => x.id === (place ?? project))?.disk.found).toBe(false);
  },
  '{}「{}」のフォルダを、「{}」に付け直す': async (w, kind, name, folder) =>
    await relink(w, kind, name, folder),
  '別のフォルダと分かった上で、プロジェクト「{}」のフォルダを「{}」に付け直す': async (
    w,
    name,
    folder,
  ) => await relink(w, 'プロジェクト', name, folder, true),
  '{}「{}」のフォルダに「{}」を選ぶと、「{}」と分かる': async (w, kind, name, folder, note) => {
    const at = await spot(w, kind, name);
    const { notes } = await (await w.tool()).do('lookMove', { ...at, dir: w.at(folder) });
    expect(notes.join('\n')).toContain(note);
  },
  '{}「{}」のフォルダは、「{}」という理由で、「{}」に付け直せない': async (
    w,
    kind,
    name,
    why,
    folder,
  ) => {
    const x = await w.tool();
    const at = { ...(await spot(w, kind, name)), dir: w.at(folder) };
    if (folder.startsWith('//')) at.dir = folder;
    await expect(x.do('relink', { ...at, sure: true })).rejects.toThrow(why);
  },
  'プロジェクト「{}」のフォルダは、確かめずに「{}」へは付け直せない': async (w, name, folder) => {
    const before = await projectDir(w, name);
    await expect(relink(w, 'プロジェクト', name, folder)).rejects.toThrow('別のフォルダ');
    expect(await projectDir(w, name)).toBe(before);
  },
  '空のフォルダ「{}」を置く': (w, folder) => {
    fs.mkdirSync(w.at(folder), { recursive: true });
  },
  '「{}」の中身は空のまま': (w, folder) => expect(fs.readdirSync(w.at(folder))).toEqual([]),
  'プロジェクト「{}」に、前の会話が残っている': async (w, name) => {
    (await w.tool()).project = await projectId(w, name);
    expect((await w.view()).msgs.some((m) => m.who === 'user')).toBe(true);
  },
  'プロジェクト「{}」に依頼し、次の返事を受け取る': async (w, name) => {
    const x = await w.tool();
    x.project = await projectId(w, name);
    const before = replies(await x.view());
    await x.do('say', { project: x.project, text: '今の様子を教えて。' });
    await x.until((v) => replies(v) > before, '次の返事');
  },
  'プロジェクト「{}」の変更は、「{}」という理由で、元に戻すことも検査もできない': async (
    w,
    name,
    why,
  ) => {
    const x = await w.tool();
    x.project = await projectId(w, name);
    const id = (await x.view()).tasks[0]?.id ?? '';
    const files = ['まとめ.md'];
    for (const force of [false, true])
      await expect(x.do('undo', { id, files, force })).rejects.toThrow(why);
    await expect(x.do('redo', { id, files })).rejects.toThrow(why);
    await expect(x.do('recheck', { id })).rejects.toThrow(why);
  },
  'プロジェクト「{}」の元の場所に、フォルダはできていない': async (w, name) =>
    expect(fs.existsSync(await projectDir(w, name))).toBe(false),
  'プロジェクト「{}」の作業の結果に、「{}」が残っている': async (w, name, file) => {
    (await w.tool()).project = await projectId(w, name);
    const [t] = (await w.view()).tasks;
    expect(t === undefined ? [] : changedIn(t)).toContain(file);
    expect(t?.state).toBe('check');
  },
  'プロジェクト「{}」を、自動承認を残し、計画も任せる設定にする': async (w, name) => {
    const x = await w.tool();
    const project = await projectId(w, name);
    await x.do('setAutoKeep', { project, on: true });
    await x.do('setAuto', { project, on: true });
    await x.do('setTrust', { project, trust: 'all' });
  },
  'プロジェクト「{}」は、自動承認がオフで、任せ方は計画だけ確認するになっている': async (
    w,
    name,
  ) => {
    const p = (await w.view()).projects.find((x) => x.name === name);
    expect([p?.auto, p === undefined ? null : trustOf(p)]).toEqual([false, 'plan']);
  },
  'プロジェクト「{}」は、自動承認がオフで、計画を任せる設定も残っていない': async (w, name) => {
    const p = (await w.view()).projects.find((x) => x.name === name);
    expect([p?.auto, p === undefined ? null : trustOf(p) === 'all']).toEqual([false, false]);
  },
  'プロジェクト「{}」に、フォルダ「{}」の中への書き込みを拒否するルールがある': async (
    w,
    name,
    folder,
  ) => {
    const project = await projectId(w, name);
    const match = [`${w.at(folder).replaceAll('\\', '/')}/**`];
    const rule: RuleBody = { capability: 'fs_write', effect: 'deny', match, exclude: [] };
    await (await w.tool()).do('saveRule', { project, id: null, rule, sure: false });
  },
  'プロジェクト「{}」のルールは、フォルダ「{}」を指したまま': async (w, name, folder) => {
    const p = (await w.view()).projects.find((x) => x.name === name);
    const want = `${w.at(folder).replaceAll('\\', '/')}/**`;
    expect(p?.ruleSet?.rules.map((r) => r.match)).toEqual([[want]]);
  },
  '「{}」の中に、プロジェクト「{}」の2つのワークスペース「{}」と「{}」がある': async (
    w,
    folder,
    name,
    one,
    two,
  ) => {
    const x = await w.tool();
    x.project = await projectId(w, name);
    for (const n of [one, two]) {
      const dir = path.join(w.at(folder), n);
      fs.mkdirSync(dir);
      await x.do('addPlace', { ...PLAIN, project: x.project, dir, name: n });
    }
  },
  'ワークスペース「{}」のフォルダは「{}」になる': async (w, name, folder) =>
    expect((await w.view()).places.find((p) => p.name === name)?.dir).toBe(w.at(folder)),
  'フォルダ「{}」に、リポジトリ「{}」がある': (w, folder, name) =>
    repo(path.join(w.at(folder), name)),
  'フォルダ「{}」を、ワークスペース「{}」として追加し、作業用コピーのある作業を確認待ちまで進める':
    async (w, folder, name) => {
      const x = await w.tool();
      w.answerAll(() => true);
      const dir = w.at(folder);
      const args = { ...PLAIN, project: x.project, dir, name, base: 'main' };
      const { id } = await x.do('addPlace', args);
      await w.session({ place: id, goal: 'メモをまとめる' });
      await w.becomes('メモをまとめる', '結果の確認待ち');
    },
  'その作業で、コマンド「{}」を、次から確認しないことにしてある': async (w, command) => {
    await ledger(w, (db) => {
      const row = db.prepare("SELECT id, json FROM doc WHERE kind='task'").get();
      const doc = { ...(JSON.parse(String(row?.['json'])) as TaskView), remember: [command] };
      const save = db.prepare("UPDATE doc SET json=? WHERE kind='task' AND id=?");
      save.run(JSON.stringify(doc), String(row?.['id']));
    });
    await w.restart();
    expect((await w.view()).tasks[0]?.remember).toEqual([command]);
  },
  'その作業に、次から確認しないコマンドは1つもない': async (w) =>
    expect((await w.view()).tasks[0]?.remember).toEqual([]),
  'ワークスペース「{}」の作業用コピーは、「{}」とつながっている': async (w, name, folder) => {
    const id = await placeId(w, name);
    const area = (await w.view()).areas.find((a) => a.place === id);
    const top = git(area?.dir ?? '', 'rev-parse', '--path-format=absolute', '--git-common-dir');
    expect(path.resolve(top.trim())).toBe(path.join(w.at(folder), '.git'));
    expect(git(w.at(folder), 'worktree', 'list')).toContain(area?.branch);
  },
  'プロジェクト「{}」の中の「{}」で、計画の作業が、コマンドの許可を待っている': async (
    w,
    name,
    folder,
  ) => {
    await w.restart({ env: { KM_RUN: 'node -v' } });
    await memoPlan(w, name, folder);
    await approveAll(w);
    await w.asked();
  },
  'プロジェクト「{}」の中の「{}」を初めて使う計画が、承認を待っている': memoPlan,
  '「{}」に「{}」がある': (w, folder, file) =>
    expect(fs.existsSync(path.join(w.at(folder), file))).toBe(true),
};
