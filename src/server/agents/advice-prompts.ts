// 自動承認の範囲を相談するKiroに渡す文と、返ってきた案の読み取り。
// 案は、ただの値として読む。1つでも読めない所があれば、全体を使わない。
import { wrapsAnything } from '../../shared/commands.ts';
import { KIND_LIST, KINDS, rangeProblem, readRange } from '../../shared/range.ts';
import { EFFECT_LABEL, isEffect, ruleName, ruleProblem } from '../../shared/rules.ts';
import type { AdviceTalk, AutoRange, RuleBody } from '../../shared/types.ts';
import { asJson, isJson, isText } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import type { Rule } from './actors.ts';
import { pick, unread } from './blocks.ts';
import type { Unread } from './blocks.ts';

const FENCE = '```';
const MAX_RULES = 20;

export interface Proposal {
  range: AutoRange;
  rules: RuleBody[];
}
export interface ReadAdvice {
  ok: true;
  body: string;
  /** 案を出す前に、Kiroが聞き返した時はnull */
  plan: Proposal | null;
}

/** 名前がどのプログラムにも合う許可と、包むコマンドの後ろが何にでも合う許可は、範囲を決める意味をなくす */
const tooWide = ({ effect, match }: RuleBody): boolean =>
  effect === 'allow' &&
  match.some((p) => (p.trim().split(/\s+/)[0] ?? '').includes('*') || wrapsAnything(p));

const hasOnly = (o: Json, keys: readonly string[]): boolean =>
  Object.keys(o).every((k) => keys.includes(k));

function readRule(v: unknown): RuleBody | null {
  if (!isJson(v) || !hasOnly(v, ['effect', 'commands'])) return null;
  const { effect, commands } = v;
  if (!isText(effect) || !isEffect(effect) || !Array.isArray(commands)) return null;
  const match = commands.filter(isText).map((c) => c.trim());
  if (match.length === 0 || match.length !== commands.length) return null;
  const rule: RuleBody = { capability: 'shell', effect, match, exclude: [] };
  return ruleProblem(rule) === null && !tooWide(rule) ? rule : null;
}

export function readAdvice(text: string, key: string): Unread | ReadAdvice {
  const r = pick(text, 'advice', key);
  if (!r.ok) return r;
  if (r.json['v'] !== 1) return unread('項目が足りない', ['v']);
  if (r.json['range'] === null) return { ok: true, body: r.body, plan: null };
  const range = readRange(asJson(r.json['range']));
  if (range === null) return unread('操作の種類か、その値が違う', ['range']);
  const problem = rangeProblem(range);
  if (problem !== null) return unread(problem.replace(/。$/, ''), ['range']);
  const list = r.json['rules'] ?? [];
  if (!Array.isArray(list) || list.length > MAX_RULES)
    return unread('ルールの一覧が正しくない', ['rules']);
  const rules = list.map(readRule);
  const bad = rules.indexOf(null);
  if (bad !== -1) return unread('使えないルールがある', [`rules[${bad}]`]);
  return { ok: true, body: r.body, plan: { range, rules: rules.filter((x) => x !== null) } };
}

export const adviceRule: Rule = {
  full: (key) => `

---
返答の初めに、案の考え方を、利用者に向けて日本語で3文までで書いてください。
返答のいちばん最後に、次の形の枠を1つだけ付けてください。枠の後には何も書かないでください。
${FENCE}advice
{ "v": 1, "key": "${key}", "range": { ${KIND_LIST.map((k) => `"${k}": "ask"`).join(', ')} }, "rules": [ { "effect": "deny", "commands": ["git tag *"] } ] }
${FENCE}
- rangeには、上の${KIND_LIST.length}種類のすべてを書きます。値は "allow"（確認せずに許可）、"ask"（確認）、"deny"（拒否）です。
- rulesは、種類では分けられないコマンドがある時だけ書きます。なければ [] にします。"*" は何文字にでも合います。どのコマンドにも合う "*" の許可と、"cmd /c *" や "pnpm exec *" のように、ほかのコマンドを動かすコマンドの後ろを "*" にした許可は書けません。
- 大事なことが分からず案を作れない時だけ、質問を1つ書き、rangeを null にします。
keyは上の値のまま書いてください。`,
};

const kindLine = (k: (typeof KIND_LIST)[number], now: AutoRange): string => {
  const { name, about, sample, can } = KINDS[k];
  return `- "${k}" ${name}: ${about} 例: ${sample}。今は${EFFECT_LABEL[now[k]]}。選べる値: ${can.join('、')}`;
};

/** 相談の全体を、毎回初めから渡す。相談の間、Kiroを起動したままにしないため */
export function advicePrompt(
  now: AutoRange,
  rules: readonly RuleBody[],
  last: Proposal | null,
  talk: readonly AdviceTalk[],
): string {
  const said = talk.map(({ who, text }) => `${who === 'me' ? '利用者' : 'あなた'}: ${text}`);
  return `あなたは、開発を手伝うツールの「自動承認の範囲」を、利用者と一緒に決める相談相手です。
自動承認がオンの間、作業を進めるセッションがする操作を、種類ごとに、確認せずに許可するか、確認するか、拒否するかを決めます。

守ること:
- 道具は使わないでください。ファイルを読むことも、コマンドの実行もできません。
- 利用者が任せたいと言った操作だけを、今より緩くします。触れていない操作は、今の値のままにします。
- 心配だと言った操作は、確認か拒否にします。拒否した操作は、画面に出さずに止め、セッションは別の方法を探します。
- 案を使うかどうかは、利用者が画面で決めます。保存したとは書かないでください。

操作の種類:
${KIND_LIST.map((k) => kindLine(k, now)).join('\n')}

今の範囲: ${JSON.stringify(now)}
今の許可のルール: ${rules.length === 0 ? 'なし' : rules.map(ruleName).join(' / ')}
前に出した案: ${last === null ? 'なし' : JSON.stringify(last)}

ここまでの相談:
${said.join('\n')}`;
}
