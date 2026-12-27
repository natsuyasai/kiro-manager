// どの作業を開くかの決まり。
import type { Place, TaskView, Turn, View } from '../../shared/types.ts';

export const MAIN = 'main';
/** 開いているもの。作業の番号か、メインセッション */
export type Selected = string;

export const placeName = (t: TaskView, places: readonly Place[]): string =>
  places.find((p) => p.id === t.place)?.name ?? t.look?.name ?? '';

export const turnsOf = (view: View, project: string): Turn[] =>
  view.turns.filter((t) => t.project === project);

export const visible = (t: TaskView): boolean => t.state !== 'dropped';

/** 詳細を出すもの。選んでいないか、もうなければ、プロジェクトの全体 */
export const openNow = (view: View, picked: Selected | null): Selected =>
  view.tasks.some((t) => t.id === picked && visible(t)) && picked !== null ? picked : MAIN;

export const turnOf = (view: View, project: string, now: Selected): Turn | undefined =>
  turnsOf(view, project).find((t) => (t.task ?? MAIN) === now);
