// 返答の最後の「枠」の読み取りと、書き方の説明。
import path from 'node:path';
import type { PlanStep, Report, ReportStatus, TaskKind } from '../../shared/types.ts';
import { asList, isJson, isText, parseJson } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { planRule } from './flow-prompts.ts';

export type Action =
  | {
      type: 'start';
      place: string;
      kind: TaskKind;
      title: string;
      goal: string;
      done: string;
      after: string | null;
      flow: boolean;
    }
  | { type: 'send'; task: string; text: string }
  | { type: 'ask_user'; question: string; options: string[] }
  | { type: 'finish'; summary: string };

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
}

const FENCE = '```';
const MAX_ACTIONS = 10;
const MAX_OPTIONS = 6;
const MAX_TITLE = 120;

const unread = (why: string, miss: string[] = []): Unread => ({ ok: false, why, miss });

function pick(
  text: string,
  name: string,
  key: string,
): Unread | { ok: true; json: Json; body: string } {
  if (text.includes('\uFFFD')) return unread('文字化けしている');
  const pattern = new RegExp(
    `${FENCE}${name}[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n?[ \\t]*${FENCE}`,
    'g',
  );
  const last = [...text.matchAll(pattern)].at(-1);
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
    if (isText(value) && (known.places.includes(value) || isFullPath(value))) return value;
    miss('place');
    return '';
  };
  switch (a['type']) {
    case 'start':
      return {
        type: 'start',
        place: placeOf(),
        kind: a['kind'] === 'agree' || a['kind'] === 'research' ? a['kind'] : 'work',
        title: need('title').slice(0, MAX_TITLE),
        goal: need('goal'),
        done: need('done'),
        after: isText(a['continue']) ? oneOf('continue', known.closed) : null,
        flow: a['workflow'] === true && a['kind'] !== 'agree',
      };
    case 'send':
      return { type: 'send', task: oneOf('task', known.open), text: need('text') };
    case 'ask_user':
      return { type: 'ask_user', question: need('question'), options: options(a['options']) };
    case 'finish':
      return { type: 'finish', summary: need('summary') };
    default:
      miss('type');
      return null;
  }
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
  for (const [i, raw] of list.slice(0, MAX_ACTIONS).entries()) {
    const action = readAction(raw, known, (field) => miss.push(`actions[${i}].${field}`));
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

export const managerRule = (key: string): string => `

---
返答のいちばん最後に、次の形の枠を1つだけ付けてください。枠の後には何も書かないでください。頼むことがない時は "actions": [] にします。
${FENCE}manager
{ "v": 1, "key": "${key}", "actions": [
  { "type": "start", "place": "ワークスペースの名前か、C:/から始まるフォルダ", "kind": "work", "title": "短い題名", "goal": "すること", "done": "完了の条件", "continue": "", "workflow": false },
  { "type": "send", "task": "作業の番号（t1など）", "text": "作業への追加の指示か回答" },
  { "type": "ask_user", "question": "利用者への質問", "options": ["答え1", "答え2"] },
  { "type": "finish", "summary": "頼まれたことの結果を1文" }
] }
${FENCE}
使えるtypeはこの4つだけです。要るものだけを書いてください。kindは、ファイルを変える作業なら "work"、変えずに調べるだけなら "research"、ほかの作業の前に決めておくこと（API契約など）なら "agree" です。フォルダの区切りは / で書きます。continueは、終わった作業の続きを同じ作業フォルダでする時だけ、その番号（t1など）を書きます。workflowは、利用者がワークフローを使うよう頼んだ作業だけ true にします。keyは上の値をそのまま写してください。`;
