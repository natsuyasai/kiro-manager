// 任されたメインセッションの操作。利用者が承認した計画の中だけを通し、ほかは断るか、利用者のカードにする。
// メインセッションはファイルや報告を読むので、その文は信用しない。ここの決まりは、すべてコードで守る。
import { MAX_SCOUTS } from '../../shared/plan.ts';
import { isLive, isOpen, needsUser } from '../../shared/states.ts';
import type { Job, Plan, LeadStep, Project, Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import type { Action } from '../kiro/blocks.ts';
import { nudge, planNow } from '../kiro/lead-prompts.ts';
import type { Parts } from '../parts.ts';

type Act<T extends Action['type']> = Extract<Action, { type: T }>;

/** 断られたことを、続けてすぐに返す回数。超えたら、次に動く時まで伝えない */
const MAX_REFUSALS = 2;
/** 計画のない間に、利用者の文なしで続けて応答できる回数 */
const MAX_SOLO = 12;
const MAX_QUESTIONS = 5;

const LIMIT = '利用者の返事なしで続けて進められる回数に届いたため、確認します';
const STUCK = 'メインセッションが、次に進める方法を決められませんでした';

const names = (tasks: readonly Task[]): string => tasks.map((t) => `「${t.title}」`).join('');

export class Lead {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly #refusals = new Map<string, number>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
    // 利用者がカードで答えた時も、文を書いた時と同じに数え直す
    this.#core.onChose.push((project) => this.heard(this.#core.projectOf(project)));
    this.#core.onSettle.push(() => {
      for (const p of this.#core.store.all('project', (x) => !x.hidden)) this.#keepMoving(p);
    });
  }

  /** 計画で進めるプロジェクトか。1つずつの進め方に変えても、進行中の計画は最後まで進める */
  leads(p: Project): boolean {
    return p.pace !== 'each' || this.#parts.plans.going(p.id) !== undefined;
  }

  /** 利用者が書いたら、数え直す */
  heard(p: Project): void {
    this.#refusals.delete(p.id);
    this.#core.setProject(p, { nudged: false, solo: 0 });
  }

  /** できないことをメインセッションに返す。繰り返す時は、起こさずにためておく */
  refuse(p: Project, text: string, shown: string, quiet = false): void {
    const n = (this.#refusals.get(p.id) ?? 0) + 1;
    this.#refusals.set(p.id, n);
    this.#parts.main.inform(p.id, text, shown, n > MAX_REFUSALS, quiet ? { quiet } : {});
  }

  #active(p: Project): Plan | undefined {
    const plan = this.#parts.plans.going(p.id);
    return plan?.state === 'active' ? plan : undefined;
  }

  /** 利用者を待たずにKiroを1回動かす。上限に届いていれば、動かさずに一時停止する */
  #spend(p: Project): boolean {
    const plan = this.#active(p);
    if (plan === undefined) {
      const solo = (p.solo ?? 0) + 1;
      if (solo <= MAX_SOLO) {
        this.#core.setProject(p, { solo });
        return true;
      }
      this.#letGo(p);
      if (solo === MAX_SOLO + 1) {
        this.#core.setProject(p, { solo });
        this.#core.log(p.id, 'manager', 'main', `${LIMIT}。続ける時は、入力欄に書いてください。`);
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

  /** メインセッションを動かしてよいか。利用者の文があれば、いつでもよい */
  mayThink(p: Project, asked: boolean): boolean {
    if (asked || !this.leads(p)) return true;
    return this.#spend(p);
  }

  async act(p: Project, a: Action, job: Job | undefined): Promise<void> {
    const did = await this.#run(p, a, job);
    if (!did) return;
    this.#refusals.delete(p.id);
    if (p.nudged === true) this.#core.setProject(p, { nudged: false });
  }

  async #run(p: Project, a: Action, job: Job | undefined): Promise<boolean> {
    switch (a.type) {
      case 'plan':
        return await this.#plan(p, a, job);
      case 'start':
        return a.step === null ? await this.#other(p, a, job) : this.#step(p, a, a.step, job);
      case 'send':
        return this.#send(p, this.#core.taskOf(a.task), a.text);
      case 'accept':
        return await this.#accept(p, this.#core.taskOf(a.task));
      case 'ask_user':
        return this.#ask(p, a);
      case 'finish':
        return this.#finish(p, a.summary);
    }
  }

  async #plan(p: Project, a: Act<'plan'>, job: Job | undefined): Promise<boolean> {
    const steps = await this.#parts.plans.stepsOf(p, a.steps);
    if (typeof steps === 'string') {
      this.refuse(p, `この計画は使えません。${steps}`, `計画のフォルダを使えません。${steps}`);
      return false;
    }
    this.#parts.plans.propose(p, a.goal, steps, job);
    return true;
  }

  /** 承認された計画の手順を始める。場所、種類、題名は、承認された時のものを使う */
  #step(p: Project, a: Act<'start'>, id: string, job: Job | undefined): boolean {
    const plan = this.#parts.plans.going(p.id);
    const step = plan?.steps.find((s) => s.id === id);
    if (plan === undefined || step === undefined) {
      const why = 'この手順の計画は、まだ承認されていません。利用者の承認を待ってください。';
      this.refuse(p, why, '承認前の作業は、開始しませんでした。', true);
      return false;
    }
    if (plan.state === 'paused') {
      this.#parts.main.inform(p.id, '計画は一時停止中です。', '', true);
      return false;
    }
    if (step.task !== null) {
      const why = `手順 ${id} は、もう始めています（作業 ${step.task}）。続きは "send" で頼んでください。`;
      this.refuse(p, why, `「${step.title}」は、もう開始しています。`, true);
      return false;
    }
    if (step.kind === 'work' && this.#undecided(plan, step)) {
      const why = `手順 ${id} は、共通仕様が決まってから始めてください。`;
      this.refuse(p, why, `「${step.title}」は、共通仕様が決まってから開始します。`, true);
      return false;
    }
    if (!this.#spend(p)) return false;
    const t = this.#parts.starts.newTask(p, {
      place: step.place,
      look: null,
      kind: step.kind,
      title: step.title,
      // 利用者が承認した文を、必ず初めに入れる
      goal: a.goal.includes(step.what) ? a.goal : `${step.what}\n\n${a.goal}`,
      done: a.done,
      after: a.after,
      ...(job === undefined ? {} : { job: plan.job ?? job.id }),
      plan: plan.id,
      led: true,
      ...(step.flow === true ? { flow: { approved: false, run: null } } : {}),
    });
    this.#parts.plans.set(plan, {
      steps: plan.steps.map((s) => (s.id === id ? { ...s, task: t.id } : s)),
    });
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

  /** 計画にない作業。許可済みのワークスペースを読むだけなら、数を限って始める。ほかは利用者のカードにする */
  async #other(p: Project, a: Act<'start'>, job: Job | undefined): Promise<boolean> {
    const reading = p.pace !== 'each' && a.kind === 'research';
    const at = reading ? await this.#parts.places.whereIs(p, a.place) : '';
    const place = typeof at === 'string' ? null : at.place;
    const scouts = this.#core
      .tasksOf(p.id)
      .filter((t) => t.kind === 'research' && t.led === true && t.job === job?.id);
    const paused = this.#parts.plans.going(p.id)?.state === 'paused';
    if (place === null || paused || scouts.length >= MAX_SCOUTS)
      return await this.#parts.main.propose(p, a, job);
    if (!this.#spend(p)) return false;
    const { kind, title, goal, done } = a;
    const plan = this.#active(p);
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
    this.#begin(t);
    return true;
  }

  #send(p: Project, t: Task, text: string): boolean {
    if (t.led !== true) {
      this.#core.setTask(t, { proposal: text });
      return true;
    }
    if (t.state === 'ready' || !(isOpen(t.state) || t.state === 'queued')) {
      const why = `作業 ${t.id} は、もう終わっています。続きが要る時は、"start" の continue に ${t.id} を書いてください。`;
      this.refuse(p, why, `「${t.title}」は終わっているため、伝えませんでした。`, true);
      return false;
    }
    const resting = this.#parts.plans.going(p.id)?.state === 'paused';
    if (t.state === 'stopped' && !(resting && t.paused === true)) {
      const why = `作業 ${t.id} は停止しています。再開は利用者が行います。`;
      this.#parts.main.inform(p.id, why, '', true);
      return false;
    }
    // 止めた時に書き終わっていた返事は、捨てずに、計画を再開した時に渡す
    if (resting) {
      this.#parts.queue.add(t, text);
      return true;
    }
    if (!this.#spend(p)) return false;
    this.#core.log(p.id, 'manager', 'main', `作業「${t.title}」に伝えました: ${text}`, {
      task: t.id,
      quiet: true,
    });
    if (isLive(t.state)) this.#core.setTask(t, { queued: [...(t.queued ?? []), text] });
    else this.#parts.queue.add(t, text);
    return true;
  }

  async #accept(p: Project, t: Task): Promise<boolean> {
    if (t.state === 'ready') return true;
    const bar =
      t.led !== true
        ? 'この作業の結果は、利用者が確認します。'
        : (t.state !== 'check' && t.state !== 'agree') || t.checking || t.next !== undefined
          ? 'まだ、受け入れられる結果がありません。'
          : (t.check?.bar?.why ?? (t.check === null ? '検査の結果がありません。' : ''));
    if (bar !== '') {
      const what = `の結果は、受け入れられません。${bar}`;
      this.refuse(p, `作業 ${t.id} ${what}`, `作業「${t.title}」${what}`, true);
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
          true,
        );
        return false;
      }
    } else this.#parts.checks.take(t);
    return true;
  }

  #ask(p: Project, a: Act<'ask_user'>): boolean {
    const question = { text: a.question, options: a.options };
    if (p.question === null) this.#core.setProject(p, { question });
    else this.#core.setProject(p, { more: [...(p.more ?? []), question].slice(0, MAX_QUESTIONS) });
    return true;
  }

  /** 終わったという言葉だけでは完了にしない */
  #finish(p: Project, summary: string): boolean {
    const left = this.#core
      .tasksOf(p.id)
      .filter(
        (t) => t.led === true && (t.state === 'queued' || (isOpen(t.state) && t.state !== 'ready')),
      );
    if (left.length > 0) {
      const text = `まだ終わっていない作業があるため、完了にできません: ${left.map((t) => t.id).join('、')}`;
      const shown = `まだ終わっていない作業があるため、完了にしませんでした: ${names(left)}`;
      // 動いていれば、その報告で次に起きる
      const moving = left.some((t) => isLive(t.state) || t.checking || t.next !== undefined);
      if (moving) this.#parts.main.inform(p.id, text, shown, true, { quiet: true });
      else this.refuse(p, text, shown, true);
      return false;
    }
    const plan = this.#parts.plans.going(p.id);
    // 任せた作業がなければ、結果はもう会話にある。押すだけのカードは出さない
    if (plan === undefined && p.pace !== 'each') {
      this.#core.log(p.id, 'main', 'user', summary);
      return true;
    }
    const skipped = (plan?.steps ?? []).filter((s) => s.task === null).map((s) => `「${s.title}」`);
    const rest = skipped.length === 0 ? '' : `\n開始しなかった手順: ${skipped.join('')}`;
    if (plan !== undefined) this.#parts.plans.set(plan, { state: 'done', pause: null });
    this.#core.setProject(p, { finish: `${summary}${rest}` });
    return true;
  }

  /** 完了を見た後に残ったマージ待ちは、いつものカードに戻す */
  settle(project: string): void {
    for (const plan of this.#parts.plans.all(project))
      if (plan.state === 'done') this.#parts.plans.release(plan);
  }

  /** 利用者の答えを待っている、この計画のこと */
  #waits(p: Project, job: string | undefined): boolean {
    if (p.question !== null || p.finish !== null) return true;
    if (this.#parts.plans.proposed(p.id) !== undefined) return true;
    for (const { view } of this.#parts.permits.asks.values())
      if (view.project === p.id) return true;
    return this.#core
      .tasksOf(p.id)
      .some((t) => t.job === job && t.state !== 'ready' && needsUser(t));
  }

  /** 何も動かず、誰も待っていない時に、黙って止まらないようにする。1度だけ促し、だめなら利用者のカードに戻す */
  #keepMoving(p: Project): void {
    if (this.#core.closing || this.#core.ending.has(p.id) || p.main !== 'idle') return;
    const plan = this.#parts.plans.going(p.id);
    if (plan?.state === 'paused') return;
    const mine = this.#core.tasksOf(p.id).filter((t) => t.led === true);
    const open = mine.filter(
      (t) => t.state !== 'ready' && (isOpen(t.state) || t.state === 'queued'),
    );
    if (plan === undefined && open.length === 0) return;
    if (open.some((t) => isLive(t.state) || t.checking || t.next !== undefined)) return;
    if (this.#waits(p, plan?.job ?? open[0]?.job)) return;
    if (p.nudged === true) {
      this.#letGo(p);
      return;
    }
    this.#core.setProject(p, { nudged: true });
    const placeOf = (id: string | null): string =>
      this.#core.store.get('place', id ?? '')?.name ?? '';
    const state = plan === undefined ? '' : planNow(plan, mine, placeOf);
    const left = open.map((t) => {
      const last = [t.why, t.report?.question, t.report?.summary, t.state];
      const why = last.find((x) => x !== undefined && x !== '') ?? '';
      return `- 作業 ${t.id}「${t.title}」: ${why}`;
    });
    this.#parts.main.inform(
      p.id,
      nudge([state, ...left].filter((x) => x !== '').join('\n')),
      'メインセッションに、次に進めることを確認しています。',
      false,
      { quiet: true },
    );
  }

  /** 任せるのをやめ、残りを利用者のカードに戻す */
  #letGo(p: Project): void {
    const plan = this.#active(p);
    this.#core.setProject(p, { nudged: false });
    if (plan !== undefined) this.#parts.plans.pause(plan, 'stuck', STUCK);
    const rest = this.#core.tasksOf(p.id).filter((t) => t.led === true && t.plan === undefined);
    for (const t of rest) this.#core.setTask(t, { led: false });
    if (rest.some((t) => isOpen(t.state)))
      this.#core.log(p.id, 'manager', 'main', `${STUCK}。残りは、カードで確認してください。`);
  }
}
