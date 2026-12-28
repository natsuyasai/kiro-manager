// 依頼についての決まり。計画、質問、完了の報告は、依頼ごとに独立している。画面とこのアプリで同じものを使う。
import { isGoing } from './plan.ts';
import { isLive, isOpen, withMain } from './states.ts';
import type { Finish, Job, Plan, Project, Question, Task, Turn } from './types.ts';

/** 出ている質問。古い順 */
export const questionsOf = (p: Pick<Project, 'question' | 'more'>): Question[] =>
  p.question === null ? [] : [p.question, ...(p.more ?? [])];

/** 記録に入れる形。前の版でも、いちばん古い質問は読める */
export const withQuestions = (all: readonly Question[]): Pick<Project, 'question' | 'more'> => ({
  question: all[0] ?? null,
  more: all.slice(1),
});

/** 今、答えてほしい質問。1つの依頼につき、いちばん古い1つ */
export const askedNow = (p: Pick<Project, 'question' | 'more'>): Question[] => {
  const all = questionsOf(p);
  return all.filter((q, i) => all.findIndex((x) => x.job === q.job) === i);
};

export const finishesOf = (p: Pick<Project, 'finishes'>): Finish[] => p.finishes ?? [];

type Work = Pick<Task, 'state' | 'job' | 'checking'> & Pick<Partial<Task>, 'led' | 'next' | 'own'>;

export interface Around {
  project: Pick<Project, 'jobs' | 'question' | 'more' | 'finishes'>;
  tasks: readonly Work[];
  plans: readonly Pick<Plan, 'job' | 'state'>[];
}

const unfinished = (t: Work): boolean =>
  isOpen(t.state) || t.state === 'proposed' || t.state === 'queued';

/** まだ終わっていない依頼か。マージ待ちが残っていれば、続きを頼めるように含める */
export function isOpenJob(job: string, { project, tasks, plans }: Around): boolean {
  return (
    tasks.some((t) => t.job === job && unfinished(t)) ||
    plans.some((x) => x.job === job && (x.state === 'proposed' || isGoing(x))) ||
    questionsOf(project).some((q) => q.job === job) ||
    finishesOf(project).some((f) => f.job === job)
  );
}

/** まだ何も始まっていない依頼か。題名を付け直して、次の文で使ってよい */
export const isBlank = (job: Job, { project, tasks, plans }: Around): boolean =>
  job.over === undefined &&
  !tasks.some((t) => t.job === job.id) &&
  !plans.some((x) => x.job === job.id) &&
  !questionsOf(project).some((q) => q.job === job.id) &&
  !finishesOf(project).some((f) => f.job === job.id);

/** メインセッションに送った依頼。直接始めたセッションは含めない */
export const requestsIn = (p: Pick<Project, 'jobs'>): Job[] =>
  (p.jobs ?? []).filter((j) => j.direct !== true);

export type RequestState = 'you' | 'paused' | 'run' | 'wait' | 'merge' | 'done' | 'talk';

export const REQUEST_LABEL: Record<RequestState, string> = {
  you: '要確認',
  paused: '一時停止',
  run: '進行中',
  wait: '順番待ち',
  merge: 'マージ待ち',
  done: '完了',
  talk: '会話だけ',
};

/** 依頼が今どうなっているか。利用者の番、停止、進行中、終わった後の順に見る */
export function requestState(
  job: Job,
  { tasks, plans }: Pick<Around, 'tasks' | 'plans'>,
  turns: readonly Pick<Turn, 'job' | 'kind'>[],
): RequestState {
  const mine = tasks.filter((t) => t.job === job.id);
  const going = plans.find((p) => p.job === job.id && isGoing(p));
  if (going?.state === 'paused') return 'paused';
  if (turns.some((t) => t.job === job.id)) return 'you';
  if (mine.some((t) => isLive(t.state) || t.checking || (withMain(t) && t.next === undefined)))
    return 'run';
  if (mine.some((t) => t.state === 'queued' || t.next !== undefined)) return 'wait';
  if (going !== undefined) return 'run';
  if (mine.some((t) => t.state === 'ready')) return 'merge';
  return job.over !== undefined || mine.length > 0 ? 'done' : 'talk';
}

/** 一覧に並べる順。待たせているものを上にする */
const ORDER: readonly RequestState[] = ['you', 'paused', 'run', 'wait', 'merge', 'done', 'talk'];
export const byState = <T extends { state: RequestState }>(all: readonly T[]): T[] =>
  all.toSorted((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));

/** 終わっていない依頼か。一覧で、たたまずに見せる */
export const isRunning = (state: RequestState): boolean =>
  state !== 'done' && state !== 'talk' && state !== 'merge';

/** 今の依頼に使う共通仕様。進行中の別の依頼で決めたものは、混ぜない */
export function agreementFor(
  p: Pick<Project, 'agreement' | 'agreements'>,
  job: string | undefined,
  isGoingJob: (job: string) => boolean,
): Project['agreement'] {
  const all = [...(p.agreement === null ? [] : [p.agreement]), ...(p.agreements ?? [])];
  return (
    all.find((a) => a.job !== undefined && a.job === job) ??
    all.find((a) => a.job === undefined || !isGoingJob(a.job)) ??
    null
  );
}
