// 画面から届いた操作の引数を、型どおりかどうか確かめてからこのアプリに渡す。
import { isFixedId } from '../shared/fixed.ts';
import type { FixedId } from '../shared/fixed.ts';
import { isTool } from '../shared/tools.ts';
import type { ToolId } from '../shared/tools.ts';
import type {
  AutoRange,
  GuideKind,
  NewSession,
  Op,
  OpResults,
  Ops,
  Trust,
  PlaceInput,
  RuleBody,
  SendKey,
  Theme,
} from '../shared/types.ts';
import { readRange } from '../shared/range.ts';
import { isEffect, isTarget } from '../shared/rules.ts';
import { Bad } from './common/errors.ts';
import { asJson } from './common/json.ts';
import type { Json } from './common/json.ts';

const wrong = (field: string): Bad => new Bad(`届いた内容の形が違います（${field}）。`);

function text(a: Json, field: string): string {
  const v = a[field];
  if (typeof v !== 'string') throw wrong(field);
  return v;
}
function yes(a: Json, field: string): boolean {
  const v = a[field];
  if (typeof v !== 'boolean') throw wrong(field);
  return v;
}
function whole(a: Json, field: string): number {
  const v = a[field];
  if (typeof v !== 'number' || !Number.isInteger(v)) throw wrong(field);
  return v;
}
function texts(a: Json, field: string): string[] {
  const v = a[field];
  if (!Array.isArray(v) || !v.every((x): x is string => typeof x === 'string')) throw wrong(field);
  return v;
}
function list(a: Json, field: string): Json[] {
  const v = a[field];
  if (!Array.isArray(v)) throw wrong(field);
  return v.map(asJson);
}
function trust(a: Json): Trust {
  const v = text(a, 'trust');
  if (v !== 'plan' && v !== 'each' && v !== 'all') throw wrong('trust');
  return v;
}
function sendKey(a: Json): SendKey {
  const v = text(a, 'sendKey');
  if (v !== 'enter' && v !== 'ctrl-enter') throw wrong('sendKey');
  return v;
}
function theme(a: Json): Theme {
  const v = text(a, 'theme');
  if (v !== 'light' && v !== 'dark' && v !== 'system') throw wrong('theme');
  return v;
}
function guideKind(a: Json): GuideKind {
  const v = text(a, 'kind');
  if (v !== 'main' && v !== 'task') throw wrong('kind');
  return v;
}
function fixedId(a: Json): FixedId {
  const v = a['id'];
  if (!isFixedId(v)) throw wrong('id');
  return v;
}
function sessionKind(a: Json): NewSession['kind'] {
  const v = text(a, 'kind');
  if (v !== 'work' && v !== 'research') throw wrong('kind');
  return v;
}
const place = (a: Json): PlaceInput => ({
  name: text(a, 'name'),
  base: text(a, 'base'),
  about: text(a, 'about'),
  prepare: text(a, 'prepare'),
  test: text(a, 'test'),
});
/** nullなら、アプリ全体 */
const ruleHome = (a: Json): { project: string | null } => ({
  project: a['project'] === null ? null : text(a, 'project'),
});
function rule(a: Json): RuleBody {
  const [capability, effect] = [text(a, 'capability'), text(a, 'effect')];
  if (!isTarget(capability)) throw wrong('capability');
  if (!isEffect(effect)) throw wrong('effect');
  return { capability, effect, match: texts(a, 'match'), exclude: texts(a, 'exclude') };
}
/** 1つでも足りないか、知らない種類があれば、受け取らない */
function range(a: Json): AutoRange {
  const read = readRange(a);
  if (read === null) throw wrong('range');
  return read;
}
const learn = (a: Json): NonNullable<Ops['permit']['learn']> => ({
  patterns: texts(a, 'patterns'),
  app: yes(a, 'app'),
  sure: yes(a, 'sure'),
});
function target(a: Json): RuleBody['capability'] {
  const v = text(a, 'target');
  if (!isTarget(v)) throw wrong('target');
  return v;
}
const byId = (a: Json): { id: string } => ({ id: text(a, 'id') });
function toolIn(a: Json): ToolId {
  const tool = a['tool'];
  if (!isTool(tool)) throw new Bad('ツールを選び直してください。');
  return tool;
}
const byProject = (a: Json): { project: string } => ({ project: text(a, 'project') });
/** taskがnullなら、メインセッション */
const talkOf = (a: Json): { project: string; task: string | null } => ({
  ...byProject(a),
  task: a['task'] === null ? null : text(a, 'task'),
});
const withModel = (a: Json): { project: string; model?: string } => ({
  ...byProject(a),
  ...(a['model'] === undefined ? {} : { model: text(a, 'model') }),
});
const byRequest = (a: Json): { project: string; job: string } => ({
  ...byProject(a),
  job: text(a, 'job'),
});
/** placeがnullなら、プロジェクトのフォルダ */
const spot = (a: Json): Ops['lookMove'] => ({
  ...byProject(a),
  place: a['place'] === null ? null : text(a, 'place'),
  dir: text(a, 'dir'),
});
const words = (a: Json): { id: string; text: string } => ({ ...byId(a), text: text(a, 'text') });
const files = (a: Json): { id: string; files: string[] } => ({
  ...byId(a),
  files: texts(a, 'files'),
});

export type Doable = Exclude<Op, 'quit'>;

const READ: { [K in Doable]: (a: Json) => Ops[K] } = {
  permit: (a) => ({
    ...byId(a),
    yes: yes(a, 'yes'),
    ...(a['learn'] === undefined ? {} : { learn: learn(asJson(a['learn'])) }),
  }),
  lookLearn: (a) => ({ ...byId(a), patterns: texts(a, 'patterns'), app: yes(a, 'app') }),
  say: (a) => ({
    ...byProject(a),
    text: text(a, 'text'),
    fresh: a['fresh'] === true,
    ...(a['plan'] === undefined ? {} : { plan: text(a, 'plan') }),
    ...(a['job'] === undefined ? {} : { job: text(a, 'job') }),
    ...(a['question'] === undefined ? {} : { question: text(a, 'question') }),
    ...(a['reply'] === undefined ? {} : { reply: text(a, 'reply') }),
    ...(a['files'] === undefined ? {} : { files: texts(a, 'files') }),
  }),
  approvePlan: (a) => ({
    ...byId(a),
    places: list(a, 'places').map((x) => ({ ...place(x), dir: text(x, 'dir') })),
    ...(a['flows'] === undefined ? {} : { flows: texts(a, 'flows') }),
  }),
  dropPlan: byId,
  resumePlan: byId,
  stopAll: byProject,
  resumeAll: byProject,
  addLater: (a) => ({ ...byProject(a), text: text(a, 'text') }),
  dropLater: (a) => ({ ...byProject(a), ...byId(a) }),
  startLater: (a) => ({ ...byProject(a), ...byId(a) }),
  dropFile: (a) => ({ ...byProject(a), ...byId(a) }),
  setSeen: (a) => ({ ...byProject(a), ...byId(a) }),
  stopRequest: byRequest,
  setTrust: (a) => ({ ...byProject(a), trust: trust(a) }),
  resumeMain: withModel,
  renewMain: withModel,
  stopMain: byProject,
  pack: talkOf,
  lookCode: talkOf,
  askAside: (a) => ({
    ...byProject(a),
    text: text(a, 'text'),
    ...(a['from'] === undefined ? {} : { from: text(a, 'from') }),
  }),
  closeAside: byProject,
  memories: byProject,
  backOut: (a) => ({ ...talkOf(a), ...byId(a) }),
  stopBack: (a) => ({ ...talkOf(a), ...byId(a) }),
  moveBack: (a) => ({ ...talkOf(a), ...byId(a) }),
  keepGoing: byRequest,
  mergedAll: (a) => ({ ...byRequest(a), sure: yes(a, 'sure') }),
  newProject: (a) => ({
    name: text(a, 'name'),
    folder: text(a, 'folder'),
    ...(a['dir'] === undefined ? {} : { dir: text(a, 'dir') }),
  }),
  lookProject: (a) => ({ dir: text(a, 'dir') }),
  nearby: byProject,
  browse: (a) => ({ dir: text(a, 'dir') }),
  renameProject: (a) => ({ ...byId(a), name: text(a, 'name') }),
  moveProject: (a) => ({ ...byId(a), folder: text(a, 'folder') }),
  lookMove: spot,
  relink: (a) => ({ ...spot(a), sure: yes(a, 'sure') }),
  showProject: byId,
  deleteProject: (a) => ({
    ...byId(a),
    sure: yes(a, 'sure'),
    stamp: text(a, 'stamp'),
    folder: yes(a, 'folder'),
  }),
  look: (a) => ({ ...byProject(a), dir: text(a, 'dir') }),
  addPlace: (a) => ({ ...byProject(a), dir: text(a, 'dir'), ...place(a) }),
  savePlace: (a) => ({ ...byId(a), ...place(a) }),
  removePlace: byId,
  setSettings: (a) => ({
    ...(a['max'] === undefined ? {} : { max: whole(a, 'max') }),
    ...(a['hooks'] === undefined ? {} : { hooks: yes(a, 'hooks') }),
    ...(a['claudeHooks'] === undefined ? {} : { claudeHooks: yes(a, 'claudeHooks') }),
    ...(a['backs'] === undefined ? {} : { backs: yes(a, 'backs') }),
    ...(a['code'] === undefined ? {} : { code: yes(a, 'code') }),
    ...(a['wtRoot'] === undefined ? {} : { wtRoot: text(a, 'wtRoot') }),
    ...(a['root'] === undefined ? {} : { root: text(a, 'root') }),
    ...(a['sendKey'] === undefined ? {} : { sendKey: sendKey(a) }),
  }),
  guides: byProject,
  setGuide: (a) => ({ kind: guideKind(a), base: text(a, 'base'), extra: text(a, 'extra') }),
  setFixed: (a) => ({ id: fixedId(a), text: a['text'] === null ? null : text(a, 'text') }),
  askFixed: (a) => ({
    ...byProject(a),
    id: fixedId(a),
    now: text(a, 'now'),
    text: text(a, 'text'),
  }),
  closeFixed: byProject,
  setProjectGuide: (a) => ({ ...byProject(a), text: text(a, 'text') }),
  setNote: (a) => ({
    ...byProject(a),
    id: a['id'] === null ? null : text(a, 'id'),
    text: text(a, 'text'),
  }),
  dropNote: (a) => ({ ...byProject(a), ...byId(a) }),
  loadModels: (a) => ({ tool: toolIn(a) }),
  setTool: (a) => ({ tool: toolIn(a) }),
  setPick: (a) => ({
    ...byProject(a),
    place: a['place'] === null ? null : text(a, 'place'),
    model: text(a, 'model'),
    effort: text(a, 'effort'),
  }),
  kit: byProject,
  setAgent: (a) => ({
    ...byProject(a),
    place: a['place'] === null ? null : text(a, 'place'),
    agent: text(a, 'agent'),
  }),
  setStandard: (a) => ({ tool: toolIn(a), model: text(a, 'model'), effort: text(a, 'effort') }),
  setTheme: (a) => ({ theme: theme(a) }),
  setPane: (a) => ({ width: whole(a, 'width') }),
  setTree: (a) => ({ open: yes(a, 'open') }),
  setAuto: (a) => ({ ...byProject(a), on: yes(a, 'on') }),
  setAutoKeep: (a) => ({ ...byProject(a), on: yes(a, 'on') }),
  lookRange: (a) => ({
    ...byProject(a),
    range: range(asJson(a['range'])),
    rules: list(a, 'rules').map(rule),
  }),
  askAdvice: (a) => {
    const plan = a['plan'] === null ? null : asJson(a['plan']);
    return {
      ...byProject(a),
      text: text(a, 'text'),
      plan:
        plan === null
          ? null
          : { range: range(asJson(plan['range'])), rules: list(plan, 'rules').map(rule) },
    };
  },
  closeAdvice: byProject,
  setRange: (a) => ({
    ...byProject(a),
    range: range(asJson(a['range'])),
    rules: list(a, 'rules').map(rule),
    sure: yes(a, 'sure'),
  }),
  saveRule: (a) => ({
    ...ruleHome(a),
    id: a['id'] === null ? null : text(a, 'id'),
    rule: rule(asJson(a['rule'])),
    sure: yes(a, 'sure'),
  }),
  dropRule: (a) => ({ ...ruleHome(a), ...byId(a) }),
  findRules: ruleHome,
  readRules: (a) => ({ ...ruleHome(a), file: text(a, 'file') }),
  importRules: (a) => ({ ...ruleHome(a), file: text(a, 'file'), stamp: text(a, 'stamp') }),
  tryRule: (a) => ({ ...byProject(a), target: target(a), text: text(a, 'text') }),
  newSession: (a) => ({
    ...byProject(a),
    place: a['place'] === null ? null : text(a, 'place'),
    folder:
      a['folder'] === null
        ? null
        : { ...place(asJson(a['folder'])), dir: text(asJson(a['folder']), 'dir') },
    kind: sessionKind(a),
    goal: text(a, 'goal'),
    done: text(a, 'done'),
    flow: a['flow'] === true,
    ...(a['rounds'] === undefined ? {} : { rounds: whole(a, 'rounds') }),
  }),
  approveStart: (a) => ({
    ...byId(a),
    title: text(a, 'title'),
    goal: text(a, 'goal'),
    done: text(a, 'done'),
    place: a['place'] === null ? null : place(asJson(a['place'])),
    flow: a['flow'] === true,
    ...(a['rounds'] === undefined ? {} : { rounds: whole(a, 'rounds') }),
  }),
  dropTask: byId,
  answer: words,
  tell: (a) => ({ ...words(a), ...(a['step'] === undefined ? {} : { step: text(a, 'step') }) }),
  cut: byId,
  sendProposal: words,
  dropProposal: byId,
  answerPlan: (a) => ({ ...byId(a), yes: yes(a, 'yes') }),
  resume: byId,
  stop: byId,
  asDone: byId,
  recheck: byId,
  approveAgreement: byId,
  accept: byId,
  merged: (a) => ({ ...byId(a), sure: yes(a, 'sure') }),
  undo: (a) => ({ ...files(a), force: yes(a, 'force') }),
  redo: files,
  cleanup: (a) => ({ ...byId(a), sure: yes(a, 'sure') }),
  openTerm: (a) => ({
    ...byProject(a),
    place: a['place'] === null ? null : text(a, 'place'),
    shell: a['shell'] === null ? null : text(a, 'shell'),
  }),
  typeTerm: words,
  resizeTerm: (a) => ({ ...byId(a), cols: whole(a, 'cols'), rows: whole(a, 'rows') }),
  closeTerm: byId,
};

type Result = OpResults[keyof OpResults] | null | void;
/** 操作ごとの、受け持ち先 */
export type Doer = { [K in Doable]: (a: Ops[K]) => Result | Promise<Result> };

export const isDoable = (op: string): op is Doable => Object.hasOwn(READ, op);

/** 引数を読んでから、同じ名前の操作を呼ぶ */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- 読み方と操作の型がそろうことを、Kでつないで確かめる
async function run<K extends Doable>(m: Doer, op: K, a: Json): Promise<unknown> {
  return (await m[op](READ[op](a))) ?? {};
}

export const doOp = async (m: Doer, op: Doable, a: Json): Promise<unknown> => await run(m, op, a);
