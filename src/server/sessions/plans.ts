// 計画。メインセッションの案を記録し、利用者が承認した分だけを任せる。どこまで任せたかは、ここの記録だけで決まる。
import { foldDir } from '../projects/place.ts';
import { isGoing, isGoOn, isHalted, isYes, turnsFor } from '../../shared/plan.ts';
import { partsOf, TRUST, trustOf } from '../../shared/trust.ts';
import { isLive, isOpen } from '../../shared/states.ts';
import type {
  Job,
  LeadStep,
  Ops,
  PauseReason,
  Place,
  Plan,
  Project,
  Task,
} from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { found, must } from '../common/errors.ts';
import { unchecked } from '../changes/checks.ts';
import { forTool, now, STOPPED } from '../common/values.ts';
import type { Action } from '../agents/blocks.ts';
import { planApproved, planNow, planResumed } from '../agents/lead-prompts.ts';
import type { Parts } from '../parts.ts';

const PAUSED: Record<PauseReason, string> = {
  stop: '一時停止しました',
  limit: '一時停止しました',
  stuck: '一時停止しました。残りは、カードで1つずつ確認してください',
};

export class Plans {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  of(id: string): Plan {
    return found(this.#core.store.get('plan', id), 'この計画は見つかりません。');
  }
  all(project: string): Plan[] {
    return this.#core.store.all('plan', (p) => p.project === project);
  }
  /** 進行中か一時停止の計画。依頼ごとに1つ */
  going(project: string): Plan[] {
    return this.all(project).filter(isGoing);
  }
  /** 承認を待っている計画。依頼ごとに1つ */
  proposed(project: string): Plan[] {
    return this.all(project).filter((p) => p.state === 'proposed');
  }
  goingOf(project: string, job: string | undefined): Plan | undefined {
    return this.going(project).find((p) => p.job === job);
  }
  /** その依頼の計画を止めている */
  rests(project: string, job: string | undefined): boolean {
    return this.goingOf(project, job)?.state === 'paused';
  }
  tasks(plan: Plan): Task[] {
    return this.#core.store.all('task', (t) => t.plan === plan.id);
  }

  set(plan: Plan, change: Partial<Plan>): void {
    const at = now();
    if (change.state !== undefined && change.state !== plan.state)
      Object.assign(plan, { since: at });
    this.#core.store.put('plan', Object.assign(plan, change, { at }));
    this.#core.touch();
  }

  /** 新しい案にする。同じ依頼の前の案は、もう承認できない。その依頼の計画が進行中なら、追加になる */
  propose(
    p: Project,
    goal: string,
    steps: readonly Omit<LeadStep, 'id' | 'task'>[],
    job: Job | undefined,
  ): Plan {
    const old = this.proposed(p.id).find((x) => x.job === job?.id);
    if (old !== undefined) this.set(old, { state: 'over' });
    const at = now();
    const plan = this.#core.store.put('plan', {
      id: `n${this.#core.store.next('plan')}`,
      project: p.id,
      ...(job === undefined ? {} : { job: job.id }),
      goal,
      steps: steps.map((s) => ({ ...s, id: `s${this.#core.store.next('step')}`, task: null })),
      state: 'proposed',
      adds: this.goingOf(p.id, job?.id)?.id ?? null,
      pause: null,
      used: 0,
      max: turnsFor(steps.length),
      since: at,
      at,
    });
    this.#core.touch();
    return plan;
  }

  #needsFolder(plan: Plan): boolean {
    const places = this.#core.placesOf(plan.project);
    return plan.steps.some(
      ({ look }) => look !== null && !places.some((x) => foldDir(x.dir) === foldDir(look.dir)),
    );
  }

  async approvePlan({ id, places, flows }: Ops['approvePlan']): Promise<void> {
    const plan = this.of(id);
    const still = (): void =>
      must(
        plan.state === 'proposed',
        'この計画は、もう承認を待っていません。新しい計画があれば、そちらを確認してください。',
      );
    still();
    const known = new Map(this.#core.placesOf(plan.project).map((x) => [foldDir(x.dir), x.id]));
    for (const { look } of plan.steps) {
      if (look === null || known.has(foldDir(look.dir))) continue;
      const input = found(
        places.find((x) => foldDir(x.dir) === foldDir(look.dir)),
        '初めて使うフォルダの設定がありません。画面を再読み込みしてください。',
      );
      const made = await this.#parts.places.allowPlace(plan.project, look.dir, input);
      known.set(foldDir(look.dir), made.id);
    }
    // フォルダを調べている間に、入れ替わったかもしれない
    still();
    this.#approve(
      plan,
      plan.steps.map((s) => ({
        ...s,
        look: null,
        place: s.look === null ? s.place : (known.get(foldDir(s.look.dir)) ?? null),
        flow: s.kind !== 'agree' && (flows === undefined ? s.flow === true : flows.includes(s.id)),
      })),
      'ボタン',
    );
  }

  /** 承認を省く設定で始める。初めて使うフォルダがあれば始めず、承認を待つ */
  skipApproval(plan: Plan, auto = false): boolean {
    if (this.#needsFolder(plan) || plan.steps.some((s) => s.look !== null)) return false;
    const steps = plan.steps.map(
      (s) => `- ${this.#core.placeOf(s.place).name}「${s.title}」: ${s.what}`,
    );
    const how = '止める時は、入力欄の上の「すべて停止」を押してください。';
    this.#approve(
      plan,
      plan.steps,
      auto ? '自動承認の範囲' : '承認を省く設定',
      `計画「${plan.goal}」を、承認を待たずに開始しました。${how}\n${steps.join('\n')}`,
    );
    return true;
  }

  /** shownがなければ、利用者が承認した時の記録を残す */
  #approve(plan: Plan, steps: LeadStep[], how: string, shown?: string): void {
    const { since } = plan;
    const base = this.goingOf(plan.project, plan.job);
    const told = steps.map((s) => ({ ...s, place: this.#core.placeOf(s.place).name }));
    if (base === undefined) this.set(plan, { state: 'active', steps });
    else {
      // 進行中の計画に足す。上限も、足した手順の分だけ増える
      this.set(plan, { state: 'over', steps });
      this.set(base, {
        steps: [...base.steps, ...steps],
        max: base.max + turnsFor(steps.length) - turnsFor(0),
      });
    }
    this.#parts.jobs.reopen(plan.project, plan.job);
    // 止まっているメインセッションは、計画を再開した時と同じに、承認でも動かす。止めたままだと、何も始まらない
    if (shown === undefined) this.#rouse(plan.project);
    this.#parts.main.inform(
      plan.project,
      planApproved(plan.goal, told, how),
      shown ?? `計画「${plan.goal}」を承認しました。`,
      false,
      shown === undefined ? { asked: since, job: plan.job } : { job: plan.job },
    );
  }

  /** 利用者が開始を許可した、計画にない作業を、進行中の計画に入れる。返事と結果も、メインセッションに任せる */
  adopt(t: Task, place: string): void {
    const p = this.#core.projectOf(t.project);
    if (p.pace === 'each' || t.direct === true) return;
    const plan = this.goingOf(t.project, t.job);
    if (plan?.state !== 'active') {
      this.#core.setTask(t, { led: t.kind === 'research' });
      return;
    }
    const { kind, title, goal } = t;
    const id = `s${this.#core.store.next('step')}`;
    this.set(plan, {
      steps: [...plan.steps, { id, place, look: null, kind, title, what: goal, task: t.id }],
      max: plan.max + turnsFor(1) - turnsFor(0),
    });
    this.#core.setTask(t, { plan: plan.id, led: true });
  }

  /** 使用を許可したフォルダは、先に出ていた計画でも、もう聞かない。計画の承認は、今までどおり待つ */
  allowed(place: Place): void {
    for (const plan of this.proposed(place.project))
      this.set(plan, {
        steps: plan.steps.map((s) =>
          s.look !== null && foldDir(s.look.dir) === foldDir(place.dir)
            ? { ...s, look: null, place: place.id }
            : s,
        ),
      });
  }

  async dropPlan({ id }: Ops['dropPlan']): Promise<void> {
    const plan = this.of(id);
    const droppable = (): void =>
      must(
        plan.state === 'proposed' || plan.state === 'paused',
        '進行中の計画は、先にすべて停止してから中止してください。',
      );
    droppable();
    // 上限で一時停止した計画では、作業がまだ動いている。中止した後も、ファイルを変え続けないようにする
    const busy = this.tasks(plan).filter((t) => isLive(t.state) || t.checking);
    await Promise.all(
      busy.map(async (t) => {
        this.keepForResume(t);
        await this.#parts.tasks.stop({ id: t.id });
      }),
    );
    // 止めている間に、再開されたかもしれない
    droppable();
    const isAdded = (x: Plan): boolean => x.id === plan.adds;
    const { since } = plan;
    this.set(plan, { state: 'over', pause: null });
    this.release(plan);
    for (const t of this.tasks(plan)) {
      if (t.state === 'queued') this.#parts.starts.drop(t);
      else if (t.next !== undefined) this.#core.setTask(t, { next: undefined });
    }
    // 進行中の計画への追加を断っただけなら、元の計画は、そのまま進む
    const base = plan.adds === null ? undefined : this.going(plan.project).find(isAdded);
    // 中止した依頼の質問は、もう答えを待たない
    if (base === undefined)
      this.#parts.jobs.dropQuestions(this.#core.projectOf(plan.project), plan.job);
    this.#parts.main.inform(
      plan.project,
      base === undefined
        ? `利用者が計画「${plan.goal}」を中止しました。残りの作業は始めないでください。`
        : `利用者が、計画「${base.goal}」への追加「${plan.goal}」を取りやめました。追加の手順は始めないでください。元の計画は、そのまま進めてください。`,
      base === undefined
        ? `計画「${plan.goal}」を中止しました。`
        : `計画「${base.goal}」への追加を取りやめました。`,
      true,
      { asked: since, job: plan.job },
    );
  }

  /** メインセッションに任せるのをやめ、残りを今までどおり1つずつ利用者に聞く */
  release(plan: Plan): void {
    for (const t of this.tasks(plan))
      if (t.led === true) this.#core.setTask(t, { led: false, paused: false });
  }

  pause(plan: Plan, by: PauseReason, why: string): void {
    if (plan.state !== 'active') return;
    this.set(plan, { state: 'paused', pause: { by, why } });
    if (by === 'stuck') this.release(plan);
    this.#core.log(
      plan.project,
      'manager',
      'main',
      `計画「${plan.goal}」を${PAUSED[by]}。理由: ${why}`,
    );
    this.set(plan, { since: now() });
  }

  resumePlan({ id }: Ops['resumePlan']): void {
    const plan = this.of(id);
    must(plan.state === 'paused', 'この計画は、一時停止していません。');
    const { since, pause } = plan;
    this.#wake(plan);
    const p = this.#core.projectOf(plan.project);
    for (const t of this.tasks(plan)) {
      if (t.paused !== true) continue;
      this.#core.setTask(t, { paused: false });
      this.#parts.tasks.carryOn(t);
      // 利用者がもうやり直していれば、同じフォルダで2つ目の検査は始めない
      if (t.state === 'check' && unchecked(t) && !t.checking)
        void this.#parts.checks.inspect(t, this.#core.areaOf(t), 0);
    }
    this.#rouse(p.id);
    const name = (at: string | null): string => (at === null ? '' : this.#core.placeOf(at).name);
    this.#parts.main.inform(
      plan.project,
      planResumed(forTool(pause?.why ?? ''), planNow(plan, this.tasks(plan), name)),
      `計画「${plan.goal}」を再開しました。`,
      false,
      { asked: since, job: plan.job },
    );
  }

  /** 利用者が計画を進めると決めた。止まっているか、止めている途中のメインセッションを、また動かす */
  #rouse(project: string): void {
    const p = this.#core.projectOf(project);
    this.#parts.main.goOn(p.id);
    if (p.main === 'stopped') this.#core.setProject(p, { main: 'idle', mainWhy: '' });
  }

  /** もう一度任せる。続けるたびに、上限の分だけ余裕を足す */
  #wake(plan: Plan): void {
    const room = turnsFor(plan.steps.length);
    const max = plan.max - plan.used < room / 2 ? plan.used + room : plan.max;
    this.set(plan, { state: 'active', pause: null, max });
    for (const t of this.tasks(plan))
      if (isOpen(t.state) || t.state === 'queued') this.#core.setTask(t, { led: true });
    this.#parts.jobs.set(plan.project, plan.job, { nudged: undefined });
  }

  /** 進め方が決まらずに止まった計画は、利用者がカードで答えたら、また任せる */
  answered(t: Task): void {
    const plan = this.#core.store.get('plan', t.plan ?? '');
    if (plan?.state === 'paused' && plan.pause?.by === 'stuck') this.#wake(plan);
  }

  /** 動いているものを、すべて停止する。計画は、続きから再開できる */
  async stopAll({ project }: Ops['stopAll']): Promise<void> {
    this.halt(project, STOPPED);
    this.#parts.lead.calm(project);
    this.#stopWaiting(this.#parts.queue.loose(project));
    const busy = this.#core.tasksOf(project).filter((t) => isLive(t.state) || t.checking);
    await Promise.all([
      ...busy.map(async (t) => {
        // 計画のない作業は、いつもの停止と同じカードになる
        this.keepForResume(t);
        await this.#parts.tasks.stop({ id: t.id });
      }),
      this.#parts.main.stopMain({ project }),
    ]);
  }

  /** 利用者が止めた計画を、まとめて再開する。上限や行き詰まりで止まった計画は、理由を読んでからにする */
  resumeAll({ project }: Ops['resumeAll']): void {
    const stopped = this.going(project).filter(isHalted);
    must(stopped.length > 0, '再開できる依頼は、もうありません。');
    for (const { id } of stopped) this.resumePlan({ id });
  }

  /** 計画のない順番待ちは、止めないと、空いた時に動き出す */
  #stopWaiting(waiting: readonly Task[]): void {
    for (const t of waiting) {
      this.#parts.queue.rest(t, STOPPED);
      this.#core.waitsForUser(t);
    }
  }

  /** 1つの依頼だけを停止する。メインセッションとほかの依頼は、そのまま動く */
  async stopRequest({ project, job }: Ops['stopRequest']): Promise<void> {
    const plan = this.goingOf(project, job);
    const mine = this.#core.tasksOf(project).filter((t) => t.job === job);
    const busy = mine.filter((t) => isLive(t.state) || t.checking);
    const waiting = this.#parts.queue.loose(project).filter((t) => t.job === job);
    // メインセッションが応答しているだけの依頼は、ここでは止められない。止め方を伝える
    const talking = this.#core.projectOf(project).main === 'running';
    must(
      plan?.state === 'active' || busy.length > 0 || waiting.length > 0,
      talking
        ? 'この依頼では、メインセッションが応答しているところです。止める時は、入力欄の上の「応答を停止」を押してください。'
        : 'この依頼で動いているものは、今はありません。',
    );
    if (plan !== undefined) this.pause(plan, 'stop', STOPPED);
    this.#stopWaiting(waiting);
    await Promise.all(
      busy.map(async (t) => {
        this.keepForResume(t);
        await this.#parts.tasks.stop({ id: t.id });
      }),
    );
  }

  /** 計画だけを止める。アプリの終了の時は、作業は別に止まる */
  halt(project: string, why: string): void {
    const p = this.#core.projectOf(project);
    const active = this.going(project).filter((x) => x.state === 'active');
    // 応答の途中でも、計画を再開すれば続く
    if (p.main === 'running' && active.length > 0) this.#core.setProject(p, { mainWith: true });
    for (const plan of active) this.pause(plan, 'stop', why);
  }

  /** 途中でアプリが終わった時に動いていた作業は、計画と一緒に再開する */
  keepForResume(t: Task): void {
    if (t.led === true && t.plan !== undefined) this.#core.setTask(t, { paused: true });
  }

  /** 計画を止めている間は、その計画の作業のカードを出さない。計画のカード1枚にまとめる */
  covers(t: Task): boolean {
    const plan = this.#core.store.get('plan', t.plan ?? '');
    return plan?.state === 'paused' && plan.pause?.by !== 'stuck' && t.led === true;
  }

  /**
   * 画面の計画を見ながら書いた、短い承諾の返事。計画を承認するか、続きから進める。
   * 会話の文なので、フォルダの使用を許可したことにはしない。aimedなら、利用者が計画のカードを選んで返信した
   */
  replied(p: Project, id: string, text: string, aimed = false): 'did' | 'folder' | null {
    const plan = this.#core.store.get('plan', id);
    if (plan === undefined || plan.project !== p.id) return null;
    // 別の質問が出ていれば、どちらへの答えか分からない。カードを選んでいれば、分かる
    if (p.question !== null && !aimed) return null;
    if (plan.state === 'paused' && isGoOn(text)) {
      this.resumePlan({ id });
      return 'did';
    }
    if (plan.state !== 'proposed' || !isYes(text)) return null;
    if (this.#needsFolder(plan)) return 'folder';
    const places = this.#core.placesOf(p.id);
    const steps = plan.steps.map((s) => {
      const at = places.find((x) => foldDir(x.dir) === foldDir(s.look?.dir ?? ''));
      return s.look === null ? s : { ...s, look: null, place: at?.id ?? null };
    });
    this.#approve(plan, steps, '会話の返事');
    return 'did';
  }

  /**
   * どの計画への返事か分からない、短い承諾。待っている計画が2つ以上ある時は、どれも承認せず、伝える文を返す
   */
  unclear(p: Project, text: string): string | null {
    if (p.question !== null) return null;
    const waits = this.proposed(p.id).length;
    if (waits > 1 && isYes(text))
      return `承認を待つ計画が${waits}つあります。それぞれのカードのボタンで承認してください。`;
    const rests = this.going(p.id).filter((x) => x.state === 'paused').length;
    if (rests > 1 && isGoOn(text))
      return `一時停止している計画が${rests}つあります。それぞれのカードのボタンで再開してください。`;
    return null;
  }

  /** 計画ではない発言への、短い承諾。承認しなかったことを伝える文を返す */
  unaimed(p: Project, job: string | undefined, text: string): string | null {
    const waits = this.proposed(p.id).some((x) => job === undefined || x.job === job);
    if (!waits || !isYes(text)) return null;
    return 'この返信では、計画を承認していません。承認する時は、計画のカードのボタンを押すか、そのカードに返信してください。';
  }

  /** 計画の案の手順を、使える場所と使えない場所に分けて調べる */
  async stepsOf(
    p: Project,
    raw: Extract<Action, { type: 'plan' }>['steps'],
  ): Promise<Omit<LeadStep, 'id' | 'task'>[] | string> {
    const out: Omit<LeadStep, 'id' | 'task'>[] = [];
    for (const { place, kind, title, what, flow } of raw) {
      const at = await this.#parts.places.whereIs(p, place);
      if (typeof at === 'string') return `「${title}」のフォルダ ${place}: ${at}`;
      out.push({ ...at, kind, title, what, ...(flow ? { flow } : {}) });
    }
    return out;
  }

  setTrust({ project, trust }: Ops['setTrust']): void {
    const p = this.#core.projectOf(project);
    const was = trustOf(p);
    if (was === trust) return;
    this.#core.setProject(p, partsOf(trust));
    const each = trust === 'each';
    const told = `任せ方を「${TRUST[trust]}」に変えました。${trust === 'all' ? '次の指示の計画から、承認を待たずに開始します。' : ''}`;
    // 会話を始める前なら、初めに渡す文がこの任せ方になる。会話に残すこともない
    if (!p.started) return;
    // 計画を出すかどうかが同じなら、Kiroには伝えることがない
    if (each === (was === 'each')) {
      this.#core.log(project, 'manager', 'main', told);
      return;
    }
    this.#parts.main.inform(
      project,
      each
        ? '進め方が変わりました。次の計画からは作らず、作業を1つずつ "start" で提案してください。進行中の計画は、そのまま進めてください。'
        : '進め方が変わりました。次からは、作業を始める前に "plan" で計画を提案してください。',
      told,
      true,
    );
  }
}
