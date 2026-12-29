// 右の一覧に並べるもの。依頼1つか、依頼に入らない作業1つを1件にして、状態ごとにまとめる。
import { foldName } from '../../shared/names.ts';
import { stepsOver } from '../../shared/plan.ts';
import { byState, requestState } from '../../shared/requests.ts';
import { needsUser } from '../../shared/states.ts';
import type {
  Job,
  Plan,
  ProjectView,
  RequestState,
  TaskView,
  Turn,
  View,
} from '../../shared/types.ts';
import { placeName, requestRows, turnsOf, visible } from './select.ts';

export interface Work {
  id: string;
  /** 依頼。メインセッションを通さない作業と、依頼の記録がない作業では、undefined */
  job: Job | undefined;
  title: string;
  state: RequestState;
  /** 進行中か一時停止の計画 */
  plan: Plan | undefined;
  /** 古い順 */
  tasks: readonly TaskView[];
  /** この依頼で待っている確認と、まだ見ていない完了の報告 */
  turns: readonly Turn[];
  /** 状態が最後に変わった時刻。分からなければ空 */
  at: string;
}

export type WorkGroup = 'you' | 'run' | 'merge' | 'done';
export const WORK_GROUPS: readonly WorkGroup[] = ['you', 'run', 'merge', 'done'];
export const GROUP_LABEL: Record<WorkGroup, string> = {
  you: '確認が必要',
  run: '進行中',
  merge: 'マージ待ち',
  done: '完了',
};
const GROUP_OF: Record<RequestState, WorkGroup> = {
  you: 'you',
  paused: 'you',
  run: 'run',
  wait: 'run',
  merge: 'merge',
  done: 'done',
  talk: 'done',
};
const newest = (times: readonly string[]): string =>
  times.reduce((a, b) => (Date.parse(b) > (Date.parse(a) || 0) ? b : a), '');

/** 依頼に入らない作業。1つで1件にする */
export function single(task: TaskView, turns: readonly Turn[]): Work {
  const job = { id: task.id, title: task.title };
  const mine = turns.filter((t) => t.task === task.id);
  const waits = task.asking || (needsUser(task) && task.state !== 'ready');
  return {
    id: task.id,
    job: undefined,
    title: task.title,
    state: waits ? 'you' : requestState(job, { tasks: [{ ...task, job: job.id }], plans: [] }, []),
    plan: undefined,
    tasks: [task],
    turns: mine,
    at: task.since,
  };
}

/** 計画の承認や質問など、依頼そのもののカード。作業の確認は、作業の行に出るので、2度は出さない */
const ofRequest = (t: Turn): boolean => t.task === null;

/** 一覧に出すもの。会話だけの依頼は出さない */
export function worksOf(view: View, project: ProjectView): Work[] {
  const tasks = view.tasks.filter((t) => t.project === project.id && visible(t));
  const turns = turnsOf(view, project.id);
  const requests = requestRows(view, project);
  const known = new Set(requests.map((r) => r.job.id));
  const asked = requests
    .map((r): Work => {
      const mine = tasks.filter((t) => t.job === r.job.id);
      const told = turns.filter((t) => t.job === r.job.id && ofRequest(t));
      const times = [r.job.over, r.plan?.since, ...mine.map((t) => t.since)];
      return {
        id: r.job.id,
        ...r,
        title: r.job.title,
        tasks: mine,
        turns: told,
        at: newest(times.filter((x) => x !== undefined)),
      };
    })
    // 作業をすべて中止した依頼は、完了に見せない
    .filter(
      (w) =>
        w.state !== 'talk' &&
        (w.state !== 'done' || w.tasks.length > 0 || w.job?.over !== undefined),
    );
  const rest = tasks.filter((t) => !known.has(t.job ?? '')).map((t) => single(t, turns));
  return [...asked, ...rest];
}

/** 状態ごとに分ける。終わったものは新しい順、ほかは始めた順のままにして、行が動き回らないようにする */
export function grouped(works: readonly Work[]): Record<WorkGroup, Work[]> {
  const of = (g: WorkGroup): Work[] => byState(works.filter((w) => GROUP_OF[w.state] === g));
  const done = of('done').toSorted((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  return { you: of('you'), run: of('run'), merge: of('merge'), done };
}

/** 検索の言葉に合うもの。依頼の題名、作業の題名、ワークスペースの名前から探す */
export function sought(works: readonly Work[], find: string, view: View): Work[] {
  const word = foldName(find.trim());
  const hit = (name: string): boolean => foldName(name).includes(word);
  return works.filter(
    (w) => hit(w.title) || w.tasks.some((t) => hit(t.title) || hit(placeName(t, view.places))),
  );
}

/** 進み具合の輪に使う数。計画がある時だけ、手順の数から出す。割合は作らない */
export const progressOf = (w: Work, view: View): { all: number; over: number } | null =>
  w.plan === undefined ? null : stepsOver(w.plan, view.tasks);

/** 右の一覧に出ている依頼か */
export const detailed = (view: View, project: ProjectView, job: string): boolean =>
  worksOf(view, project).some((w) => w.job?.id === job);

/** 変わったファイルとテスト。「変更 2ファイル・テスト合格」 */
export function factsOf(tasks: readonly TaskView[]): string {
  const files = tasks.reduce(
    (n, t) => n + (t.check?.files.filter((f) => !f.undone).length ?? 0),
    0,
  );
  const tests = tasks.flatMap((t) => (t.check?.test ? [t.check.test.ok] : []));
  return [
    ...(files > 0 ? [`変更 ${files}ファイル`] : []),
    ...(tests.length > 0 ? [`テスト${tests.every(Boolean) ? '合格' : '不合格'}`] : []),
  ].join('・');
}
