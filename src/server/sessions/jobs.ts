// 依頼の記録。利用者の文を依頼に割り当て、質問と完了の報告を、依頼ごとに持つ。
import { jobTitle } from '../../shared/names.ts';
import {
  agreementFor,
  finishesOf,
  isBlank,
  isOpenJob,
  questionsOf,
  requestsIn,
  requestState,
  REQUEST_LABEL,
  withNewQuestion,
  withQuestions,
} from '../../shared/requests.ts';
import type { Around } from '../../shared/requests.ts';
import { lastJob } from '../../shared/states.ts';
import type { Agreement, Finish, Job, Ops, Project, Question } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { cut } from '../common/text.ts';
import { now } from '../common/values.ts';
import type { Parts } from '../parts.ts';

const MAX_QUESTIONS = 12;
const MAX_AGREEMENTS = 20;
const MAX_RESULT = 400;
/** 引き継ぐ、終わった依頼の数 */
const MAX_OVER = 15;

interface JobChange {
  title?: string;
  over?: string | undefined;
  nudged?: boolean | undefined;
  result?: string;
  free?: boolean | undefined;
}

/** 利用者の文の行き先。looseなら、続きか新しい依頼かを、メインセッションが決める */
export interface Route {
  job: Job | null;
  how: 'new' | 'given' | 'loose';
}

export class Jobs {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  around(p: Project): Around {
    return { project: p, tasks: this.#core.tasksOf(p.id), plans: this.#parts.plans.all(p.id) };
  }

  find(p: Project, id: string | undefined): Job | undefined {
    return requestsIn(p).find((j) => j.id === id);
  }

  /** 終わっていない依頼。古い順 */
  open(p: Project): Job[] {
    const around = this.around(p);
    return requestsIn(p).filter((j) => isOpenJob(j.id, around));
  }

  /** undefinedを渡した項目は、記録から消す */
  set(project: string, id: string | undefined, change: JobChange): void {
    const p = this.#core.projectOf(project);
    const jobs = (p.jobs ?? []).map((j) => {
      if (j.id !== id) return j;
      const next: Job = { ...j, title: change.title ?? j.title };
      if (change.result !== undefined) next.result = cut(change.result, MAX_RESULT);
      if ('over' in change) {
        if (change.over === undefined) delete next.over;
        else next.over = change.over;
      }
      if ('nudged' in change) {
        if (change.nudged === undefined) delete next.nudged;
        else next.nudged = change.nudged;
      }
      if ('free' in change) {
        if (change.free === true) next.free = true;
        else delete next.free;
      }
      return next;
    });
    this.#core.setProject(p, { jobs });
  }

  /** 番号だけを先に決める。どの依頼か決まるまで、一覧には出さない */
  draft(text: string): Job {
    return { id: `k${this.#core.store.next('job')}`, title: jobTitle(text) };
  }

  add(p: Project, job: Job): Job {
    this.#core.setProject(p, { jobs: [...(p.jobs ?? []), job] });
    return job;
  }

  /** メインセッションが、その依頼の文を受け取ったところか、これから受け取る */
  #inHand(p: Project, job: string): boolean {
    return p.main === 'running' || p.inbox.some((t) => t.includes(`依頼 ${job}`));
  }

  /** 新しい依頼。まだ何も始まっていない前の依頼があれば、題名を付け直して使う */
  start(p: Project, title: string): Job {
    const last = lastJob(p);
    if (last === undefined || this.#inHand(p, last.id) || !isBlank(last, this.around(p)))
      return this.add(p, { ...this.draft(title), title });
    this.set(p.id, last.id, { title });
    return { ...last, title };
  }

  /** 送った文の行き先を決める */
  route(p: Project, { text, fresh = false, job, question }: Ops['say']): Route {
    const asked = questionsOf(p).find((q) => q.id !== undefined && q.id === question);
    const given = this.find(p, job ?? asked?.job);
    if (given !== undefined && !fresh) return { job: given, how: 'given' };
    if (fresh) return { job: this.start(p, jobTitle(text)), how: 'new' };
    if (this.open(p).length > 0 || p.main === 'running') return { job: null, how: 'loose' };
    return { job: this.start(p, jobTitle(text)), how: 'new' };
  }

  /** 続きが始まった依頼を、終わっていないことにする */
  reopen(project: string, job: string | undefined): void {
    this.set(project, job, { over: undefined, nudged: undefined });
    const p = this.#core.projectOf(project);
    const finishes = finishesOf(p);
    if (finishes.some((f) => f.job === job))
      this.#core.setProject(p, { finishes: finishes.filter((f) => f.job !== job) });
  }

  ask(
    p: Project,
    job: Job | undefined,
    question: Pick<Question, 'text' | 'options' | 'by'>,
  ): void {
    const id = `q${this.#core.store.next('question')}`;
    const q = { ...question, id, at: now(), ...(job === undefined ? {} : { job: job.id }) };
    this.#core.setProject(p, withQuestions(withNewQuestion(questionsOf(p), q, MAX_QUESTIONS)));
  }

  /**
   * 答えた質問を片づける。番号のない返事は、質問が1つだけの時に、その答えとみなす。
   * 送り先に別の依頼を選んだ文は、ほかの依頼の質問への答えにしない
   */
  answered(p: Project, id: string | undefined, job?: string): void {
    const all = questionsOf(p);
    const [first] = all;
    const mine = job === undefined || first?.job === undefined || first.job === job;
    const hit = id === undefined && this.#oneJob(all) && mine ? first : undefined;
    const rest = all.filter((q) => (id === undefined ? q !== hit : q.id !== id));
    if (rest.length !== all.length) this.#core.setProject(p, withQuestions(rest));
  }
  #oneJob(all: readonly Question[]): boolean {
    return all.every((q) => q.job === all[0]?.job);
  }

  /** 利用者の文を受けて、その依頼が先に進んだ。もう聞く必要のない質問を片づける */
  settled(p: Project, job: string, before: ReadonlySet<string>): void {
    const rest = questionsOf(p).filter((q) => q.job !== job || !before.has(q.id ?? ''));
    if (rest.length !== questionsOf(p).length) this.#core.setProject(p, withQuestions(rest));
  }

  /**
   * 終わった依頼か、中止した依頼の質問は、もう答えを待たない。
   * beforeを渡した時は、その中の質問だけを片づける。同じ応答で出した質問は残す
   */
  dropQuestions(p: Project, job: string | undefined, before?: ReadonlySet<string>): void {
    const all = questionsOf(p);
    const rest = all.filter(
      (q) => q.job !== job || (before !== undefined && !before.has(q.id ?? '')),
    );
    if (rest.length !== all.length) this.#core.setProject(p, withQuestions(rest));
  }

  finish(p: Project, job: Job | undefined, text: string): void {
    const id = job?.id ?? '';
    const finishes = [...finishesOf(p).filter((f) => f.job !== id), { job: id, text, at: now() }];
    this.#core.setProject(p, { finishes });
    this.set(p.id, id, { over: now(), nudged: undefined, result: text });
  }

  /** 完了の報告を確認済みにし、報告の文を会話に残す */
  acknowledge(p: Project, f: Finish): void {
    const title = this.find(p, f.job)?.title;
    const name = title === undefined ? '依頼' : `依頼「${title}」`;
    this.#core.log(p.id, 'manager', 'main', `${name}の完了を確認済みにしました: ${f.text}`, {
      asked: f.at,
      ...(f.job === '' ? {} : { job: f.job }),
    });
    this.#core.setProject(p, { finishes: finishesOf(p).filter((x) => x !== f) });
    this.#parts.lead.settle(p.id, f.job);
  }

  keepGoing({ project, job }: Ops['keepGoing']): void {
    const p = this.#core.projectOf(project);
    const f = finishesOf(p).find((x) => x.job === job);
    if (f !== undefined) this.acknowledge(p, f);
  }

  /** 次の文を送ったら、読むだけでよい報告は確認済みにする。マージが残る依頼のカードは、そのまま出しておく */
  readOn(p: Project): void {
    const waits = new Set(
      this.#core.tasksOf(p.id).flatMap((t) => (t.state === 'ready' ? [t.job] : [])),
    );
    for (const f of finishesOf(p)) if (!waits.has(f.job)) this.acknowledge(p, f);
  }

  agreement(project: string, job: string | undefined): Agreement | null {
    const { plans } = this.#parts;
    return agreementFor(
      this.#core.projectOf(project),
      job,
      (id) => plans.goingOf(project, id) !== undefined,
    );
  }

  /** 引き継ぐ共通仕様。終わっていない依頼のものと、最後に決めたもの */
  agreements(p: Project): Agreement[] {
    const around = this.around(p);
    const older = (p.agreements ?? []).filter(
      (a) => a.job !== undefined && isOpenJob(a.job, around),
    );
    return p.agreement === null ? older : [p.agreement, ...older];
  }

  agreed(p: Project, agreement: Agreement): void {
    const older = p.agreement === null ? [] : [p.agreement];
    const agreements = [...older, ...(p.agreements ?? [])].slice(0, MAX_AGREEMENTS);
    this.#core.setProject(p, { agreement, agreements });
  }

  /** メインセッションに渡す、今の依頼の一覧 */
  outline(p: Project): string {
    const around = this.around(p);
    const turns = this.#parts.overview.turnsOf(p);
    return this.open(p)
      .map((j) => `- ${j.id}「${j.title}」: ${REQUEST_LABEL[requestState(j, around, turns)]}`)
      .join('\n');
  }

  /** 終わった依頼の結果。新しいものから数えて、古い順に並べる */
  past(p: Project): string {
    return requestsIn(p)
      .filter((j) => j.over !== undefined && j.result !== undefined)
      .slice(-MAX_OVER)
      .map((j) => `- 「${j.title}」: ${(j.result ?? '').replaceAll('\n', ' ')}`)
      .join('\n');
  }

  /** 2.12までの記録の、1つだけの完了の報告を、依頼ごとの形に移す */
  migrate(): void {
    for (const p of this.#core.store.all('project')) {
      if (p.finish === null) continue;
      const job = this.find(p, lastJob(p)?.id);
      const old = { job: job?.id ?? '', text: p.finish, at: p.mainAt ?? p.at };
      this.#core.setProject(p, { finish: null, finishes: [...finishesOf(p), old] });
    }
  }
}
