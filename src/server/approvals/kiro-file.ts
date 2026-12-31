// Kiroのpermissions.yamlを読む。1つでも読めない所があれば、全体を読めないことにする。
// 拒否のルールだけが抜け落ちて、許可だけが残ることがないようにするため。
import { LineCounter, parseDocument } from 'yaml';
import { isEffect, isTarget, ruleName, ruleProblem, RULES_MAX } from '../../shared/rules.ts';
import type { RuleBody, RulePreview } from '../../shared/types.ts';
import { isJson } from '../common/json.ts';
import type { Json } from '../common/json.ts';

export type KiroRules =
  | { ok: true; rules: RuleBody[]; unusable: RulePreview['unusable']; policies: string[] }
  | { ok: false; why: string };

/** Kiroにはあるが、このアプリが確認を受け取って判断する相手ではない操作 */
const KIRO_ONLY = new Set([
  'mcp',
  'subagent',
  'skill',
  'power',
  'context',
  'diagnostics',
  'sessions',
  'sandbox_network',
]);
const KEYS = new Set(['capability', 'match', 'exclude', 'effect']);
const TOP = new Set(['rules', 'policies', 'workspaceTrusted']);

const bad = (why: string): KiroRules => ({ ok: false, why });

function listOf(v: unknown): string[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length === 0) return null;
  return v.every((x): x is string => typeof x === 'string') ? v : null;
}

/** 読めなければ、理由の文 */
function ruleOf(r: Json): { body: RuleBody | null; what: string; why: string } | string {
  const odd = Object.keys(r).find((k) => !KEYS.has(k));
  if (odd !== undefined) return `知らない項目「${odd.slice(0, 80)}」があります`;
  const { capability, effect } = r;
  if (typeof capability !== 'string') return 'capabilityがありません';
  if (typeof effect !== 'string') return 'effectがありません';
  const [match, exclude] = [listOf(r['match']), listOf(r['exclude'])];
  if (match === null || exclude === null)
    return `${match === null ? 'match' : 'exclude'}は、1つ以上の文の一覧にしてください`;
  if (effect !== 'evaluate' && !isEffect(effect))
    return `知らない効果「${effect.slice(0, 80)}」があります`;
  const what = [`${capability} ${effect}`, ...match].join(' ').slice(0, 200);
  if (!isTarget(capability)) {
    if (KIRO_ONLY.has(capability))
      return { body: null, what, why: 'このアプリでは使わない操作です' };
    // 書き誤った拒否と確認を落とすと、許可だけが残る
    if (effect === 'deny' || effect === 'ask')
      return `知らない種類「${capability.slice(0, 80)}」があります`;
    return { body: null, what, why: '知らない種類の操作です' };
  }
  if (effect === 'evaluate')
    return {
      body: null,
      what,
      why: 'Kiroの自動の判定です。このアプリでは、いつもどおり判定します',
    };
  const body = { capability, effect, match, exclude };
  const problem = ruleProblem(body);
  return problem ?? { body, what, why: '' };
}

export function readKiroRules(text: string): KiroRules {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false });
  const [error] = [...doc.errors, ...doc.warnings];
  if (error !== undefined) {
    return bad(`YAMLとして読めません（${lines.linePos(error.pos[0]).line}行目）`);
  }
  let top: unknown;
  try {
    top = doc.toJS({ maxAliasCount: 100 });
  } catch {
    return bad('YAMLとして読めません（参照が多すぎます）');
  }
  if (!isJson(top)) return bad('rulesがありません');
  const odd = Object.keys(top).find((k) => !TOP.has(k));
  if (odd !== undefined) return bad(`知らない項目「${odd.slice(0, 80)}」があります`);
  const policies = listOf(top['policies']);
  if (policies === null) return bad('policiesは、1つ以上の文の一覧にしてください');
  const { rules = policies.length > 0 ? [] : undefined } = top;
  if (rules === undefined) return bad('rulesがありません');
  if (!Array.isArray(rules)) return bad('rulesは、ルールの一覧にしてください');
  if (rules.length > RULES_MAX) return bad(`ルールは${RULES_MAX}件までです`);
  const usable: RuleBody[] = [];
  const unusable = policies.map((p) => ({
    text: `policies: ${p}`,
    why: 'Kiroが用意した組です。このアプリでは使いません',
  }));
  for (const [i, r] of rules.entries()) {
    const read = isJson(r) ? ruleOf(r) : 'ルールの形になっていません';
    if (typeof read === 'string') return bad(`${i + 1}番目のルールに、${read}`);
    const { body } = read;
    if (body === null) unusable.push({ text: read.what, why: read.why });
    else if (!usable.some((u) => ruleName(u) === ruleName(body))) usable.push(body);
  }
  return { ok: true, rules: usable, unusable, policies };
}
