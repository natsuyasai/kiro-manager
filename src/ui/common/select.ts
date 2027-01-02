// どの作業を開くかの決まり。
import { HOME_NAME, homePlace, isHome } from '../../shared/places.ts';
import { isGoing } from '../../shared/plan.ts';
import { byState, isRunning, requestsIn, requestState } from '../../shared/requests.ts';
import type {
  Job,
  Place,
  Plan,
  ProjectView,
  RequestState,
  StepTalk,
  TaskView,
  Turn,
  View,
} from '../../shared/types.ts';

export const MAIN = 'main';
/** 開いているもの。作業か依頼かワークスペースの番号か、メインセッション */
export type Selected = string;

export const placeName = (t: TaskView, places: readonly Place[]): string =>
  (isHome(t.place) ? HOME_NAME : places.find((p) => p.id === t.place)?.name) ?? t.look?.name ?? '';
/** 作業の場所になる所。登録したワークスペースと、プロジェクトのフォルダ */
export const spots = (view: Pick<View, 'places' | 'projects'>): Place[] => [
  ...view.places,
  ...view.projects.map(homePlace),
];

export const turnsOf = (view: View, project: string): Turn[] =>
  view.turns.filter((t) => t.project === project);

/** 依頼と、その今の状態 */
export interface Request {
  job: Job;
  state: RequestState;
  /** 進行中か一時停止の計画 */
  plan: Plan | undefined;
}
export function requestRows(view: View, project: ProjectView): Request[] {
  const turns = turnsOf(view, project.id);
  const plans = view.plans.filter((p) => p.project === project.id);
  return requestsIn(project).map((job) => ({
    job,
    state: requestState(job, { tasks: view.tasks, plans }, turns),
    plan: plans.find((p) => p.job === job.id && isGoing(p)),
  }));
}
/** 終わっていない依頼。待たせているものが上 */
export const openRequests = (view: View, project: ProjectView): Request[] =>
  byState(requestRows(view, project).filter((r) => isRunning(r.state)));

/** 送り先に選べる依頼。マージ待ちにも、続きを頼める。今答えている依頼は、まだ何も始まっていなくても選べる */
export function sendTargets(view: View, project: ProjectView): Request[] {
  const all = requestRows(view, project);
  const answering = project.main === 'running' ? all.at(-1) : undefined;
  const told = new Set(turnsOf(view, project.id).map((t) => t.job));
  // まだ確認済みにしていない報告にも、続きを頼める
  return byState(
    all.filter(
      (r) => isRunning(r.state) || r.state === 'merge' || r === answering || told.has(r.job.id),
    ),
  );
}

export const visible = (t: TaskView): boolean => t.state !== 'dropped';
/** メインセッションが自分で書いた成果物の記録。作業ではない */
export const isOwn = (t: TaskView): boolean => t.own === true;

/** 詳細を出すもの。選んでいないか、もうなければ、プロジェクトの全体 */
export const openNow = (view: View, picked: Selected | null): Selected =>
  picked !== null &&
  (view.tasks.some((t) => t.id === picked && visible(t)) ||
    view.places.some((p) => p.id === picked) ||
    view.projects.some((p) => requestsIn(p).some((j) => j.id === picked)))
    ? picked
    : MAIN;

/** まだ依頼も作業もない。設定の手順を見せる。長い会話では初めの依頼が省かれるので、会話の中だけでは決めない */
export const settingUp = (view: View, project: ProjectView): boolean =>
  !project.started &&
  !view.msgs.some((m) => m.who === 'user' && m.to === 'main') &&
  !view.tasks.some(visible) &&
  turnsOf(view, project.id).length === 0;

export const turnOf = (view: View, project: string, now: Selected): Turn | undefined =>
  turnsOf(view, project).find((t) => (t.task ?? MAIN) === now);

/** 詳細の中の、依頼の場所 */
export const requestSpot = (job: string): string => `request-${job}`;

/** プロジェクト設定の中の、ワークスペースの場所 */
export const placeSpot = (place: string): string => `place-${place}`;

/** 会話に出せる段。動いている間はKiroから、終わった後は記録から */
export function stepsOf(view: View, task: TaskView): StepTalk[] {
  const live = task.talk?.steps ?? [];
  const kept = (task.flow?.run?.steps ?? []).filter(
    (s) =>
      live.every((l) => l.id !== s.id) &&
      view.msgs.some((m) => m.task === task.id && m.step === s.id),
  );
  return [
    ...kept.map(({ id, title, state }) => ({ id, title, state, text: '', marks: [] })),
    ...live,
  ];
}
