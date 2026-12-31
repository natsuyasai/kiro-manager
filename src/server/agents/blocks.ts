// 返答の最後の「枠」の読み取りと、書き方の説明。
import path from 'node:path';
import type { PlanStep, Report, ReportStatus, TaskKind } from '../../shared/types.ts';
import { asList, isJson, isText, parseJson } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { planRule } from './flow-prompts.ts';

/** requestは、どの依頼のことか。書いていなければnull */
export type Action =
  | { type: 'request'; name: string; title: string }
  | { type: 'remember'; text: string }
  | { type: 'forget'; note: string }
  | { type: 'stop' | 'resume' | 'cancel'; request: string }
  | {
      type: 'start';
      request: string | null;
      /** 承認された計画の手順。計画にない作業ならnull */
      step: string | null;
      place: string;
      kind: TaskKind;
      title: string;
      goal: string;
      done: string;
      after: string | null;
      flow: boolean;
      /** 写しを渡すファイル */
      files: string[];
    }
  | {
      type: 'plan';
      request: string | null;
      goal: string;
      steps: { place: string; kind: TaskKind; title: string; what: string; flow: boolean }[];
    }
  | { type: 'accept'; task: string }
  | { type: 'send'; task: string; text: string }
  | { type: 'ask_user'; request: string | null; question: string; options: string[] }
  | { type: 'finish'; request: string | null; summary: string };

export interface Unread {
  ok: false;
  why: string;
  miss: string[];
}
export interface ReadReport {
  ok: true;
  body: string;
  report: Report;
}
export interface ReadManager {
  ok: true;
  body: string;
  actions: Action[];
}
export interface Known {
  /** 許可済みの場所の名前 */
  places: readonly string[];
  /** 返事を送れる作業 */
  open: readonly string[];
  /** 続きを頼める作業 */
  closed: readonly string[];
  /** 計画で進めるプロジェクト。計画と、結果の受け入れを書ける */
  lead: boolean;
  /** 依頼の番号 */
  requests: readonly string[];
  /** 記憶の番号 */
  notes: readonly string[];
}

const FENCE = '```';
const MAX_ACTIONS = 20;
const MAX_OPTIONS = 6;
const MAX_TITLE = 120;
const MAX_LEAD = 12;
const MAX_FILES = 10;

export const unread = (why: string, miss: string[] = []): Unread => ({ ok: false, why, miss });

/** 名前の合う枠。サンプルを写した後に書き直すことがあるので、最後のものを使う */
const named = (text: string, name: string): RegExpExecArray | undefined =>
  [
    ...text.matchAll(
      new RegExp(`${FENCE}${name}[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n?[ \\t]*${FENCE}`, 'g'),
    ),
  ].at(-1);

/** 名前を書き間違えたか、書いていない枠。合言葉は応答ごとに変わるので、合っていれば、この応答の枠といえる */
const misnamed = (text: string, key: string): RegExpExecArray | undefined =>
  [...text.matchAll(/```[^\n`]*\n([\s\S]*?)\r?\n?[ \t]*```/g)].findLast((m) => {
    const json = parseJson(m[1] ?? '');
    return isJson(json) && json['key'] === key;
  });

export function pick(
  text: string,
  name: string,
  key: string,
): Unread | { ok: true; json: Json; body: string } {
  if (text.includes('\uFFFD')) return unread('文字化けしている');
  const last = named(text, name) ?? misnamed(text, key);
  if (last === undefined) return unread('枠がない');
  const json = parseJson(last[1] ?? '');
  if (json === undefined) return unread('JSONが壊れている');
  if (!isJson(json) || json['key'] !== key) return unread('合言葉が違う');
  const body = text.slice(0, last.index) + text.slice(last.index + last[0].length);
  return { ok: true, json, body: body.trim() };
}

const options = (v: unknown): string[] => asList(v).filter(isText).slice(0, MAX_OPTIONS);
const isStatus = (v: unknown): v is ReportStatus =>
  v === 'done' || v === 'question' || v === 'blocked' || v === 'plan';

const MAX_STEPS = 50;

/** 計画の段。読めないものが1つでもあれば、全部を読めないことにする。見せていない段を承認させない */
function planOf(v: unknown): PlanStep[] | null {
  const raw = asList(v);
  if (raw.length === 0 || raw.length > MAX_STEPS) return null;
  const steps = raw.map((s): PlanStep | null => {
    if (!isJson(s) || !isText(s['id']) || !isText(s['title']) || !isText(s['what'])) return null;
    return { id: s['id'], title: s['title'], what: s['what'], changes: s['changes'] !== false };
  });
  const good = steps.filter((s) => s !== null);
  return good.length === raw.length && new Set(good.map((s) => s.id)).size === raw.length
    ? good
    : null;
}

/** flowsは、ワークフローを使う作業か。使わない作業の計画は受け取らない */
export function readReport(text: string, key: string, flows = false): Unread | ReadReport {
  const r = pick(text, 'report', key);
  if (!r.ok) return r;
  const { v, status, summary, question } = r.json;
  const miss: string[] = [];
  if (v !== 1) miss.push('v');
  if (!isStatus(status) || (status === 'plan' && !flows)) miss.push('status');
  if (!isText(summary)) miss.push('summary');
  if (status === 'question' && !isText(question)) miss.push('question');
  const plan = status === 'plan' ? planOf(r.json['steps']) : null;
  if (status === 'plan' && flows && plan === null) miss.push('steps');
  if (miss.length > 0 || !isStatus(status) || !isText(summary)) {
    return unread('項目が足りない', miss);
  }
  const report: Report = {
    status,
    summary,
    question: isText(question) ? question : '',
    options: options(r.json['options']),
    ...(plan === null ? {} : { plan }),
  };
  return { ok: true, body: r.body, report };
}

export const isFullPath = (p: string): boolean =>
  path.posix.isAbsolute(p) || path.win32.isAbsolute(p);

const kindOf = (v: unknown): TaskKind => (v === 'agree' || v === 'research' ? v : 'work');

/** 名前か、省略のない場所か */
const isPlace = (value: unknown, known: Known): value is string =>
  isText(value) && (known.places.includes(value) || isFullPath(value));

function readSteps(
  raw: unknown,
  known: Known,
  miss: (field: string) => void,
): Extract<Action, { type: 'plan' }>['steps'] {
  const list = asList(raw);
  if (list.length === 0 || list.length > MAX_LEAD) miss('steps');
  return list.slice(0, MAX_LEAD).map((x, i) => {
    const s = isJson(x) ? x : {};
    const need = (field: string): string => {
      const value = s[field];
      if (isText(value)) return value;
      miss(`steps[${i}].${field}`);
      return '';
    };
    const { place } = s;
    if (!isPlace(place, known)) miss(`steps[${i}].place`);
    return {
      place: isPlace(place, known) ? place : '',
      kind: kindOf(s['kind']),
      title: need('title').slice(0, MAX_TITLE),
      what: need('what'),
      flow: s['workflow'] === true && s['kind'] !== 'agree',
    };
  });
}

function readAction(raw: unknown, known: Known, miss: (field: string) => void): Action | null {
  const a = isJson(raw) ? raw : {};
  const need = (field: string): string => {
    const value = a[field];
    if (isText(value)) return value;
    miss(field);
    return '';
  };
  const oneOf = (field: string, names: readonly string[]): string => {
    const value = a[field];
    if (typeof value === 'string' && names.includes(value)) return value;
    miss(field);
    return '';
  };
  // 名前か、省略のない場所。どちらでもなければ誤りとして返す
  const placeOf = (): string => {
    const value = a['place'];
    if (isPlace(value, known)) return value;
    miss('place');
    return '';
  };
  const request = ((): string | null => {
    // 1つずつ確認する任せ方では、依頼を分けない。書いてあっても使わない
    if (!known.lead || !isText(a['request'])) return null;
    return oneOf('request', known.requests);
  })();
  switch (a['type']) {
    case 'request':
      if (!known.lead) break;
      return { type: 'request', name: need('name'), title: need('title').slice(0, MAX_TITLE) };
    case 'remember':
      if (!known.lead) break;
      return { type: 'remember', text: need('text') };
    case 'forget':
      if (!known.lead) break;
      return { type: 'forget', note: oneOf('note', known.notes) };
    case 'stop':
    case 'resume':
    case 'cancel':
      if (!known.lead) break;
      if (request === null) miss('request');
      return { type: a['type'], request: request ?? '' };
    case 'plan':
      if (!known.lead) break;
      return {
        type: 'plan',
        request,
        goal: need('goal').slice(0, MAX_TITLE),
        steps: readSteps(a['steps'], known, miss),
      };
    case 'accept':
      if (!known.lead) break;
      return { type: 'accept', task: oneOf('task', known.open) };
    case 'start': {
      const planned = isText(a['step']);
      return {
        type: 'start',
        request,
        // 承認されていない番号は、始める時に理由を付けて断る
        step: planned ? need('step') : null,
        place: planned ? '' : placeOf(),
        kind: kindOf(a['kind']),
        title: planned ? '' : need('title').slice(0, MAX_TITLE),
        goal: need('goal'),
        done: need('done'),
        after: isText(a['continue']) ? oneOf('continue', known.closed) : null,
        flow: a['workflow'] === true && a['kind'] !== 'agree',
        files: asList(a['files']).filter(isText).slice(0, MAX_FILES),
      };
    }
    case 'send':
      return { type: 'send', task: oneOf('task', known.open), text: need('text') };
    case 'ask_user':
      return {
        type: 'ask_user',
        request,
        question: need('question'),
        options: options(a['options']),
      };
    case 'finish':
      return { type: 'finish', request, summary: need('summary') };
    default:
      break;
  }
  miss('type');
  return null;
}

/** メインセッションの枠。知らない場所や作業への指示は、黙って捨てずに形の誤りとして返す */
export function readManager(text: string, key: string, known: Known): Unread | ReadManager {
  const r = pick(text, 'manager', key);
  if (!r.ok) return r;
  const miss: string[] = [];
  if (r.json['v'] !== 1) miss.push('v');
  const list = r.json['actions'];
  if (!Array.isArray(list)) return unread('項目が足りない', [...miss, 'actions']);
  const actions: Action[] = [];
  // 同じ返答の中で名前を付けた依頼は、順番に関係なく指せる
  const named = list
    .filter(isJson)
    .filter((a) => a['type'] === 'request')
    .map((a) => a['name'])
    .filter(isText);
  const here = { ...known, requests: [...known.requests, ...named] };
  for (const [i, raw] of list.slice(0, MAX_ACTIONS).entries()) {
    const action = readAction(raw, here, (field) => miss.push(`actions[${i}].${field}`));
    if (action !== null) actions.push(action);
  }
  return miss.length > 0 ? unread('項目が足りない', miss) : { ok: true, body: r.body, actions };
}

function explain(r: Unread): string {
  if (r.miss.length === 0) return r.why;
  const names = r.miss.map((m) => `"${m}"`).join('、');
  return `${r.why}（${names} がない、または正しくありません）`;
}

export const again = (r: Unread, rule: string): string =>
  `先ほどの返答の枠を読み取れませんでした。理由: ${explain(r)}。作業はやり直さず、内容は先ほどの結果のまま、枠だけをもう一度書いてください。${rule}`;

export const reportRule = (key: string, flows = false): string => `

---
返答のいちばん最後に、次の${flows ? 4 : 3}つのうち当てはまる1つだけを、同じ形の枠で付けてください。枠の後には何も書かないでください。
裏で動いているコマンドがある間は、終わるまで待ってから書いてください。

終わった時:
${FENCE}report
{ "v": 1, "key": "${key}", "status": "done", "summary": "したことを日本語で1文" }
${FENCE}
質問がある時（質問を書いたら、そこで返答を終える）:
${FENCE}report
{ "v": 1, "key": "${key}", "status": "question", "summary": "今の状況を1文", "question": "質問の文", "options": ["選べる答え1", "選べる答え2"] }
${FENCE}
続行できない時:
${FENCE}report
{ "v": 1, "key": "${key}", "status": "blocked", "summary": "続行できない理由を1文" }
${FENCE}${flows ? planRule(key) : ''}
keyは上の値をそのまま写してください。`;

/** 計画で進める時の枠。計画と、結果の受け入れが加わる */
const leadRule = (key: string): string => `

---
返答のいちばん最後に、次の形の枠を1つだけ付けてください。枠の後には何も書かないでください。することがない時は "actions": [] にします。
${FENCE}manager
{ "v": 1, "key": "${key}", "actions": [
  { "type": "request", "name": "a", "title": "新しい依頼の短い題名" },
  { "type": "plan", "request": "依頼の番号（k1など）か、上で付けた名前（aなど）", "goal": "計画の題名", "steps": [
    { "place": "ワークスペースの名前か、C:/から始まるフォルダ", "kind": "work", "title": "短い題名", "what": "することを1文か2文", "workflow": false }
  ] },
  { "type": "start", "step": "承認された手順の番号（s1など）", "goal": "すること", "done": "完了の条件", "continue": "", "files": [] },
  { "type": "start", "place": "ワークスペースの名前", "kind": "research", "title": "短い題名", "goal": "調べること", "done": "完了の条件", "request": "k1" },
  { "type": "send", "task": "作業の番号（t1など）", "text": "作業への回答か、追加の指示" },
  { "type": "accept", "task": "結果を受け入れる作業の番号" },
  { "type": "ask_user", "request": "k1", "question": "利用者への質問", "options": ["答え1", "答え2"] },
  { "type": "stop", "request": "k1" },
  { "type": "remember", "text": "次の依頼でも要る決まりや事実を1文で" },
  { "type": "forget", "note": "記憶の番号（m1など）" },
  { "type": "finish", "request": "k1", "summary": "依頼の結果を1文か2文" }
] }
${FENCE}
使えるtypeは "request"、"plan"、"start"、"send"、"accept"、"ask_user"、"stop"、"resume"、"cancel"、"remember"、"forget"、"finish" です。要るものだけを書いてください。requestは、どの依頼のことかです。"request" は、利用者の文に新しい依頼がある時だけ書き、nameに好きな短い名前を付けて、同じ返答のほかの操作でその名前を使います。"stop"、"resume"、"cancel" は、利用者がその依頼の停止、再開、中止を頼んだ時だけ使えます。kindは、ファイルを変える作業なら "work"、変えずに調べるだけなら "research"、ほかの作業の前に決めておくこと（API契約など）なら "agree" です。フォルダの区切りは / で書きます。stepは、利用者が計画を承認した後に知らせる番号です。continueは、終わった作業の続きを同じ作業用コピーでする時だけ、その番号（t1など）を書きます。filesは、作業にファイルの写しを渡す時だけ、そのパスを書きます。workflowは、利用者がワークフローを使うよう頼んだ手順だけ true にします。keyは上の値をそのまま写してください。`;

const TYPES = ['start', 'send', 'ask_user', 'finish'];
const LEAD_TYPES = [
  'request',
  'plan',
  ...TYPES,
  'accept',
  'stop',
  'resume',
  'cancel',
  'remember',
  'forget',
];

/** 書き方の全文を渡した後の、同じ会話での短い念押し */
export const managerBrief = (key: string, lead: boolean): string => `

---
返答のいちばん最後に、前に示した書き方の枠を1つだけ付けてください。枠の後には何も書かないでください。することがない時は "actions": [] のままにします。
${FENCE}manager
{ "v": 1, "key": "${key}", "actions": [] }
${FENCE}
使えるtypeは ${(lead ? LEAD_TYPES : TYPES).map((t) => `"${t}"`).join('、')} です。項目の書き方は、前に示したとおりです。keyは毎回変わるので、上の値をそのまま写してください。`;

export const managerRule = (key: string, lead = false): string =>
  lead
    ? leadRule(key)
    : `

---
返答のいちばん最後に、次の形の枠を1つだけ付けてください。枠の後には何も書かないでください。頼むことがない時は "actions": [] にします。
${FENCE}manager
{ "v": 1, "key": "${key}", "actions": [
  { "type": "start", "place": "ワークスペースの名前か、C:/から始まるフォルダ", "kind": "work", "title": "短い題名", "goal": "すること", "done": "完了の条件", "continue": "", "files": [], "workflow": false },
  { "type": "send", "task": "作業の番号（t1など）", "text": "作業への追加の指示か回答" },
  { "type": "ask_user", "question": "利用者への質問", "options": ["答え1", "答え2"] },
  { "type": "finish", "summary": "頼まれたことの結果を1文" }
] }
${FENCE}
使えるtypeはこの4つだけです。要るものだけを書いてください。kindは、ファイルを変える作業なら "work"、変えずに調べるだけなら "research"、ほかの作業の前に決めておくこと（API契約など）なら "agree" です。フォルダの区切りは / で書きます。continueは、終わった作業の続きを同じ作業フォルダでする時だけ、その番号（t1など）を書きます。filesは、作業にファイルの写しを渡す時だけ、そのパスを書きます。workflowは、利用者がワークフローを使うよう頼んだ作業だけ true にします。keyは上の値をそのまま写してください。`;
