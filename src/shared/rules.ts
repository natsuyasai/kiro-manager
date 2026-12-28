// 許可のルールの言葉と、書き方の決まり。どう当てはめるかは、アプリの側（src/server/approvals/）にある。
import type { RuleBody, RuleEffect, RuleFileState, RuleSet, RuleTarget } from './types.ts';

export const EFFECT_LABEL: Record<RuleEffect, string> = {
  allow: '許可',
  ask: '確認',
  deny: '拒否',
};
export const TARGET_LABEL: Record<RuleTarget, string> = {
  shell: 'コマンド',
  fs_read: '読み取り',
  fs_write: '書き込み',
  filesystem: 'ファイルの読み書き',
  web_fetch: 'Webページの取得',
  web_search: 'Web検索',
  builtin: '標準の操作すべて',
  all: 'すべての操作',
};
export const FILE_LABEL: Record<RuleFileState, string> = {
  new: 'まだ取り込んでいない',
  same: '取り込み済み',
  changed: '取り込んだ後に変わった',
  gone: '元のファイルがない',
};

export const isTarget = (v: string): v is RuleTarget => Object.hasOwn(TARGET_LABEL, v);
export const isEffect = (v: string): v is RuleEffect => Object.hasOwn(EFFECT_LABEL, v);

export const NO_RULES: RuleSet = { rules: [], sources: [] };
export const RULES_MAX = 1000;
export const PATTERN_MAX = 500;
const PATTERNS_MAX = 200;

/** 画面で1つのルールを指す名前。「拒否 コマンド git push *」 */
export function ruleName({ effect, capability, match, exclude }: RuleBody): string {
  const what = match.length === 0 ? 'すべて' : match.join('、');
  const but = exclude.length === 0 ? '' : `（除く: ${exclude.join('、')}）`;
  return `${EFFECT_LABEL[effect]} ${TARGET_LABEL[capability]} ${what}${but}`;
}

/** 1行に1つ書いたパターン。空の行は数えない */
export const patternsOf = (text: string): string[] => [
  ...new Set(
    text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== ''),
  ),
];

/** 保存できない理由。なければnull */
export function ruleProblem({ match, exclude }: RuleBody): string | null {
  const all = [...match, ...exclude];
  if (all.length > PATTERNS_MAX) return `1つのルールのパターンは、${PATTERNS_MAX}個までです。`;
  if (all.some((p) => p.trim() === '')) return '空のパターンは使えません。';
  if (all.some((p) => /[\n\r\0]/.test(p))) return 'パターンは、1行に1つずつ入力してください。';
  if (all.some((p) => p.length > PATTERN_MAX)) return `パターンは、1つ${PATTERN_MAX}文字までです。`;
  return null;
}
