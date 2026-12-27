// どの作業を開くかの決まり。
import type { Place, ProjectView, TaskView, Turn, View } from '../shared/types.ts';

export const MAIN = 'main';
/** 開いているもの。作業の番号か、メインセッション */
export type Selected = string;

export const mainNeeds = (p: ProjectView, view: View): boolean =>
  p.main === 'stopped' ||
  p.question !== null ||
  p.finish !== null ||
  view.asks.some((a) => a.actor === `main-${p.id}`);

export const placeName = (t: TaskView, places: readonly Place[]): string =>
  places.find((p) => p.id === t.place)?.name ?? t.look?.name ?? '';

export const turnsOf = (view: View, project: string): Turn[] =>
  view.turns.filter((t) => t.project === project);

export const visible = (t: TaskView): boolean => t.state !== 'dropped';

/** 自分で選んでいなければ、いちばん長く待っているものを開く。なければ動いている作業、それもなければメインセッション */
export function openNow(view: View, project: string, picked: Selected | null): Selected {
  if (picked === MAIN) return MAIN;
  if (picked !== null && view.tasks.some((t) => t.id === picked && visible(t))) return picked;
  const [turn] = turnsOf(view, project);
  if (turn !== undefined) return turn.task ?? MAIN;
  const live = view.tasks.find(
    (t) => t.state === 'running' || t.state === 'preparing' || t.checking,
  );
  return live?.id ?? MAIN;
}

/** 利用者の番のうち、開いているもの以外で次に見るもの */
export const nextTurn = (view: View, project: string, now: Selected): Turn | undefined =>
  turnsOf(view, project).find((t) => (t.task ?? MAIN) !== now);
