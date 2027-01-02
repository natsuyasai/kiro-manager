// モデルとエフォートの選び方。画面の選択肢と、アプリの確かめ方で、同じ決まりを使う。
import { FIRST_TOOL, TOOLS } from './tools.ts';
import type { ToolId } from './tools.ts';
import type { KiroPick, KiroUse, ModelItem } from './types.ts';

/** 何も選んでいない。既定を使う */
export const NO_PICK: KiroPick = { model: '', effort: '' };
/** モデルの代わりに選ぶ、「Kiroの設定に従う」 */
export const FOLLOW = '@kiro';
export const followText = (tool: ToolId): string => `${TOOLS[tool].name}の設定に従う`;
/** 依頼ごとに、Kiroがモデルを選ぶ。Kiroの一覧での番号 */
export const AUTO = 'auto';
/** 初めの既定。Autoの間はエフォートを使わないが、ほかのモデルを選んだ時のために持っておく */
export const FIRST_PICK: KiroPick = { model: AUTO, effort: 'medium' };

/** Kiroのエフォート。低い順 */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const EFFORT_TEXT: Record<string, string> = {
  low: 'low（低）',
  medium: 'medium（中）',
  high: 'high（高）',
  xhigh: 'xhigh（さらに高）',
  max: 'max（最大）',
};
export const effortLabel = (effort: string): string => EFFORT_TEXT[effort] ?? effort;

type Items = readonly ModelItem[] | null;
const itemOf = (id: string, items: Items): ModelItem | undefined => items?.find((m) => m.id === id);
const rank = (effort: string): number => EFFORTS.findIndex((e) => e === effort);

/**
 * 既定のエフォートを、モデルにあるものに合わせる。なければ、それより低い中でいちばん高いもの。
 * それもなければ、いちばん低いもの。黙って高くしない。並びの分からない値なら、指定しない
 */
export function fitEffort(effort: string, { levels }: ModelItem): string {
  if (levels.includes(effort)) return effort;
  const want = rank(effort);
  const known = EFFORTS.filter((e) => levels.includes(e));
  if (want === -1) return '';
  return known.findLast((e) => rank(e) < want) ?? known[0] ?? '';
}

/** 既定を選ぶ前の、Kiro以外のツールの既定。そのツールの設定に従う */
export const OWN_PICK: KiroPick = { model: FOLLOW, effort: '' };

/** そのツールの既定。ツールごとに、アプリ設定で選ぶ。選ぶまでは、KiroはAuto、ほかのツールは、そのツールの設定に従う */
export const standardFor = (
  tool: ToolId,
  { pick, claudePick }: { pick: KiroPick; claudePick?: KiroPick },
): KiroPick => (tool === FIRST_TOOL ? pick : (claudePick ?? OWN_PICK));

/** 実際にツールへ指定するもの。モデルが空なら、何も指定しない */
export function resolvePick(pick: KiroPick, standard: KiroPick, items: Items): KiroPick {
  const own = pick.model !== '';
  const model = own ? pick.model : standard.model;
  if (model === FOLLOW) return NO_PICK;
  const item = itemOf(model, items);
  // 既定のAutoは、管理者が外していることがある。その時は、Kiroの側の既定に任せる
  if (!own && model === AUTO && item === undefined) return NO_PICK;
  if (own && pick.effort !== '') return pick;
  return { model, effort: item === undefined ? '' : fitEffort(standard.effort, item) };
}

/** モデルが既定に従っている間に、エフォートだけは選べない理由。ほかの訳は、欄の中に出るので空にする */
export function effortLocked(pick: KiroPick, standard: KiroPick, items: Items): string {
  if (items === null) return 'モデルの一覧を読み込むと選べます。';
  if (pick.model !== '') return '';
  return (itemOf(standard.model, items)?.levels.length ?? 0) > 0
    ? 'エフォートを変える時は、先にモデルを選びます。'
    : '';
}

/** 選べない理由。itemsは、Kiroから受け取った一覧。まだなければnull */
export function pickProblem({ model, effort }: KiroPick, items: Items): string | null {
  if (model === '' || model === FOLLOW) {
    return effort === '' ? null : 'エフォートだけでは使えません。先にモデルを選んでください。';
  }
  if (items === null) return 'モデルの一覧を読み込んでから選んでください。';
  const item = itemOf(model, items);
  if (item === undefined) return `選んだモデル「${model}」は、今の一覧にありません。`;
  if (effort === '' || item.levels.includes(effort)) return null;
  return `エフォート「${effort}」は、${item.name}では使えません。`;
}

/**
 * 既定にできない理由。エフォートは、モデルになくても持っておける。
 * Kiro以外のツールでは、エフォートを空にして、モデルの標準に任せることもできる
 */
export function standardProblem(
  { model, effort }: KiroPick,
  items: Items,
  tool: ToolId = FIRST_TOOL,
): string | null {
  const known = EFFORTS.some((e) => e === effort) || (tool !== FIRST_TOOL && effort === '');
  if (!known && items?.some((m) => m.levels.includes(effort)) !== true) {
    return `エフォート「${effort}」は、既定にできません。`;
  }
  if (model === '') return '既定のモデルを選んでください。';
  if (tool !== FIRST_TOOL && model === AUTO) return 'Autoは、Kiroだけで使えます。';
  return model === AUTO ? null : pickProblem({ model, effort: '' }, items);
}

/** 選択肢に出す名前 */
export const modelLabel = ({ name, rate }: ModelItem): string =>
  rate === null ? name : `${name}（クレジット ${rate}倍）`;

/** 番号から、短い名前にする */
export const modelName = (model: string, items: Items, tool: ToolId = FIRST_TOOL): string =>
  model === FOLLOW
    ? followText(tool)
    : (itemOf(model, items)?.name ?? (model === AUTO ? 'Auto' : model));

export const usageText = ({ name, effort }: KiroUse): string =>
  effort === '' ? name : `${name}（エフォート: ${effort}）`;

/** 前の応答で使ったものと、次の応答で使うものが違う時の知らせ */
export function changeAhead(
  used: KiroUse,
  pick: KiroPick,
  standard: KiroPick,
  items: Items,
): string | null {
  const { model, effort } = resolvePick(pick, standard, items);
  if (model === '' || pickProblem({ model, effort }, items ?? []) !== null) return null;
  if (model !== used.model) return `次の応答から、${modelName(model, items)}に変わります。`;
  return effort === '' || effort === used.effort
    ? null
    : `次の応答から、エフォートが ${effort} に変わります。`;
}
