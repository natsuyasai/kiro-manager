// 始まった作業のセッション。指示を渡し、報告を受け取る。
import path from 'node:path';
import { isLive, isOpen, stateAfterReport } from '../../shared/states.ts';
import type { Area, Message, Ops, Task } from '../../shared/types.ts';
import { noCheck } from '../changes/checks.ts';
import type { Core } from '../common/core.ts';
import { Fail, found, must, reasonOf } from '../common/errors.ts';
import { WIN, killTree } from '../common/proc.ts';
import { cut } from '../common/text.ts';
import { placesIn } from '../common/values.ts';
import type { Actor } from '../kiro/actors.ts';
import { readReport, reportRule } from '../kiro/blocks.ts';
import type { ReadReport, Unread } from '../kiro/blocks.ts';
import { taskHandover, taskParts } from '../kiro/prompts.ts';
import type { Parts } from '../parts.ts';

const MAX_RESULT = 8000;

export class Tasks {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  async #taskText(t: Task, a: Area): Promise<string> {
    const parts = taskParts({
      task: t,
      project: this.#core.projectOf(t.project),
      place: this.#core.placeOf(t.place),
      mode: a.mode,
      agreement: this.#parts.agreements.giveAgreement(t, a),
      windows: WIN,
    });
    const intro = `${this.#parts.guides.fill('task', parts)}\n`;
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

  begin(t: Task, order: string, change: Partial<Task> = {}): void {
    this.#parts.starts.slot();
    this.#parts.starts.mustBeAlone(t);
    // 止まる前に受け取って、まだ渡していない指示も渡す
    const text = [...(t.queued ?? []), order].filter((x) => x !== '').join('\n\n');
    this.#core.setTask(t, {
      ...change,
      queued: [],
      state: 'preparing',
      why: '',
      proposal: null,
      check: null,
      halt: null,
    });
    void this.#runTask(t, text);
  }

  async #prepare(t: Task, w: Area): Promise<void> {
    if (w.prepared) return;
    const { prepare } = this.#core.placeOf(t.place);
    const { ok, out } = await this.#parts.checks.command(t.id, prepare, w.cwd);
    this.#core.setTask(t, { prep: { ok, out } });
    if (!ok) throw new Fail('準備コマンドが失敗した', prepare);
    this.#core.store.put('area', Object.assign(w, { prepared: true }));
  }

  /** 作業の会話。なければ始めて、これまでの経過を文に足す */
  async #taskActor(t: Task, w: Area, text: string): Promise<{ actor: Actor; text: string }> {
    const old = this.#parts.actors.running.get(t.id);
    if (old !== undefined && !old.agent.dead) return { actor: old, text };
    await this.#parts.actors.stopActor(t.id);
    const who = { actor: t.id, project: t.project, label: this.#core.placeName(t) };
    const keep = this.#parts.areas.keepOf(w);
    const agreements = path.join(this.#core.options.data, 'agreements');
    const actor = await this.#parts.actors.startActor(
      t.id,
      w.cwd,
      async (tool) => {
        const { remember } = this.#core.taskOf(t.id);
        const edits = w.mode === 'read' ? 'read' : 'free';
        return await this.#parts.permits.decide(
          who,
          { root: w.dir, remember, edits, reads: [agreements] },
          w.cwd,
          tool,
          keep,
        );
      },
      (tool) => {
        if (keep === null || tool['kind'] !== 'edit') return;
        for (const f of placesIn(w.dir, tool)) keep.edited(f);
      },
    );
    if (actor.note !== '') this.#core.setTask(t, { warn: actor.note });
    const order = text === '' ? '' : `\n今回の指示:\n${text}`;
    return { actor, text: (await this.#taskText(t, w)) + order };
  }

  async #runTask(t: Task, order: string): Promise<void> {
    try {
      const w = await this.#parts.areas.ensureArea(t);
      await this.#prepare(t, w);
      if (t.halt !== null) throw new Fail(t.halt);
      const { actor, ...first } = await this.#taskActor(t, w, order);
      let { text } = first;
      // Kiroを起動する間に止められた
      const { halt } = this.#core.taskOf(t.id);
      if (halt !== null) throw new Fail(halt);
      this.#core.log(t.project, 'manager', t.id, text);
      this.#core.setTask(t, { state: 'running', begun: true });
      let done = await this.#parts.actors.converse(actor, text, reportRule, readReport);
      // 応答の間に利用者が書いた指示があれば、報告として扱う前に渡す
      while ((t.queued ?? []).length > 0) {
        this.#core.log(t.project, t.id, 'manager', done.raw);
        text = `利用者からの追加の指示です。これまでの内容に加えて進め、もう一度報告してください。\n${(t.queued ?? []).join('\n\n')}`;
        this.#core.setTask(t, { queued: [] });
        this.#core.log(t.project, 'manager', t.id, text);
        done = await this.#parts.actors.converse(actor, text, reportRule, readReport);
      }
      const { read, raw, open } = done;
      actor.seen = actor.session?.text.length ?? 0;
      actor.onLate = (late) => {
        const waiting = t.state === 'check' || t.state === 'ready' || t.state === 'unread';
        if (!waiting || t.checking) return;
        this.#core.log(t.project, t.id, 'manager', `${late.body}\n\n（返信の後に届いた報告）`);
        void this.#received(t, w, late, 0);
      };
      this.#core.log(t.project, t.id, 'manager', raw);
      await this.#received(t, w, read, open);
    } catch (e) {
      const { halt } = t;
      const why = halt ?? reasonOf(e);
      await this.#parts.actors.stopActor(t.id);
      this.#core.setTask(t, { halt: null });
      if (t.state === 'dropped') return;
      this.#core.setTask(t, { state: 'stopped', why });
      if (this.#core.closing) return;
      const text = `作業 ${t.id} が停止しました。理由: ${why}。再開は利用者が行います。`;
      this.#parts.main.report(t, text, `作業「${t.title}」が停止しました。理由: ${why}`, {
        hold: halt !== null,
      });
      this.#core.waitsForUser(t);
    }
  }

  async #received(t: Task, w: Area, r: ReadReport | Unread, open: number): Promise<void> {
    if (!r.ok) {
      this.#core.setTask(t, { state: 'unread', why: `決められた形式の報告がない（${r.why}）` });
      return;
    }
    const { report } = r;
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
      const from = `調査 ${t.id}（${this.#core.placeName(t)}「${t.title}」）が終わりました`;
      const body = `${report.summary}\n${cut(result, MAX_RESULT)}`;
      this.#parts.main.report(t, `${from}: ${body}`, `調査「${t.title}」が完了しました: ${body}`);
      return;
    }
    this.#core.setTask(t, { report, why, state });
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
    must(isOpen(t.state), 'この作業は、もう完了しています。');
    const said = text.trim();
    const { since } = t;
    this.begin(t, said);
    if (own) {
      this.#parts.main.report(
        t,
        `利用者が作業 ${t.id} に直接伝えました: ${said}`,
        `作業「${t.title}」に送信しました: ${said}`,
        { asked: since },
      );
    } else this.#core.chose(t, since, `に送信しました: ${said}`);
  }

  tell({ id, text }: Ops['tell']): void {
    const t = this.#core.taskOf(id);
    if (!isLive(t.state)) {
      must(!t.checking, '変更とテストを検査しています。検査が終わってから送信してください。');
      must(t.state !== 'proposed', 'まだ開始していません。開始してから送信してください。');
      this.#send(t, text, true);
      return;
    }
    const said = text.trim();
    must(said !== '', '内容を入力してください。', 'text');
    must(t.halt === null, 'この作業は停止しています。停止した後に送信してください。');
    this.#core.setTask(t, { queued: [...(t.queued ?? []), said] });
    this.#parts.main.report(
      t,
      `利用者が作業 ${t.id} に直接伝えました: ${said}`,
      `作業「${t.title}」に送信しました: ${said}`,
      { hold: true },
    );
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

  resume({ id }: Ops['resume']): void {
    const t = this.#core.taskOf(id);
    must(t.state === 'stopped', 'この作業は停止していません。');
    const { since } = t;
    this.begin(t, '続きから進めてください。');
    this.#core.chose(t, since, 'を再開しました。');
  }

  async stop({ id }: Ops['stop']): Promise<void> {
    const t = this.#core.taskOf(id);
    must(isLive(t.state) || t.checking, 'この作業は実行中ではありません。');
    const command = this.#parts.checks.commands.get(id);
    if (command !== undefined) killTree(command.pid);
    if (!isLive(t.state)) {
      // 確認の途中。結果は使わず、再確認せるようにする
      this.#core.setTask(t, {
        checking: false,
        check: noCheck('検査を途中で停止しました。「もう一度検査」で、やり直せます。'),
      });
      return;
    }
    this.#core.setTask(t, { halt: 'あなたが停止しました' });
    const session = this.#parts.actors.running.get(id)?.session;
    if (session?.turn === true) session.cancel();
    await this.#parts.actors.stopActor(id);
  }

  asDone({ id }: Ops['asDone']): void {
    const t = this.#core.taskOf(id);
    must(t.state === 'unread' && !t.checking, '報告を読み取れなかった作業だけで使える操作です。');
    const summary = '利用者が返信を読み、作業が終わったと判断しました';
    const report = { status: 'done', summary, question: '', options: [] } as const;
    const { since } = t;
    this.#core.setTask(t, { report: { ...report, options: [] }, why: '' });
    if (t.kind === 'research') {
      const [last] = this.#core.messages((m) => m.project === t.project && m.who === t.id, 1);
      this.#core.setTask(t, { state: 'done', result: last?.text ?? '' });
      this.#parts.main.report(
        t,
        `調査 ${id} は、${summary}。\n${cut(t.result, MAX_RESULT)}`,
        `調査「${t.title}」を完了にしました。`,
        { asked: since },
      );
      return;
    }
    this.#core.setTask(t, { state: 'check' });
    this.#core.chose(t, since, 'は終わっていると判断しました。変更とテストを検査します。');
    void this.#parts.checks.inspect(t, this.#core.areaOf(t), 0);
  }
}
