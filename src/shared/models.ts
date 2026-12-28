// モデルとエフォートの選び方。画面の選択肢と、アプリの確かめ方で、同じ決まりを使う。
import type { KiroPick, KiroUse, ModelItem } from './types.ts';

/** 何も選ばず、Kiroの設定に従う */
export const NO_PICK: KiroPick = { model: '', effort: '' };

/** 選べない理由。itemsは、Kiroから受け取った一覧。まだなければnull */
export function pickProblem(
  { model, effort }: KiroPick,
  items: readonly ModelItem[] | null,
): string | null {
  if (model === '') {
    return effort === '' ? null : 'エフォートだけでは使えません。先にモデルを選んでください。';
  }
  if (items === null) return 'モデルの一覧を読み込んでから選んでください。';
  const item = items.find((m) => m.id === model);
  if (item === undefined) return `選んだモデル「${model}」は、今のKiroの一覧にありません。`;
  if (effort === '' || item.levels.includes(effort)) return null;
  return `エフォート「${effort}」は、${item.name}では使えません。`;
}

/** 選択肢に出す名前 */
export const modelLabel = ({ name, rate }: ModelItem): string =>
  rate === null ? name : `${name}（クレジット ${rate}倍）`;

export const usageText = ({ name, effort }: KiroUse): string =>
  effort === '' ? name : `${name}（エフォート: ${effort}）`;

/** 前の応答で使ったものと、次の応答で使うものが違う時の知らせ */
export function changeAhead(
  used: KiroUse,
  { model, effort }: KiroPick,
  items: readonly ModelItem[] | null,
): string | null {
  if (model === '' || pickProblem({ model, effort }, items ?? []) !== null) return null;
  if (model !== used.model) {
    const name = items?.find((m) => m.id === model)?.name ?? model;
    return `次の応答から、${name}に変わります。`;
  }
  return effort === '' || effort === used.effort
    ? null
    : `次の応答から、エフォートが ${effort} に変わります。`;
}
