// 任されたメインセッションの操作。利用者が承認した計画の中だけを通し、ほかは断るか、利用者のカードにする。
// メインセッションはファイルや報告を読むので、その文は信用しない。ここの決まりは、すべてコードで守る。
import { MAX_SCOUTS } from '../../shared/plan.ts';
import { isHome } from '../../shared/places.ts';
import { finishesOf, isBlank, questionsOf, requestsIn } from '../../shared/requests.ts';
import { isLive, isOpen, needsUser } from '../../shared/states.ts';
import type { Job, Plan, LeadStep, Project, Task } from '../../shared/types.ts';
import { trustOf } from '../../shared/trust.ts';
import type { Core } from '../common/core.ts';
import { Bad } from '../common/errors.ts';
import type { Action } from '../agents/blocks.ts';
import { forTool, LIMIT, now } from '../common/values.ts';
import { nudge, planNow } from '../agents/lead-prompts.ts';
import type { Parts } from '../parts.ts';
import type { Talk } from './main.ts';

type Act<T extends Action['type']> = Extract<Action, { type: T }>;

/** 断られたことを、続けてすぐに返す回数。超えたら、次に動く時まで伝えない */
const MAX_REFUSALS = 2;
/** 計画のない間に、利用者の文なしで続けて応答できる回数 */
const MAX_SOLO = 12;
/** 自動承認の範囲で、利用者の指示1回につき、メインセッションが足せる計画と作業の数。依頼ごとに数える */
const MAX_EXTRA = 5;

/** 上限に届いた時の質問の答え */
const GO_ON = '続ける';
/** 上限に届いた時に、アプリが出す確認。画面の文と、ツールに渡す時の文 */
const SOLO_ASK = `あなたの返事なしで続けて進められる回数（${MAX_SOLO}回）に届きました。続けますか？`;
const SOLO_TOLD = `利用者の返事なしで続けて進められる回数（${MAX_SOLO}回）に届いたため、アプリが、続けるかを利用者に確認しました。`;
/** 利用者の答えに入った確認の文を、ツールに渡す形にする。ツールに渡す文では、「あなた」はツールのこと */
export const soloAskForTool = (text: string): string => text.replaceAll(SOLO_ASK, SOLO_TOLD);

const STUCK = 'メインセッションが、次に進める方法を決められませんでした';

const NOT_NOW =
  'この操作は、利用者がその依頼の停止、再開、中止を頼んだ時だけ使えます。今は、利用者の新しい文がありません。';

/** 依頼を進める操作ではないもの */
const ASIDE: ReadonlySet<Action['type']> = new Set(['request', 'remember', 'forget']);

/** 計画の前にすること。利用者の指示に答えていれば、次に出す計画も、その指示のもの */
const LEADS_TO_PLAN: ReadonlySet<Action['type']> = new Set(['start', 'ask_user']);

const names = (tasks: readonly Task[]): string => tasks.map((t) => `「${t.title}」`).join('');

export class Lead {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly #refusals = new Map<string, number>();
  /** 承認を待たずに足した、計画と作業の数。依頼で引く */
  readonly #extras = new Map<string, number>();
  /** 自分からは進めないプロジェクトと、その訳 */
  readonly #calm = new Map<string, 'stop' | 'restart'>();
  /** 自分から進めないことを、もう会話に残したプロジェクト。利用者が次に何かをするまで、繰り返さない */
  readonly #calmTold = new Set<string>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
    // 利用者がカードで答えた時も、文を書いた時と同じに数え直す
    this.#core.onChose.push((project, job) => this.heard(this.#core.projectOf(project), job));
    this.#core.onSettle.push(() => {
      for (const p of this.#core.store.all('project', (x) => !x.hidden)) this.#keepMoving(p);
    });
  }

  /** 計画で進めるプロジェクトか。1つずつ確認するに変えても、進行中の計画は最後まで進める */
  leads(p: Project): boolean {
    return p.pace !== 'each' || this.#parts.plans.going(p.id).length > 0;
  }

  /** すべて停止したか、起動し直した。利用者が次に何かをするまで、自分からは進めない */
  calm(project: string, by: 'stop' | 'restart' = 'stop'): void {
    this.#calm.set(project, by);
    this.#calmTold.delete(project);
  }

  calmed(project: string): boolean {
    return this.#calm.has(project);
  }

  /** 利用者が書いたら、数え直す。どの依頼のことか分からなければ、すべての依頼を数え直す */
  heard(p: Project, job?: string): void {
    this.#refusals.delete(p.id);
    this.#calm.delete(p.id);
    this.#calmTold.delete(p.id);
    this.#core.setProject(p, { solo: 0 });
    for (const j of requestsIn(p))
      if (job === undefined || j.id === job) this.#extras.delete(`${p.id} ${j.id}`);
    for (const j of requestsIn(p))
      if (j.nudged === true && (job === undefined || j.id === job))
        this.#parts.jobs.set(p.id, j.id, { nudged: undefined });
  }

  /** できないことをメインセッションに返す。繰り返す時は、起こさずにためておく */
  refuse(
    p: Project,
    text: string,
    shown: string,
    about: { quiet?: boolean; job?: string | undefined } = {},
  ): void {
    const n = (this.#refusals.get(p.id) ?? 0) + 1;
    this.#refusals.set(p.id, n);
    this.#parts.main.inform(p.id, text, shown, n > MAX_REFUSALS, about);
  }

  #active(p: Project, job: string | undefined): Plan | undefined {
    const plan = this.#parts.plans.goingOf(p.id, job);
    return plan?.state === 'active' ? plan : undefined;
  }

  /** 利用者を待たずにKiroを1回動かす。上限に届いていれば、動かさずに、その依頼だけを一時停止する */
  #spend(p: Project, job: string | undefined): boolean {
    // 起こした後で、利用者がその依頼を止めた
    if (job !== undefined && this.#parts.plans.rests(p.id, job)) return false;
    const plan = this.#active(p, job);
    if (plan === undefined) {
      const solo = (p.solo ?? 0) + 1;
      if (solo <= MAX_SOLO) {
        this.#core.setProject(p, { solo });
        return true;
      }
      // 1回だけ聞く。答えると数え直すので、待たせていた分も渡る
      if (solo === MAX_SOLO + 1) {
        this.#core.setProject(p, { solo });
        this.#parts.jobs.ask(p, this.#parts.jobs.find(p, job), {
          text: SOLO_ASK,
          options: [GO_ON],
          by: 'app',
        });
      }
      return false;
    }
    if (plan.used < plan.max) {
      this.#parts.plans.set(plan, { used: plan.used + 1 });
      return true;
    }
    this.#parts.plans.pause(plan, 'limit', LIMIT);
    return false;
  }

  /** メインセッションを動かしてよいか。利用者の文があれば、いつでもよい。なければ、起こした依頼の分から引く */
  mayThink(p: Project, asked: boolean, causes: ReadonlySet<string>): boolean {
    // すべて停止した後は、その前に届いた文や報告でも動かさない。利用者が次に何かをした時に、まとめて渡す
    if (this.#calm.has(p.id)) return false;
    if (asked || !this.leads(p)) return true;
    if (causes.size === 0) return this.#spend(p, undefined);
    return [...causes].map((job) => this.#spend(p, job)).includes(true);
  }

  /** Kiroが途中で終了した作業を、利用者に聞かずに再開してよいか。続けて2回はしない */
  mayRetry(t: Task): boolean {
    if (t.led !== true || t.retried === true) return false;
    return this.#spend(this.#core.projectOf(t.project), t.job);
  }

  /** 応答の中で分けた新しい依頼を、先に記録する。ほかの操作は、その名前で依頼を指せる */
  declare(p: Project, actions: readonly Action[], talk: Talk): void {
    const { jobs } = this.#parts;
    const used = new Set(actions.flatMap((a) => ('request' in a ? [a.request] : [])));
    // 番号を書かなかった操作がある時、それは送った時の依頼のもの。空でも、ほかに使わない
    const bare = actions.some(
      (a) => 'request' in a && a.request === null && !(a.type === 'start' && a.step !== null),
    );
    for (const a of actions) {
      if (a.type !== 'request') continue;
      const { job, draft } = talk;
      // 送った時に作った、まだ空の依頼があれば、それを使う
      const blank =
        talk.names.size === 0 &&
        talk.asked &&
        !bare &&
        job !== undefined &&
        !used.has(job.id) &&
        isBlank(job, jobs.around(p));
      const made = blank
        ? { ...job, title: a.title }
        : draft !== null && !talk.names.has(draft.id)
          ? jobs.add(p, { ...draft, title: a.title })
          : jobs.add(p, { ...jobs.draft(a.title), title: a.title });
      if (blank) jobs.set(p.id, job.id, { title: a.title });
      if (talk.asked) jobs.set(p.id, made.id, { free: true });
      talk.names.set(a.name, made);
      talk.names.set(made.id, made);
      if (draft !== null && made.id === draft.id) talk.job = made;
      this.#parts.main.inform(p.id, `新しい依頼「${a.title}」の番号は ${made.id} です。`, '', true);
      if (jobs.open(p).some((j) => j.id !== made.id))
        this.#core.log(p.id, 'manager', 'main', `新しい依頼「${a.title}」として進めます。`, {
          job: made.id,
        });
    }
  }

  /** 操作が、どの依頼のものか。番号がなければ、作業か手順の依頼、それもなければ、この応答の依頼 */
  #jobOf(p: Project, a: Action, talk: Talk): Job | undefined {
    const { jobs, plans } = this.#parts;
    if ('request' in a && a.request !== null)
      return talk.names.get(a.request) ?? jobs.find(p, a.request);
    if (a.type === 'send' || a.type === 'accept')
      return jobs.find(p, this.#core.taskOf(a.task).job);
    if (a.type === 'start' && a.step !== null) {
      const plan = plans.going(p.id).find((x) => x.steps.some((s) => s.id === a.step));
      if (plan !== undefined) return jobs.find(p, plan.job);
    }
    return talk.job;
  }

  /** この応答の操作が、どの依頼のことか */
  touched(p: Project, actions: readonly Action[], talk: Talk): string[] {
    return actions.flatMap((a) => {
      if (a.type === 'remember' || a.type === 'forget') return [];
      const job = a.type === 'request' ? talk.names.get(a.name) : this.#jobOf(p, a, talk);
      return job === undefined ? [] : [job.id];
    });
  }

  async act(p: Project, a: Action, talk: Talk): Promise<void> {
    const job = this.#jobOf(p, a, talk);
    const did = await this.#run(p, a, job, talk);
    if (!did) return;
    this.#refusals.delete(p.id);
    if (job === undefined) return;
    if (job.nudged === true) this.#parts.jobs.set(p.id, job.id, { nudged: undefined });
    if (talk.asked && LEADS_TO_PLAN.has(a.type) && !talk.skipped.has(job.id))
      this.#parts.jobs.set(p.id, job.id, { free: true });
    if (talk.asked && !ASIDE.has(a.type)) this.#parts.jobs.settled(p, job.id, talk.questions);
  }

  async #run(p: Project, a: Action, job: Job | undefined, talk: Talk): Promise<boolean> {
    switch (a.type) {
      case 'request':
        return true;
      case 'remember':
        return this.#parts.memory.remember(p, a.text, talk.asked);
      case 'forget':
        return this.#parts.memory.forget(p, a.note);
      case 'plan':
        return await this.#plan(p, a, job, talk);
      case 'start':
        return a.step === null ? await this.#other(p, a, job) : this.#step(p, a, a.step, job);
      case 'send':
        return this.#send(p, this.#core.taskOf(a.task), a.text);
      case 'accept':
        return await this.#accept(p, this.#core.taskOf(a.task));
      case 'ask_user':
        this.#parts.jobs.ask(p, job, { text: a.question, options: a.options });
        return true;
      case 'finish':
        return this.#finish(p, a.summary, job, talk);
      case 'stop':
      case 'resume':
      case 'cancel':
        return await this.#steer(p, a.type, job, talk);
    }
  }

  /** 依頼の停止、再開、中止。利用者の文に答える応答でだけ使える。頼まれていないのに、止めたものを動かさない */
  async #steer(
    p: Project,
    how: 'stop' | 'resume' | 'cancel',
    job: Job | undefined,
    talk: Talk,
  ): Promise<boolean> {
    const { plans } = this.#parts;
    if (job === undefined) return false;
    const about = { quiet: true, job: job.id };
    if (!talk.asked) {
      this.#parts.main.inform(p.id, NOT_NOW, '', true, about);
      return false;
    }
    const going = plans.goingOf(p.id, job.id);
    const no = (why: string): boolean => {
      const what = `依頼「${job.title}」は、${why}`;
      this.#parts.main.inform(p.id, what, what, true, about);
      return false;
    };
    if (how === 'resume') {
      if (going?.state !== 'paused') return no('一時停止していません。');
      plans.resumePlan({ id: going.id });
      return true;
    }
    try {
      await plans.stopRequest({ project: p.id, job: job.id });
    } catch (e) {
      if (!(e instanceof Bad)) throw e;
      if (how === 'stop') return no('今は動いていません。');
    }
    if (how === 'stop') return true;
    const left = [plans.goingOf(p.id, job.id), plans.proposed(p.id).find((x) => x.job === job.id)];
    for (const plan of left) if (plan !== undefined) await plans.dropPlan({ id: plan.id });
    // 計画のない依頼でも、中止したら、質問のカードは残さない
    this.#parts.jobs.dropQuestions(p, job.id);
    return true;
  }

  /**
   * 承認を省く設定で、計画を始めてよいか。利用者の指示1回につき、依頼ごとに1つまで。
   * メインセッションが自分から計画を足し続けて、上限を延ばせないようにする
   */
  #maySkip(p: Project, job: Job | undefined, talk: Talk): boolean {
    if (trustOf(p) !== 'all' || job === undefined) return false;
    if (talk.skipped.has(job.id) || this.#parts.plans.rests(p.id, job.id)) return false;
    return talk.asked || this.#parts.jobs.find(p, job.id)?.free === true;
  }

  /**
   * 自動承認の範囲で、計画にない作業を足してよいか。初めの計画は、任せ方で決める。
   * 足し続けて終わらなくならないよう、利用者の指示1回につき数を限る
   */
  #mayAdd(p: Project, job: Job | undefined): boolean {
    if (job === undefined || p.pace === 'each') return false;
    if (!this.#parts.permits.eases(p.id, 'extra')) return false;
    if (this.#parts.plans.goingOf(p.id, job.id)?.state !== 'active') return false;
    return (this.#extras.get(`${p.id} ${job.id}`) ?? 0) < MAX_EXTRA;
  }
  #added(p: Project, job: Job): void {
    const key = `${p.id} ${job.id}`;
    this.#extras.set(key, (this.#extras.get(key) ?? 0) + 1);
  }

  async #plan(p: Project, a: Act<'plan'>, job: Job | undefined, talk: Talk): Promise<boolean> {
    const steps = await this.#parts.plans.stepsOf(p, a.steps);
    if (typeof steps === 'string') {
      this.refuse(p, `この計画は使えません。${steps}`, `計画のフォルダを使えません。${steps}`, {
        job: job?.id,
      });
      return false;
    }
    // 題名は、送った文の初めの一文より、計画の題名のほうが、何の依頼かが分かる
    if (job !== undefined && !this.#parts.plans.all(p.id).some((x) => x.job === job.id))
      this.#parts.jobs.set(p.id, job.id, { title: a.goal });
    const plan = this.#parts.plans.propose(p, a.goal, steps, job);
    if (job === undefined) return true;
    // 計画のフォルダを調べている間に止められたら、承認を待つ計画として残す
    if (this.#parts.main.halted(p.id)) return true;
    if (!this.#maySkip(p, job, talk)) {
      if (this.#mayAdd(p, job) && this.#parts.plans.skipApproval(plan, true)) this.#added(p, job);
      return true;
    }
    if (!this.#parts.plans.skipApproval(plan)) return true;
    talk.skipped.add(job.id);
    this.#parts.jobs.set(p.id, job.id, { free: undefined });
    return true;
  }

  /** 承認された計画の手順を始める。場所、種類、題名は、承認された時のものを使う */
  #step(p: Project, a: Act<'start'>, id: string, job: Job | undefined): boolean {
    const plan = this.#parts.plans.going(p.id).find((x) => x.steps.some((s) => s.id === id));
    const step = plan?.steps.find((s) => s.id === id);
    const about = { quiet: true, job: job?.id };
    if (plan === undefined || step === undefined) {
      const why = 'この手順の計画は、まだ承認されていません。利用者の承認を待ってください。';
      this.refuse(p, why, '承認前の作業は、開始しませんでした。', about);
      return false;
    }
    if (plan.state === 'paused') {
      this.#parts.main.inform(p.id, '計画は一時停止中です。', '', true, about);
      return false;
    }
    if (step.task !== null) {
      const why = `手順 ${id} は、もう始めています（作業 ${step.task}）。続きは "send" で頼んでください。`;
      this.refuse(p, why, `「${step.title}」は、もう開始しています。`, about);
      return false;
    }
    if (step.kind === 'work' && this.#undecided(plan, step)) {
      const why = `手順 ${id} は、共通仕様が決まってから始めてください。`;
      this.refuse(p, why, `「${step.title}」は、共通仕様が決まってから開始します。`, about);
      return false;
    }
    const files = this.#parts.handed.check(p, a.files);
    if (typeof files === 'string') {
      this.refuse(p, `手順 ${id} は開始できません。${files}`, files, about);
      return false;
    }
    if (!this.#spend(p, plan.job)) return false;
    const t = this.#parts.starts.newTask(p, {
      place: step.place,
      look: null,
      kind: step.kind,
      title: step.title,
      // 利用者が承認した文を、必ず初めに入れる
      goal: a.goal.includes(step.what) ? a.goal : `${step.what}\n\n${a.goal}`,
      done: a.done,
      after: a.after,
      ...((plan.job ?? job?.id) === undefined ? {} : { job: plan.job ?? job?.id ?? '' }),
      plan: plan.id,
      led: true,
      ...(step.flow === true ? { flow: { approved: false, run: null } } : {}),
    });
    this.#parts.plans.set(plan, {
      steps: plan.steps.map((s) => (s.id === id ? { ...s, task: t.id } : s)),
    });
    this.#parts.handed.give(t, files);
    this.#begin(t);
    return true;
  }

  /** 前の手順で決めるはずの共通仕様が、まだ決まっていない */
  #undecided(plan: Plan, step: LeadStep): boolean {
    return plan.steps.slice(0, plan.steps.indexOf(step)).some((s) => {
      const state = this.#core.store.get('task', s.task ?? '')?.state;
      return s.kind === 'agree' && state !== 'done' && state !== 'dropped';
    });
  }

  #begin(t: Task): void {
    this.#core.log(t.project, 'manager', 'main', `作業「${t.title}」を開始します。`, {
      task: t.id,
      quiet: true,
    });
    this.#parts.starts.ready(t);
    this.#parts.queue.add(t, '');
  }

  /**
   * 計画にない作業。許可済みのワークスペースを読むだけなら、数を限って始める。
   * プロジェクトのフォルダの成果物は、メインセッションが自分で書けるものなので、同じ決まりで作業に任せられる。
   * ほかは利用者のカードにする
   */
  async #other(p: Project, a: Act<'start'>, job: Job | undefined): Promise<boolean> {
    const alone = p.pace !== 'each' && a.kind !== 'agree' && !a.flow;
    const at = alone ? await this.#parts.places.whereIs(p, a.place) : '';
    const known = typeof at === 'string' ? null : at.place;
    const extra = known !== null && a.kind === 'work' && !isHome(known) && this.#mayAdd(p, job);
    const place = a.kind === 'research' || isHome(known) || extra ? known : null;
    const scouts = this.#core
      .tasksOf(p.id)
      .filter((t) => t.kind === 'research' && t.led === true && t.job === job?.id);
    const paused = this.#parts.plans.rests(p.id, job?.id);
    const many = a.kind === 'research' && scouts.length >= MAX_SCOUTS;
    // フォルダを調べている間に止められたら、自分からは始めず、利用者のカードにする
    const halted = this.#parts.main.halted(p.id);
    if (place === null || paused || many || halted)
      return await this.#parts.main.propose(p, a, job);
    const files = this.#parts.handed.check(p, a.files);
    if (typeof files === 'string') {
      this.refuse(p, `「${a.title}」は開始できません。${files}`, files, { job: job?.id });
      return false;
    }
    if (!this.#spend(p, job?.id)) return false;
    if (extra && job !== undefined) {
      this.#added(p, job);
      const what = `計画にない作業「${a.title}」を、自動承認の範囲で、承認を待たずに開始します。`;
      this.#core.log(p.id, 'manager', 'main', what, { job: job.id });
    }
    const { kind, title, goal, done } = a;
    const plan = this.#active(p, job?.id);
    const t = this.#parts.starts.newTask(p, {
      place,
      look: null,
      kind,
      title,
      goal,
      done,
      after: null,
      ...(job === undefined ? {} : { job: job.id }),
      ...(plan === undefined ? {} : { plan: plan.id }),
      led: true,
    });
    this.#parts.handed.give(t, files);
    this.#begin(t);
    return true;
  }

  /** 止めた後に行っても、何も動き出さないか。止めた計画の作業への返事は、再開するまで待つ */
  keeps(p: Project, a: Action): boolean {
    if (a.type !== 'send') return false;
    const t = this.#core.taskOf(a.task);
    return t.led === true && t.plan !== undefined && this.#parts.plans.rests(p.id, t.job);
  }

  #send(p: Project, t: Task, text: string): boolean {
    const about = { quiet: true, job: t.job };
    if (t.led !== true) {
      // 利用者が、もうカードに答えている。案を残すと、次の別の質問のカードに、古い案が出る
      if (isLive(t.state) || t.checking || t.next !== undefined) {
        const why = `作業 ${t.id} には、利用者がもう答えています。返事の案は使いませんでした。`;
        this.#parts.main.inform(p.id, why, '', true, about);
        return false;
      }
      this.#core.setTask(t, { proposal: text });
      return true;
    }
    if (t.state === 'ready' || !(isOpen(t.state) || t.state === 'queued')) {
      const why = `作業 ${t.id} は、もう終わっています。続きが要る時は、"start" の continue に ${t.id} を書いてください。`;
      this.refuse(p, why, `「${t.title}」は終わっているため、伝えませんでした。`, about);
      return false;
    }
    const resting = this.#parts.plans.rests(p.id, t.job);
    if (t.state === 'stopped' && !(resting && t.paused === true)) {
      const why = `作業 ${t.id} は停止しています。再開は利用者が行います。`;
      this.#parts.main.inform(p.id, why, '', true, about);
      return false;
    }
    // 計画を待つ間に、ワークフローを使えないツールに変わった。返事を渡すと、計画を確かめないまま進んでしまう
    if (t.state === 'plan' && t.next === undefined && !this.#parts.tasks.mayFlow(t)) {
      const why = `作業 ${t.id} は、今のツールではワークフローを使えないため、計画を変えられません。どう進めるかは、利用者が選びます。`;
      this.#parts.main.inform(p.id, why, '', true, about);
      return false;
    }
    // 止めた時に書き終わっていた返事は、捨てずに、計画を再開した時に渡す
    if (resting) {
      this.#parts.queue.add(t, text);
      return true;
    }
    if (!this.#spend(p, t.job)) return false;
    this.#core.log(p.id, 'manager', 'main', `作業「${t.title}」に伝えました: ${text}`, {
      task: t.id,
      quiet: true,
    });
    if (isLive(t.state)) this.#parts.orders.give(t, 'lead', text);
    else {
      this.#core.log(p.id, 'lead', t.id, text);
      this.#parts.queue.add(t, text);
    }
    return true;
  }

  async #accept(p: Project, t: Task): Promise<boolean> {
    if (t.state === 'ready') return true;
    const about = { quiet: true, job: t.job };
    const bar =
      t.led !== true
        ? 'この作業の結果は、利用者が確認します。'
        : (t.state !== 'check' && t.state !== 'agree') || t.checking || t.next !== undefined
          ? 'まだ、受け入れられる結果がありません。'
          : (t.check?.bar?.why ?? (t.check === null ? '検査の結果がありません。' : ''));
    if (bar !== '') {
      const what = `の結果は、受け入れられません。${bar}`;
      this.refuse(p, `作業 ${t.id} ${what}`, `作業「${t.title}」${what}`, about);
      return false;
    }
    if (t.state === 'agree') {
      try {
        await this.#parts.agreements.approveAgreement({ id: t.id }, true);
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        this.refuse(
          p,
          `共通仕様にできません: ${why}`,
          `「${t.title}」を共通仕様にできません。${why}`,
          about,
        );
        return false;
      }
    } else this.#parts.checks.take(t);
    return true;
  }

  /** 終わったという言葉だけでは完了にしない */
  #finish(p: Project, summary: string, job: Job | undefined, talk: Talk): boolean {
    // 利用者が結果を確かめる作業も、終わるまでは、依頼の残り。開始の許可を待っている作業も、残り
    const mine = this.#core.tasksOf(p.id).filter((t) => t.own !== true && t.job === job?.id);
    const waits = (t: Task): boolean => t.state === 'queued' || t.state === 'proposed';
    const left = mine.filter((t) => waits(t) || (isOpen(t.state) && t.state !== 'ready'));
    const about = { quiet: true, job: job?.id };
    if (left.length > 0) {
      const text = `まだ終わっていない作業があるため、完了にできません: ${left.map((t) => t.id).join('、')}`;
      const shown = `まだ終わっていない作業があるため、完了にしませんでした: ${names(left)}`;
      // 動いているか、利用者の答えを待っていれば、その知らせで次に起きる
      const moving = left.some((t) => t.led !== true || this.#moves(t));
      if (moving) this.#parts.main.inform(p.id, text, shown, true, about);
      else this.refuse(p, text, shown, about);
      return false;
    }
    const plan = this.#parts.plans.goingOf(p.id, job?.id);
    // 止めた計画を終わらせるのは、利用者の指示がある時だけ
    if (plan?.state === 'paused' && !talk.asked) {
      const text = '計画は一時停止中のため、完了にできません。再開か中止は、利用者が決めます。';
      this.#parts.main.inform(p.id, text, '', true, about);
      return false;
    }
    // 任せた作業がなければ、結果はもう会話にある。押すだけのカードは出さない
    // 終わった依頼の、前から出ていた質問は、もう答えを待たない
    this.#parts.jobs.dropQuestions(p, job?.id, talk.questions);
    if (plan === undefined && p.pace !== 'each') {
      this.#core.log(p.id, 'main', 'user', summary, job === undefined ? {} : { job: job.id });
      this.#parts.jobs.set(p.id, job?.id, { over: now(), nudged: undefined, result: summary });
      return true;
    }
    const skipped = (plan?.steps ?? []).filter((s) => s.task === null).map((s) => `「${s.title}」`);
    const rest = skipped.length === 0 ? '' : `\n開始しなかった手順: ${skipped.join('')}`;
    if (plan !== undefined) this.#parts.plans.set(plan, { state: 'done', pause: null });
    this.#parts.jobs.finish(p, job, `${summary}${rest}`);
    return true;
  }

  /** 完了を見た後に残ったマージ待ちは、いつものカードに戻す */
  settle(project: string, job: string): void {
    for (const plan of this.#parts.plans.all(project))
      if (plan.state === 'done' && (plan.job ?? '') === job) this.#parts.plans.release(plan);
  }

  /** 利用者の答えを待っている、この依頼のこと */
  #waits(p: Project, job: string | undefined): boolean {
    if (questionsOf(p).some((q) => q.job === undefined || q.job === job)) return true;
    if (finishesOf(p).some((f) => f.job === job)) return true;
    if (this.#parts.plans.proposed(p.id).some((x) => x.job === job)) return true;
    const mine = this.#core.tasksOf(p.id).filter((t) => t.job === job);
    for (const { view } of this.#parts.permits.asks.values())
      if (view.project === p.id && mine.some((t) => t.id === view.actor)) return true;
    return mine.some((t) => t.state !== 'ready' && needsUser(t));
  }

  /**
   * 動いているか、空けば自動で始まる作業。
   * 順番待ちでも、同じ依頼の止まっている作業が終わるのを待っているだけなら、数えない。その作業を進められるのは、メインセッションだけ
   */
  #moves(t: Task): boolean {
    if (isLive(t.state) || t.checking) return true;
    if (t.next === undefined) return false;
    const rivals = this.#parts.starts.rivals(t);
    const still = (x: Task): boolean =>
      x.project === t.project && x.job === t.job && !isLive(x.state) && !x.checking;
    return rivals.length === 0 || !rivals.every(still);
  }

  /** 何も動かず、誰も待っていない依頼が、黙って止まらないようにする。1度だけ促し、だめなら利用者のカードに戻す */
  #keepMoving(p: Project): void {
    if (this.#core.closing || this.#core.isHeld(p.id) || p.main !== 'idle') return;
    const led = this.#core.tasksOf(p.id).filter((t) => t.led === true);
    const jobs = new Set([
      ...this.#parts.plans.going(p.id).map((x) => x.job),
      ...led.map((t) => t.job),
    ]);
    for (const job of jobs) {
      this.#keepJobMoving(
        p,
        job,
        led.filter((t) => t.job === job),
      );
      // 促したら、メインセッションはもう動いている。残りは、次に落ち着いた時に見る
      if (this.#core.projectOf(p.id).main !== 'idle') return;
    }
  }

  #keepJobMoving(p: Project, job: string | undefined, mine: readonly Task[]): void {
    const plan = this.#parts.plans.goingOf(p.id, job);
    if (plan?.state === 'paused') return;
    const open = mine.filter(
      (t) => t.state !== 'ready' && (isOpen(t.state) || t.state === 'queued'),
    );
    if (plan === undefined && open.length === 0) return;
    if (open.some((t) => this.#moves(t))) return;
    if (this.#waits(p, job)) return;
    const calm = this.#calm.get(p.id);
    if (calm !== undefined) {
      const after = calm === 'restart' ? 'アプリを起動し直した後' : '停止した後';
      // 依頼がいくつあっても、会話に残すのは1回
      const why = `${after}なので、メインセッションは自分から進めません`;
      if (this.#letGo(p, job, why, this.#calmTold.has(p.id))) this.#calmTold.add(p.id);
      return;
    }
    if (this.#parts.jobs.find(p, job)?.nudged === true) {
      this.#letGo(p, job, STUCK);
      return;
    }
    this.#parts.jobs.set(p.id, job, { nudged: true });
    const placeOf = (id: string | null): string => this.#core.findPlace(id)?.name ?? '';
    const state = plan === undefined ? '' : planNow(plan, mine, placeOf);
    const left = open.map((t) => {
      const last = [t.why, t.report?.question, t.report?.summary, t.state];
      const why = last.find((x) => x !== undefined && x !== '') ?? '';
      return `- 作業 ${t.id}「${t.title}」: ${forTool(why)}`;
    });
    this.#parts.main.inform(
      p.id,
      nudge([state, ...left].filter((x) => x !== '').join('\n')),
      'メインセッションに、次に進めることを確認しています。',
      false,
      { quiet: true, job },
    );
  }

  /** 任せるのをやめ、残りを利用者のカードに戻す。quietなら、会話には残さない。理由を会話に残したかを返す */
  #letGo(p: Project, job: string | undefined, why: string, quiet = false): boolean {
    const plan = this.#active(p, job);
    this.#parts.jobs.set(p.id, job, { nudged: undefined });
    if (plan !== undefined) this.#parts.plans.pause(plan, 'stuck', why);
    const rest = this.#core
      .tasksOf(p.id)
      .filter(
        (t) => t.led === true && t.plan === undefined && (job === undefined || t.job === job),
      );
    for (const t of rest) this.#core.setTask(t, { led: false });
    // 計画を一時停止した時は、その記録に、同じ理由がもう残っている
    if (plan !== undefined) return true;
    if (quiet || !rest.some((t) => isOpen(t.state))) return false;
    this.#core.log(p.id, 'manager', 'main', `${why}。残りは、カードで確認してください。`);
    return true;
  }
}
