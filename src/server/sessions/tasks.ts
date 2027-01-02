// 始まった作業のセッション。指示を渡し、報告を受け取る。
import fs from 'node:fs';
import path from 'node:path';
import { isLive, isOpen, stateAfterReport } from '../../shared/states.ts';
import { cutShortText, follow } from '../../shared/usage.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import { isHome } from '../../shared/places.ts';
import type { Area, Message, Ops, Task } from '../../shared/types.ts';
import { flowTool } from '../approvals/policy.ts';
import { noCheck, unchecked } from '../changes/checks.ts';
import type { Core } from '../common/core.ts';
import { againText, Fail, found, isPassing, must, reasonOf } from '../common/errors.ts';
import { WIN, killTree } from '../common/proc.ts';
import { asText } from '../common/json.ts';
import { cut } from '../common/text.ts';
import { forTool, placesIn } from '../common/values.ts';
import { MAKERS } from '../agents/tools.ts';
import { askedBy } from '../agents/actors.ts';
import type { Actor, ActorOptions } from '../agents/actors.ts';
import { stoppedBacks, stoppedBacksNote } from '../agents/backs.ts';
import { readReport } from '../agents/blocks.ts';
import { reportRuleOf, wayOf } from '../agents/fixed.ts';
import type { ReadReport, Unread } from '../agents/blocks.ts';
import { flowHandover, goalOrder, NO_FLOW, planApproved } from '../agents/flow-prompts.ts';
import { rangeNote } from '../agents/range-prompts.ts';
import { taskHandover, taskParts } from '../agents/prompts.ts';
import { joined, spoken } from '../agents/spoken.ts';
import { STOPPED } from '../common/values.ts';
import type { Spoken } from '../agents/spoken.ts';
import type { Parts } from '../parts.ts';
import { talkWithFlow } from './flow-talk.ts';
import type { Talked } from './flow-talk.ts';
import { afterward, interrupted, READ_BEFORE_CUT } from './orders.ts';

const MAX_RESULT = 8000;
const GO_ON = '続きから進めてください。';
/** 止める求めを送ってから、応答が終わるのを待つ長さ */
const CUT_MS = Number(process.env['KM_CUT_MS'] ?? 10_000);
const CUT_STUCK = '応答を途中で止められなかった';

/** ワークフローを使えないツールに変わった時に、前の指示や計画の後に足す */
const ONE_TALK =
  '進めるツールが変わり、ワークフロー（run_workflow）は使えません。上の指示や計画にあっても使わずに、この会話の中で作業を進め、終わったら報告してください。';
const CARRY_ON = '続きから進めてください。';

export class Tasks {
  readonly #core: Core;
  readonly #parts: Parts;
  /** 止める求めに答えず、起動し直して指示を渡す作業 */
  readonly #stuck = new Set<string>();
  /** 止め終わる前に、計画が再開された作業 */
  readonly #goOn = new Set<string>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  async #taskText(t: Task, a: Area): Promise<string> {
    const { fixed } = this.#parts.guides;
    const parts = taskParts({
      task: t,
      project: this.#core.projectOf(t.project),
      place: this.#core.placeOf(t.place),
      mode: a.mode,
      agreement: this.#parts.agreements.giveAgreement(t, a),
      handed: t.handed === undefined ? null : this.#parts.handed.dirOf(t.id),
      apart: isHome(t.place)
        ? this.#parts.own.namesakes(this.#core.projectOf(t.project)).map((s) => s.folder)
        : [],
      windows: WIN,
      fixed,
    });
    // 繰り返しは、始める1回だけ。止まった後は、ふつうの進め方で続ける
    const over = t.rounds !== undefined && t.flow?.approved !== true;
    const way = over ? '' : wayOf(fixed, t.rounds !== undefined);
    const flows = t.flow === undefined || way === '' ? [] : [{ text: way }];
    const past = t.flow === undefined ? '' : flowHandover(t.flow);
    const range = this.#parts.permits.range(t.project);
    const note = range === null ? '' : rangeNote(range);
    const own = note === '' ? [] : [{ text: note }];
    const intro = `${this.#parts.guides.fill('task', [...parts, ...flows, ...own])}\n${past}`;
    if (!t.begun) return intro;
    const mine = (m: Message): boolean =>
      m.project === t.project && (m.who === t.id || m.to === t.id);
    return taskHandover(
      intro,
      t,
      await this.#parts.areas.progress(a),
      this.#core.messages(mine, 10),
    );
  }

  /** 空きがなければ、理由を付けて断る。順番待ちは、queue.tsが受け持つ */
  begin(t: Task, order: string): void {
    this.#parts.starts.slot();
    this.#parts.starts.mustBeAlone(t);
    this.#goOn.delete(t.id);
    // 止まる前に受け取って、まだ渡していない指示も渡す
    const left = this.#parts.orders.waiting(t)
      ? afterward(this.#parts.orders.take(t, this.#stuck.delete(t.id) ? 'cut' : 'after'))
      : '';
    const text = [left, order].filter((x) => x !== '').join('\n\n');
    // 結果を見せてから、ここまでに変わった分は、作業の変更ではない。この後の検査で、作業の変更に混ぜない
    if (t.check !== null && !unchecked(t)) this.#noteLater(t);
    this.#core.setTask(t, {
      next: undefined,
      state: 'preparing',
      why: '',
      proposal: null,
      check: null,
      halt: null,
    });
    void this.#runTask(t, text);
  }

  #noteLater(t: Task): void {
    const area = this.#core.store.get('area', t.area ?? '');
    if (area === undefined || area.gone || !fs.existsSync(area.dir)) return;
    this.#parts.areas.keepOf(area)?.noteLater();
  }

  /**
   * 作業を進めるツールにできない進め方なら、1つの会話で進める。黙って変えず、会話に残す。
   * 準備の間にもツールを変えられるので、会話を始める時に、そのツールで決める。渡す文に足すことがあれば返す
   */
  #fit(t: Task, tool: ToolId): string {
    if (t.flow === undefined) return '';
    const { name, can } = TOOLS[tool];
    if (t.rounds === undefined ? can.flows : can.goals) return '';
    delete t.flow;
    delete t.rounds;
    const text = `作業「${t.title}」は、${name}ではワークフローを使えないため、1つのセッションで進めます。`;
    this.#core.log(t.project, 'manager', 'main', text, { task: t.id });
    this.#core.setTask(t, {});
    return t.begun ? ONE_TALK : '';
  }

  async #prepare(t: Task, w: Area): Promise<void> {
    if (w.prepared) return;
    const { prepare } = this.#core.placeOf(t.place);
    const { ok, out } = await this.#parts.checks.command(t.id, prepare, w.cwd);
    this.#core.setTask(t, { prep: { ok, out } });
    if (!ok) throw new Fail('準備コマンドが失敗した', prepare);
    this.#core.store.put('area', Object.assign(w, { prepared: true }));
  }

  /** 選んだエージェントか、hooksなどの設定が、この会話を始めた時と違い、同じ会話では変えられない */
  #recast(old: Actor, t: Task): boolean {
    const { actors, models } = this.#parts;
    const { agentName } = models.chosen(old.tool, () => this.#core.placeOf(t.place));
    return actors.outgrown(old, agentName()) || actors.reset(old) !== '';
  }

  /** 作業の会話。なければ始めて、これまでの経過を文に足す */
  async #taskActor(t: Task, w: Area, text: string): Promise<{ actor: Actor; text: string }> {
    await this.#parts.actors.packed(t.id);
    const old = this.#parts.actors.running.get(t.id);
    const { models } = this.#parts;
    const tool = models.toolToStart(t.project, t.place, t.chat);
    const chosen = models.chosen(tool, () => this.#core.placeOf(t.place));
    const { actors } = this.#parts;
    const same = old !== undefined && old.tool === tool;
    const reset = same ? actors.reset(old) : '';
    const recast = (same && actors.outgrown(old, chosen.agentName())) || reset !== '';
    if (old !== undefined && !old.agent.leaving && same && !recast) return { actor: old, text };
    // メインセッションと同じに、黙って始め直さず、会話に残す
    if (recast)
      this.#core.log(
        t.project,
        'manager',
        'main',
        `作業「${t.title}」は、${reset === '' ? 'エージェント' : `${reset}の設定`}を変えたため、記録を引き継いだ新しいセッションで進めます。`,
        { task: t.id, quiet: true },
      );
    const fitted = this.#fit(t, tool);
    const behind = this.#parts.actors.behind(old);
    await this.#parts.actors.stopActor(t.id);
    if (behind.length > 0)
      this.#core.log(t.project, 'manager', 'main', stoppedBacks(behind), { task: t.id });
    this.#parts.own.forget(t.id);
    const who = { actor: t.id, project: t.project, label: this.#core.placeName(t) };
    const keep = this.#parts.areas.keepOf(w);
    const { watch } = this.#parts.areas;
    const reads = [
      path.join(this.#core.options.data, 'agreements'),
      this.#parts.handed.dirOf(t.id),
    ];
    const actor = await this.#parts.actors.startActor(t.id, w.cwd, {
      env: this.#parts.permits.gitEnv(t.project),
      tool,
      ...chosen,
      onUse: (used) => this.#core.setTask(t, { used }),
      onChat: (chat, step) =>
        this.#core.setTask(
          t,
          step === ''
            ? { chat: follow(t.chat, chat) }
            : { stepChats: { ...t.stepChats, [step]: follow(t.stepChats?.[step], chat) } },
        ),
      onCutShort: (why) =>
        void this.#core.log(
          t.project,
          'manager',
          'main',
          `作業「${t.title}」の${cutShortText(why)}`,
          { task: t.id },
        ),
      onAsk: async (call, session, sub) => {
        const { remember, flow } = this.#core.taskOf(t.id);
        const starts = flowTool(call) === 'run' && session === actor.session?.id;
        // 計画は、もう利用者が承認している。同じことを2回は聞かない
        if (starts && flow?.approved === true) return true;
        const edits = w.mode === 'read' ? 'read' : 'free';
        const { own } = this.#parts;
        const home = isHome(w.place) ? this.#core.projectOf(t.project) : null;
        const fences = home === null ? [] : own.fences(home);
        const step = actor.flows.nameOf(session);
        const label = step === '' ? who.label : `${who.label}、段「${step}」`;
        const yes = await this.#parts.permits.decide(
          { ...who, label: askedBy(label, sub) },
          {
            root: w.dir,
            remember,
            edits,
            calm: MAKERS[tool].asksReads,
            reads,
            fences,
            namesakes: home === null ? [] : own.namesakes(home),
            noBackup: fences.length > 0,
            copy: w.mode === 'worktree',
          },
          w.cwd,
          call,
          keep,
          (why) => void actor.agent.sessionOf(session)?.steer(why, () => undefined),
        );
        if (yes && starts && flow !== undefined) {
          this.#core.setTask(t, { flow: { ...flow, approved: true } });
        }
        // 段やサブエージェントのコマンドも、ここを通る
        if (yes)
          watch.started(
            t.id,
            call,
            () => actor.agent.sessionOf(session)?.tool(asText(call['toolCallId']))?.['status'],
          );
        return yes;
      },
      onPassed: (call) => this.#parts.permits.passed(who, w.dir, w.cwd, call, TOOLS[tool].name),
      onSwapped: (call) => this.#parts.permits.swapped(who, call, TOOLS[tool].name),
      onDone: (tool) => {
        if (isHome(w.place)) this.#parts.own.landed(t.id, this.#core.projectOf(t.project), tool);
        if (keep !== null && tool['kind'] === 'edit')
          for (const f of placesIn(w.dir, tool)) keep.edited(f);
        watch.ended(t.id, tool);
      },
      ...(t.flow === undefined ? {} : { flow: this.#flowOf(t) }),
      goals: t.rounds !== undefined,
    });
    if (actor.note !== '') this.#core.setTask(t, { warn: actor.note });
    watch.join(
      t.id,
      w,
      () => this.#parts.actors.running.get(t.id) === actor,
      () => actor.session?.backs.going === true,
    );
    models.keepTool(t.project, t.place, tool);
    const said = [stoppedBacksNote(behind), text, fitted].filter((x) => x !== '').join('\n\n');
    const order = said === '' ? '' : `\n今回の指示:\n${said}`;
    return { actor, text: (await this.#taskText(t, w)) + order };
  }

  /** 承認した計画を1回だけ使い、進み具合を記録に残す */
  #flowOf(t: Task): NonNullable<ActorOptions['flow']> {
    return {
      admit: () => {
        const { flow, report } = t;
        if (flow?.approved !== true) return null;
        this.#core.setTask(t, { flow: { ...flow, approved: false } });
        return report?.plan ?? [];
      },
      onChange: (run) => this.#core.setTask(t, { flow: { approved: false, run } }),
    };
  }

  async #talk(actor: Actor, t: Task, text: string): Promise<Talked> {
    const { fixed } = this.#parts.guides;
    const done =
      t.flow === undefined
        ? await this.#parts.actors.converse(
            actor,
            text,
            { full: (key) => reportRuleOf(fixed, key) },
            (said, key) => readReport(said, key),
          )
        : await talkWithFlow(actor, t, text, (key) => reportRuleOf(fixed, key, true));
    this.#parts.orders.keepSteps(t, actor);
    // 止め終わる前に報告が届いても、停止を優先する
    const { halt } = this.#core.taskOf(t.id);
    if (halt !== null) throw new Fail(halt);
    return done;
  }

  /**
   * 始まらなかった承認は、次に持ち越さない。
   * できるまで繰り返す作業は、始める操作がそのまま承認なので、文を渡す前に止まったのなら、再開した時に繰り返しで始める
   */
  #spend(t: Task): void {
    if (t.flow?.approved === true) this.#core.setTask(t, { flow: { ...t.flow, approved: false } });
  }

  #said(t: Task, { raw, marks, thought }: Spoken): void {
    this.#core.log(t.project, t.id, 'manager', raw, { marks, thought });
  }

  /** 途中で終わった時も、そこまでの会話を残す */
  #keepHalf(t: Task, actor: Actor | null): void {
    if (actor?.session === undefined || actor.session === null) return;
    const half = joined([spoken(actor.session)], '');
    if (half.raw !== '' || half.marks.length > 0) this.#said(t, half);
    actor.session.clear();
    this.#parts.orders.keepSteps(t, actor);
  }

  async #runTask(t: Task, order: string): Promise<void> {
    let talking: Actor | null = null;
    let sent = false;
    try {
      const w = await this.#parts.areas.ensureArea(t);
      // 作業用コピーを作る間に止められた。準備コマンドは始めない
      const early = this.#core.taskOf(t.id).halt;
      if (early !== null) throw new Fail(early);
      await this.#prepare(t, w);
      if (t.halt !== null) throw new Fail(t.halt);
      const begun = await this.#taskActor(t, w, order);
      // ここから結果の検査までの間に、コマンドが動いていない時の変更は、ツールの変更ではない
      const kept = this.#parts.areas.keepOf(w);
      if (kept !== null)
        this.#parts.areas.watch.follow(w.id, kept, w.dir, () => this.#parts.own.skipped(w));
      const { ...first } = begun;
      let { actor } = begun;
      actor.onTurn = () => this.#parts.orders.started(t);
      const goal = t.rounds !== undefined && t.flow?.approved === true ? t.rounds : null;
      let text = goal === null ? first.text : goalOrder(goal, first.text);
      // Kiroを起動する間に止められた
      const { halt } = this.#core.taskOf(t.id);
      if (halt !== null) throw new Fail(halt);
      this.#core.log(t.project, 'manager', t.id, text);
      this.#core.setTask(t, { state: 'running', begun: true });
      talking = actor;
      sent = true;
      let done = await this.#talk(actor, t, text);
      /**
       * 止めた応答の途中で、指示がもう読まれていた。渡す指示は残っていないが、報告もない。
       * Kiroが、止める求めと読んだ知らせのどちらを先に送るかに、頼らないようにする
       */
      const cutShort = (): boolean => actor.cut && !done.read.ok;
      // 応答の間に読まれなかった指示があれば、報告として扱う前に渡す
      while (this.#parts.orders.waiting(t) || cutShort()) {
        this.#said(t, done);
        actor.session?.clear();
        const { cut } = actor;
        actor.cut = false;
        const waiting = this.#parts.orders.waiting(t);
        const orders = waiting ? this.#parts.orders.take(t, cut ? 'cut' : 'after') : [];
        text = !waiting ? READ_BEFORE_CUT : cut ? interrupted(orders) : afterward(orders);
        // 応答の間に、エージェントかhooksの設定を変えていた。同じ会話には渡せないので、記録を引き継いだ新しい会話で渡す。
        // 使うツールを変えた時は、今までどおり、この作業が止まるまで同じ会話で進める
        const { models } = this.#parts;
        const same = models.toolToStart(t.project, t.place, t.chat) === actor.tool;
        if (same && this.#recast(actor, t)) {
          talking = null;
          ({ actor, text } = await this.#taskActor(t, w, text));
          actor.onTurn = () => this.#parts.orders.started(t);
          const { halt: stopped } = this.#core.taskOf(t.id);
          if (stopped !== null) throw new Fail(stopped);
          talking = actor;
        }
        this.#core.log(t.project, 'manager', t.id, text);
        done = await this.#talk(actor, t, text);
      }
      talking = null;
      actor.cut = false;
      this.#spend(t);
      const { read, open } = done;
      // 報告を書いている途中で応答が終わることがある。まだ読めていなければ、初めから読み直す
      actor.seen = read.ok ? (actor.session?.text.length ?? 0) : 0;
      actor.onLate = (late) => {
        const waiting = t.state === 'check' || t.state === 'ready' || t.state === 'unread';
        if (!waiting || t.checking) return;
        this.#core.log(t.project, t.id, 'manager', `${late.body}\n\n（返信の後に届いた報告）`);
        void this.#received(t, w, late, 0);
      };
      this.#said(t, done);
      await this.#received(t, w, read, open);
    } catch (e) {
      this.#keepHalf(t, talking);
      await this.#parts.actors.stopActor(t.id);
      // 後片付けの間に停止が押されることもある。待った後で見る
      const { halt } = t;
      const why = halt ?? reasonOf(e);
      const stuck = halt === null && talking?.cut === true;
      const goOn = this.#goOn.delete(t.id);
      if (sent || t.rounds === undefined) this.#spend(t);
      this.#core.setTask(t, { halt: null });
      if (t.state === 'dropped') return;
      this.#core.setTask(t, { state: 'stopped', why });
      if (this.#core.closing) return;
      if (goOn) {
        this.#parts.queue.add(t, CARRY_ON);
        return;
      }
      if (stuck) {
        this.#stuck.add(t.id);
        this.#parts.queue.add(t, '');
        return;
      }
      if (halt === null && isPassing(e) && this.#parts.lead.mayRetry(t)) {
        this.#core.setTask(t, { retried: true });
        this.#core.log(t.project, 'manager', 'main', `作業「${t.title}」は、${againText(e)}`, {
          task: t.id,
        });
        this.#parts.queue.add(t, GO_ON);
        return;
      }
      const text = `作業 ${t.id} が停止しました。理由: ${forTool(why)}。再開は利用者が行います。`;
      this.#parts.main.report(t, text, `作業「${t.title}」が停止しました。理由: ${why}`, {
        hold: halt !== null,
      });
      this.#core.waitsForUser(t);
    }
  }

  async #received(t: Task, w: Area, r: ReadReport | Unread, open: number): Promise<void> {
    // 前の質問への返事の案は、新しい報告には合わない
    if (t.proposal !== null) this.#core.setTask(t, { proposal: null });
    if (!r.ok) {
      this.#core.setTask(t, { state: 'unread', why: `決められた形式の報告がない（${r.why}）` });
      if (t.led === true) {
        const [last] = this.#core.messages((m) => m.project === t.project && m.who === t.id, 1);
        this.#parts.main.report(
          t,
          `作業 ${t.id} の報告を読み取れませんでした（${r.why}）。終わっていれば、報告だけをもう一度書くよう "send" で伝えてください。返信の終わり:\n${(last?.text ?? '').slice(-1500)}`,
          `作業「${t.title}」の報告を読み取れませんでした。`,
        );
      }
      return;
    }
    const { report } = r;
    this.#core.setTask(t, { retried: undefined });
    // ワークスペースに入れるはずだったファイルは、報告と一緒に、メインセッションに任せ直してもらう
    const stray = this.#parts.own.strayed(this.#core.projectOf(t.project), t.id);
    if (stray !== '') this.#parts.main.inform(t.project, stray, '', true, { task: t.id });
    const why = report.status === 'blocked' ? report.summary : '';
    const state = stateAfterReport(t.kind, report);
    if (state === 'check') {
      this.#core.setTask(t, { report, why, state });
      await this.#parts.checks.inspect(t, w, open);
      return;
    }
    if (state === 'done') {
      const result = r.body === '' ? report.summary : r.body;
      this.#core.setTask(t, { report, why, state, result });
      // 終わった調査には、もう何も送れない。裏で動かしたままのコマンドも、ここで終える
      void this.#parts.actors.stopActor(t.id);
      const from = `調査 ${t.id}（${this.#core.placeName(t)}「${t.title}」）が終わりました`;
      const body = `${report.summary}\n${cut(result, MAX_RESULT)}`;
      this.#parts.main.report(t, `${from}: ${body}`, `調査「${t.title}」が完了しました: ${body}`);
      return;
    }
    this.#core.setTask(t, { report, why, state });
    if (
      state === 'plan' &&
      report.plan !== undefined &&
      this.#parts.permits.eases(t.project, 'flow')
    ) {
      this.#core.log(
        t.project,
        'manager',
        'main',
        `作業「${t.title}」のワークフローを、自動承認の範囲で、承認を待たずに開始します: ${report.summary}`,
        { task: t.id },
      );
      const flow = { approved: true, run: null };
      this.#parts.queue.add(t, planApproved(report.plan), { flow });
      return;
    }
    if (state === 'plan') {
      const text = `作業 ${t.id} が、ワークフローの計画を出しました: ${report.summary} 承認は利用者が行います。`;
      const shown = `作業「${t.title}」が、ワークフローの計画を出しました: ${report.summary}`;
      this.#parts.main.report(t, text, shown, { hold: true });
      this.#core.waitsForUser(t);
      return;
    }
    if (report.status === 'blocked') {
      const said = `続行できないと報告しました: ${report.summary}`;
      this.#parts.main.report(t, `作業 ${t.id} は${said}`, `作業「${t.title}」が、${said}`);
      this.#core.waitsForUser(t);
      return;
    }
    const choices = report.options.length > 0 ? `\n選択肢: ${report.options.join(' / ')}` : '';
    const from = `作業 ${t.id}（${this.#core.placeName(t)}）`;
    this.#parts.main.report(
      t,
      `${from}からの質問: ${report.question}${choices}\n状況: ${report.summary}`,
      `作業「${t.title}」からの質問: ${report.question}`,
    );
    this.#core.waitsForUser(t);
  }

  #send(t: Task, text: string, own: boolean): void {
    must(text.trim() !== '', '内容を入力してください。', 'text');
    must(!isLive(t.state) && !t.checking, 'この作業は実行中です。終わってから送信してください。');
    must(t.state !== 'dropped', 'この作業は、もう中止しています。');
    must(t.state !== 'proposed', 'まだ開始していません。開始してから送信してください。');
    must(isOpen(t.state) || t.state === 'queued', 'この作業は、もう完了しています。');
    if (t.state === 'plan' && t.next === undefined) this.#mustFlow(t);
    const said = text.trim();
    const { since } = t;
    this.#core.log(t.project, own ? 'user' : 'lead', t.id, said);
    this.#parts.queue.add(t, said, { proposal: null });
    this.#parts.plans.answered(t);
    if (own) {
      this.#parts.main.report(
        t,
        `利用者が作業 ${t.id} に直接伝えました: ${said}`,
        `作業「${t.title}」に送信しました: ${said}`,
        { asked: since },
      );
    } else this.#core.chose(t, since, `に送信しました: ${said}`);
  }

  tell({ id, text, step }: Ops['tell']): void {
    const t = this.#core.taskOf(id);
    if (!isLive(t.state)) {
      must(!t.checking, '変更とテストを検査しています。検査が終わってから送信してください。');
      must(t.state !== 'proposed', 'まだ開始していません。開始してから送信してください。');
      this.#send(t, text, true);
      return;
    }
    const said = text.trim();
    must(said !== '', '内容を入力してください。', 'text');
    must(t.halt === null, 'この作業は、停止の途中です。停止が終わってから送信してください。');
    this.#parts.orders.give(t, 'user', said, step);
    this.#parts.main.report(
      t,
      `利用者が作業 ${t.id} に直接伝えました: ${said}`,
      `作業「${t.title}」に送信しました: ${said}`,
      { hold: true },
    );
  }

  /** 今の応答を止める。止まったら、読まれていない指示を、すぐに次の文として渡す */
  cut({ id }: Ops['cut']): void {
    const t = this.#core.taskOf(id);
    must(isLive(t.state) && t.halt === null, 'この作業は実行中ではありません。');
    must(this.#parts.orders.waiting(t), '渡していない指示はありません。');
    const actor = this.#parts.actors.running.get(id);
    const session = actor?.session;
    must(
      session?.turn === true && actor?.flows.active === false && t.flow?.approved !== true,
      '今は止められません。応答が終わった後に渡します。',
    );
    if (actor.cut) return;
    actor.cut = true;
    session.cancel();
    for (const a of this.#parts.permits.asks.values())
      if (a.view.actor === id) a.answer(false, '指示を渡すため中止');
    this.#core.touch();
    const { turns } = session;
    setTimeout(() => {
      if (!actor.agent.dead && actor.cut && session.turn && session.turns === turns)
        actor.agent.abort(new Fail(CUT_STUCK));
    }, CUT_MS).unref();
  }

  answer({ id, text }: Ops['answer']): void {
    this.#send(this.#core.taskOf(id), text, true);
  }

  sendProposal({ id, text }: Ops['sendProposal']): void {
    const t = this.#core.taskOf(id);
    const proposal = found(t.proposal, 'メインセッションの返信案は、もうありません。');
    this.#send(t, text, text.trim() !== proposal.trim());
  }

  dropProposal({ id }: Ops['dropProposal']): void {
    this.#core.setTask(this.#core.taskOf(id), { proposal: null });
  }

  /** 今のツールで、ワークフローを使えるか */
  mayFlow(t: Task): boolean {
    return TOOLS[this.#core.toolOf(this.#core.placeOf(t.place))].can.flows;
  }

  /** 計画を待つ間に、ワークフローを使えないツールに変わっていれば、承認も計画の変更もできない */
  #mustFlow(t: Task): void {
    const { name } = TOOLS[this.#core.toolOf(this.#core.placeOf(t.place))];
    must(
      this.mayFlow(t),
      `${name}ではワークフローを使えないため、この計画は開始も変更もできません。「ワークフローを使わずに進める」を選ぶか、この作業を中止してください。`,
    );
  }

  answerPlan({ id, yes }: Ops['answerPlan']): void {
    const t = this.#core.taskOf(id);
    const { since, report } = t;
    must(t.state === 'plan' && t.next === undefined, 'この計画の確認は、もう終わっています。');
    const plan = found(report?.plan, '計画の内容が見つかりません。');
    if (yes) this.#mustFlow(t);
    const flow = { approved: yes, run: null };
    this.#parts.queue.add(t, yes ? planApproved(plan) : NO_FLOW, { flow });
    this.#core.chose(
      t,
      since,
      yes ? 'の計画を承認しました。' : 'をワークフローを使わずに進めます。',
    );
    // 進め方が決まらずに止まった計画は、ほかのカードに答えた時と同じに、また任せる
    this.#parts.plans.answered(t);
  }

  resume({ id }: Ops['resume']): void {
    const t = this.#core.taskOf(id);
    must(t.state === 'stopped' && t.next === undefined, 'この作業は停止していません。');
    const { since } = t;
    this.#core.setTask(t, { retried: undefined });
    this.#parts.queue.add(t, t.begun ? GO_ON : '');
    const over = t.rounds !== undefined && t.flow?.approved !== true;
    this.#core.chose(
      t,
      since,
      over ? 'を再開しました。繰り返しは使わず、ふつうの進め方で続けます。' : 'を再開しました。',
    );
    this.#parts.plans.answered(t);
  }

  /** 計画の再開に合わせて続ける。まだ止め終わっていなければ、止まった後に続ける */
  carryOn(t: Task): void {
    if (t.state === 'stopped') this.#parts.queue.add(t, CARRY_ON);
    else if (isLive(t.state) && t.halt !== null) this.#goOn.add(t.id);
  }

  async stop({ id }: Ops['stop']): Promise<void> {
    const t = this.#core.taskOf(id);
    if (!isLive(t.state) && !t.checking && t.next !== undefined) {
      const { since } = t;
      this.#parts.queue.rest(t, STOPPED);
      // 承認しただけのワークフローの計画は、停止にはならず、計画のカードに戻る
      const back = this.#core.taskOf(id).state === 'plan';
      this.#core.chose(
        t,
        since,
        back
          ? 'の順番待ちをやめました。計画は、もう一度確認してください。'
          : 'の順番待ちをやめて、停止しました。',
      );
      this.#core.waitsForUser(t);
      return;
    }
    must(isLive(t.state) || t.checking, 'この作業は実行中ではありません。');
    const command = this.#parts.checks.commands.get(id);
    if (command !== undefined) killTree(command.pid);
    if (!isLive(t.state)) {
      // 確認の途中。結果は使わず、再確認せるようにする
      this.#core.setTask(t, {
        checking: false,
        check: noCheck('検査を途中で停止しました。「もう一度検査」で、やり直せます。'),
      });
      // 検査の後に渡すはずだった指示も、動き出さないようにする
      if (t.next !== undefined) {
        this.#parts.queue.rest(t, STOPPED);
        this.#core.waitsForUser(t);
      }
      return;
    }
    this.#goOn.delete(id);
    this.#core.setTask(t, { halt: STOPPED });
    const session = this.#parts.actors.running.get(id)?.session;
    if (session?.turn === true) session.cancel();
    await this.#parts.actors.stopActor(id);
  }

  asDone({ id }: Ops['asDone']): void {
    const t = this.#core.taskOf(id);
    must(t.state === 'unread' && !t.checking, '報告を読み取れなかった作業だけで使える操作です。');
    this.#parts.queue.mustBeTold(t);
    const summary = '返事を読んで、完了と判断しました';
    const report = { status: 'done', summary, question: '', options: [] } as const;
    const { since } = t;
    this.#core.setTask(t, { report: { ...report, options: [] }, why: '' });
    if (t.kind === 'research') {
      const [last] = this.#core.messages((m) => m.project === t.project && m.who === t.id, 1);
      this.#core.setTask(t, { state: 'done', result: last?.text ?? '' });
      void this.#parts.actors.stopActor(id);
      this.#parts.main.report(
        t,
        `調査 ${id} は、利用者が返事を読んで、完了と判断しました。\n${cut(t.result, MAX_RESULT)}`,
        `調査「${t.title}」を完了にしました。`,
        { asked: since },
      );
      return;
    }
    this.#core.setTask(t, { state: 'check' });
    this.#core.chose(t, since, 'は終わっていると判断しました。変更とテストを検査します。');
    this.#parts.plans.answered(t);
    void this.#parts.checks.inspect(t, this.#core.areaOf(t), 0);
  }
}
