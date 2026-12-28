// どの作業を開くかの決まり。
import type { Place, ProjectView, TaskView, Turn, View } from '../../shared/types.ts';

export const MAIN = 'main';
/** 開いているもの。作業かワークスペースの番号か、メインセッション */
export type Selected = string;

export const placeName = (t: TaskView, places: readonly Place[]): string =>
  places.find((p) => p.id === t.place)?.name ?? t.look?.name ?? '';

export const turnsOf = (view: View, project: string): Turn[] =>
  view.turns.filter((t) => t.project === project);

export const visible = (t: TaskView): boolean => t.state !== 'dropped';
/** メインセッションが自分で書いた成果物の記録。作業ではない */
export const isOwn = (t: TaskView): boolean => t.own === true;

/** 詳細を出すもの。選んでいないか、もうなければ、プロジェクトの全体 */
export const openNow = (view: View, picked: Selected | null): Selected =>
  picked !== null &&
  (view.tasks.some((t) => t.id === picked && visible(t)) ||
    view.places.some((p) => p.id === picked))
    ? picked
    : MAIN;

/** まだ依頼も作業もない。設定の手順を見せる */
export const settingUp = (view: View, project: ProjectView): boolean =>
  !view.msgs.some((m) => m.who === 'user' && m.to === 'main') &&
  !view.tasks.some(visible) &&
  turnsOf(view, project.id).length === 0;

export const turnOf = (view: View, project: string, now: Selected): Turn | undefined =>
  turnsOf(view, project).find((t) => (t.task ?? MAIN) === now);
