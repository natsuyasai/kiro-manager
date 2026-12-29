// 確認のカードから、同等のコマンドを次から確認しないようにする。保存するのは、いつもの許可のルール。
// 書き方の案を出し、書き直した文が、カードのコマンドに合うか、ほかに何が動くようになるかを調べる。
import fs from 'node:fs';
import path from 'node:path';
import type { Learn, LearnLook, RuleBody } from '../../shared/types.ts';
import { asJson, dig, parseJson } from '../common/json.ts';
import { matchText } from './patterns.ts';
import type { Verdict } from './policy.ts';
import { plainForm } from './rules.ts';
import { parseCommand } from './shell.ts';
import { isMove, PACKAGERS } from './auto.ts';
import { wrapsAnything } from '../../shared/commands.ts';

/** 同じ確認を、ルールを足して判断し直す。commandがnullなら、カードのコマンドのまま */
export type Again = (command: string | null, extra: readonly RuleBody[]) => Verdict;

const allow = (pattern: string): RuleBody => ({
  capability: 'shell',
  effect: 'allow',
  match: [pattern],
  exclude: [],
});
export const rulesFrom = (patterns: readonly string[]): RuleBody[] => patterns.map(allow);

/** 2つ目の言葉で、することが決まるもの */
const TWO_WORDS =
  /^(git|npm|pnpm|yarn|bun|cargo|dotnet|go|docker|gh|kubectl|pip|uv|poetry|composer|bundle|gem|make|mvn|gradle|rails|php)$/i;

/** 同じ仲間のコマンドにも合う、少し広い書き方 */
export function widerForm(exact: string): string | null {
  const words = exact.split(' ');
  const [program = '', sub = ''] = words;
  const name = program.split(/[\\/]/).at(-1) ?? '';
  const two = TWO_WORDS.test(name);
  if (/[*?"]/.test(program) || (two && !/^[a-z][\w:.-]*$/i.test(sub))) return null;
  const form = (keep: number): string => `${words.slice(0, keep).join(' ')} *`;
  let keep = two ? 2 : 1;
  // 「cmd /c *」や「pnpm exec *」は、中で何でも動かせる。中のプログラムの名前までを残す
  const from = keep;
  while (keep <= words.length && wrapsAnything(form(keep))) keep++;
  if (keep > words.length || words.slice(0, keep).some((w) => /[*?"']/.test(w))) return null;
  if (keep < words.length) return form(keep);
  return two || keep > from ? form(keep) : null;
}

/** カードに出す案。ルールでは確認がなくならない時は、その理由だけを返す */
export function learnable(command: string, again: Again): Learn {
  const parsed = parseCommand(command);
  const passes = (patterns: readonly string[]): boolean =>
    again(null, rulesFrom(patterns)).auto === 'allow';
  const stuck = (patterns: readonly string[]): Learn => {
    const v = again(null, rulesFrom(patterns));
    const why = v.auto === null ? (v.care[0] ?? '') : '';
    return { parts: [], whole: false, bar: why === '' ? 'ルールを足しても、確認が残ります' : why };
  };
  if (!parsed.ok) {
    const text = command.trim();
    // ルールは1行に1つ書く。行をまたぐものは、後で直せない
    if (text.includes('\n'))
      return { parts: [], whole: false, bar: `複数行のコマンドです（${parsed.why}）` };
    return passes([text])
      ? { parts: [{ exact: text, wider: null }], whole: true, bar: '' }
      : stuck([text]);
  }
  const all = parsed.commands.filter((c) => !isMove(c)).map(plainForm);
  const forms = [...new Set(all.filter((f) => f !== null))];
  if (all.includes(null) || !passes(forms)) return stuck(forms);
  // もう確認しない部分は、足さなくてよい。全体で確かめて、足りなければ全部を出す
  const left = forms.filter((f) => again(f, []).auto !== 'allow');
  const parts = left.length > 0 && passes(left) ? left : forms;
  return {
    parts: parts.map((exact) => ({ exact, wider: widerForm(exact) })),
    whole: false,
    bar: '',
  };
}

const MAX_SAMPLES = 6;

/** 同じフォルダのpackage.jsonにある、ほかのスクリプト */
function neighbours(command: string, cwd: string): string[] {
  const [program = '', sub = ''] = command.split(' ');
  if (!PACKAGERS.has(program.toLowerCase()) || sub !== 'run') return [];
  try {
    const file = parseJson(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    return Object.keys(asJson(dig(file, 'scripts'))).map((s) => `${program} run ${s}`);
  } catch {
    return [];
  }
}

/** 書き直した文を調べる。seenは、これまでに確認したコマンド */
export function lookAt(
  command: string,
  learn: Learn,
  patterns: readonly string[],
  again: Again,
  cwd: string,
  seen: readonly string[],
): Omit<LearnLook, 'wide'> {
  const rules = rulesFrom(patterns);
  const missed = learn.parts
    .filter(
      ({ exact }) =>
        !patterns.some((p) => (learn.whole ? p === exact : matchText(p, exact, false))),
    )
    .map((p) => p.exact);
  const v = again(null, rules);
  const works = missed.length === 0 && v.auto === 'allow';
  const others = [...new Set([...neighbours(command, cwd), ...seen])].filter(
    (c) => c !== command && again(c, []).auto !== 'allow' && again(c, rules).auto === 'allow',
  );
  return {
    works,
    missed,
    why: works || missed.length > 0 || v.auto !== null ? '' : (v.care[0] ?? ''),
    samples: others.slice(0, MAX_SAMPLES),
  };
}
