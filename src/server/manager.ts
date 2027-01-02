// このアプリ。部分を組み立てて、起動と終了の順番を決める。
import fs from 'node:fs';
import path from 'node:path';
import { FIRST_PROJECT } from '../shared/names.ts';
import { flowActive, isLive } from '../shared/states.ts';
import type {
  AttachedFile,
  FileContent,
  FoundAll,
  Part,
  TermEvent,
  Thought,
  View,
} from '../shared/types.ts';
import { RuleBook } from './approvals/book.ts';
import { Advisor } from './approvals/advisor.ts';
import { Permits } from './approvals/permits.ts';
import { Agreements } from './changes/agreements.ts';
import { Areas } from './changes/areas.ts';
import { Checks } from './changes/checks.ts';
import { Undo } from './changes/undo.ts';
import { Core } from './common/core.ts';
import type { ManagerOptions } from './common/core.ts';
import { killTree, procs, same } from './common/proc.ts';
import { CLOSED, mainId, now } from './common/values.ts';
import { Actors } from './agents/actors.ts';
import { Guides } from './agents/guides.ts';
import { Models } from './agents/models.ts';
import { doOp } from './ops.ts';
import type { Doable, Doer } from './ops.ts';
import type { Json } from './common/json.ts';
import { Overview } from './overview.ts';
import type { Parts } from './parts.ts';
import { browse } from './projects/browse.ts';
import { Kit } from './projects/kit.ts';
import { homeDir } from './projects/place.ts';
import { Moves } from './projects/moves.ts';
import { Places } from './projects/places.ts';
import { Projects } from './projects/projects.ts';
import { Removal } from './projects/removal.ts';
import { SettingsKeeper } from './projects/settings.ts';
import { LaterList } from './projects/later.ts';
import { Memory } from './projects/memory.ts';
import { Finder } from './find.ts';
import { HandedFiles } from './sessions/handed.ts';
import { Asides } from './sessions/aside.ts';
import { Attached } from './sessions/attached.ts';
import { Jobs } from './sessions/jobs.ts';
import { Lead } from './sessions/lead.ts';
import { MainSession } from './sessions/main.ts';
import { Own } from './sessions/own.ts';
import { Plans } from './sessions/plans.ts';
import { Orders } from './sessions/orders.ts';
import { Queue } from './sessions/queue.ts';
import { Replies } from './sessions/replies.ts';
import { Starts } from './sessions/starts.ts';
import { Tasks } from './sessions/tasks.ts';
import { Terms } from './terminal/terms.ts';

const INTERRUPTED = '前回、このアプリかPCが作業の途中で終了しました';

/** 部分どうしは互いに呼び合うので、入れ物を先に作り、順に入れる */
function build(o: ManagerOptions): Parts {
  const core = new Core(o);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 下で、すべての部分を入れる
  const parts = { core } as Parts;
  const rest: Omit<Parts, 'core'> = {
    actors: new Actors(parts),
    permits: new Permits(parts),
    book: new RuleBook(parts),
    advisor: new Advisor(parts),
    asides: new Asides(parts),
    projects: new Projects(parts),
    moves: new Moves(parts),
    removal: new Removal(parts),
    memory: new Memory(parts),
    later: new LaterList(parts),
    places: new Places(parts),
    settings: new SettingsKeeper(parts),
    guides: new Guides(parts),
    models: new Models(parts),
    kit: new Kit(parts.core),
    main: new MainSession(parts),
    jobs: new Jobs(parts),
    lead: new Lead(parts),
    plans: new Plans(parts),
    own: new Own(parts),
    handed: new HandedFiles(parts),
    attached: new Attached(parts),
    queue: new Queue(parts),
    replies: new Replies(parts),
    orders: new Orders(parts),
    starts: new Starts(parts),
    tasks: new Tasks(parts),
    areas: new Areas(parts),
    undo: new Undo(parts),
    checks: new Checks(parts),
    agreements: new Agreements(parts),
    terms: new Terms(parts),
    overview: new Overview(parts),
  };
  return Object.assign(parts, rest);
}

/** 画面から頼める操作を、受け持つ部分へ渡す */
const doerOf = (p: Parts): Doer => ({
  permit: (a) => p.permits.permit(a),
  lookLearn: (a) => p.permits.lookLearn(a),
  setAuto: (a) => p.permits.setAuto(a),
  say: (a) => p.main.say(a),
  resumeMain: (a) => p.main.resumeMain(a),
  renewMain: async (a) => await p.main.renewMain(a),
  pack: async ({ project, task }) => await p.actors.pack(task ?? mainId(project)),
  askAside: async (a) => await p.asides.askAside(a),
  closeAside: (a) => p.asides.closeAside(a),
  memories: async ({ project }) => await p.actors.memories(mainId(project)),
  lookCode: async ({ project, task }) => await p.actors.lookCode(task ?? mainId(project)),
  backOut: async ({ project, task, id }) => await p.actors.backOut(task ?? mainId(project), id),
  stopBack: async ({ project, task, id }) => await p.actors.stopBack(task ?? mainId(project), id),
  moveBack: async ({ project, task, id }) => await p.actors.moveBack(task ?? mainId(project), id),
  stopMain: async (a) => await p.main.stopMain(a),
  approvePlan: async (a) => await p.plans.approvePlan(a),
  dropPlan: async (a) => await p.plans.dropPlan(a),
  resumePlan: (a) => p.plans.resumePlan(a),
  stopAll: async (a) => await p.plans.stopAll(a),
  resumeAll: (a) => p.plans.resumeAll(a),
  addLater: (a) => p.later.addLater(a),
  dropLater: (a) => p.later.dropLater(a),
  startLater: (a) => p.later.startLater(a),
  dropFile: (a) => p.attached.dropFile(a.project, a.id),
  setSeen: (a) => p.projects.setSeen(a),
  stopRequest: async (a) => await p.plans.stopRequest(a),
  setTrust: (a) => p.plans.setTrust(a),
  setRange: (a) => p.permits.setRange(a),
  lookRange: (a) => p.advisor.lookRange(a),
  askAdvice: (a) => p.advisor.askAdvice(a),
  closeAdvice: async (a) => await p.advisor.closeAdvice(a),
  setAutoKeep: (a) => p.permits.setAutoKeep(a),
  saveRule: (a) => p.book.saveRule(a),
  dropRule: (a) => p.book.dropRule(a),
  findRules: (a) => p.book.findRules(a),
  readRules: (a) => p.book.readRules(a),
  importRules: (a) => p.book.importRules(a),
  tryRule: (a) => p.book.tryRule(a),
  keepGoing: (a) => p.jobs.keepGoing(a),
  mergedAll: async (a) => await p.checks.mergedAll(a),
  newProject: (a) => p.projects.newProject(a),
  lookProject: async (a) => await p.projects.lookProject(a),
  nearby: (a) => p.places.nearby(a),
  browse: async (a) => await browse(a.dir, homeDir()),
  renameProject: (a) => p.projects.renameProject(a),
  moveProject: async (a) => await p.projects.moveProject(a),
  lookMove: async (a) => await p.moves.lookMove(a),
  relink: async (a) => await p.moves.relink(a),
  showProject: (a) => p.projects.showProject(a),
  deleteProject: async (a) => await p.removal.deleteProject(a),
  look: async (a) => await p.places.look(a),
  addPlace: async (a) => await p.places.addPlace(a),
  savePlace: async (a) => await p.places.savePlace(a),
  removePlace: (a) => p.places.removePlace(a),
  setSettings: (a) => p.settings.setSettings(a),
  guides: (a) => p.guides.guides(a),
  setGuide: (a) => p.guides.setGuide(a),
  setFixed: (a) => p.guides.setFixed(a),
  askFixed: (a) => p.guides.askFixed(a),
  closeFixed: async (a) => await p.guides.closeFixed(a),
  setProjectGuide: (a) => p.memory.setProjectGuide(a),
  setNote: (a) => p.memory.setNote(a),
  dropNote: (a) => p.memory.dropNote(a),
  loadModels: async (a) => await p.models.load(a),
  setTool: (a) => p.models.setTool(a),
  setPick: (a) => p.models.setPick(a),
  kit: (a) => p.kit.look(a),
  setAgent: (a) => p.kit.setAgent(a),
  setStandard: (a) => p.models.setStandard(a),
  setTheme: (a) => p.settings.setTheme(a),
  setPane: (a) => p.settings.setPane(a),
  setTree: (a) => p.settings.setTree(a),
  newSession: async (a) => await p.starts.newSession(a),
  approveStart: async (a) => await p.starts.approveStart(a),
  dropTask: (a) => p.starts.dropTask(a),
  answer: (a) => p.tasks.answer(a),
  tell: (a) => p.tasks.tell(a),
  cut: (a) => p.tasks.cut(a),
  sendProposal: (a) => p.tasks.sendProposal(a),
  dropProposal: (a) => p.tasks.dropProposal(a),
  answerPlan: (a) => p.tasks.answerPlan(a),
  resume: (a) => p.tasks.resume(a),
  stop: async (a) => await p.tasks.stop(a),
  asDone: (a) => p.tasks.asDone(a),
  recheck: (a) => p.checks.recheck(a),
  accept: (a) => p.checks.accept(a),
  merged: async (a) => await p.checks.merged(a),
  approveAgreement: async (a) => await p.agreements.approveAgreement(a),
  undo: (a) => p.undo.undo(a),
  redo: (a) => p.undo.redo(a),
  cleanup: async (a) => await p.areas.cleanup(a),
  openTerm: async (a) => await p.terms.openTerm(a),
  typeTerm: (a) => p.terms.typeTerm(a),
  resizeTerm: (a) => p.terms.resizeTerm(a),
  closeTerm: async (a) => await p.terms.closeTerm(a),
});

export class Manager {
  readonly #ops: Doer;
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(o: ManagerOptions) {
    fs.mkdirSync(path.join(o.data, 'agents'), { recursive: true });
    this.#parts = build(o);
    this.#core = this.#parts.core;
    this.#ops = doerOf(this.#parts);
  }

  /** 画面から届いた操作。削除しているプロジェクトのものは受け付けない */
  async do(op: Doable, a: Json): Promise<unknown> {
    this.#parts.removal.mustStay(a);
    return await doOp(this.#ops, op, a);
  }

  get root(): string {
    return this.#parts.settings.root;
  }
  /** 起動の時に指定された、既定のフォルダ。使わなかった時は、指定と理由を返す */
  startRoot(asked: string, first: string): { asked: string; why: string } | null {
    this.#parts.settings.startRoot(asked, first);
    return this.#parts.settings.kept;
  }
  /** このアプリを展開したフォルダの中にある、既定のフォルダかプロジェクト */
  riskyDir(): string | null {
    return this.#parts.overview.riskyDir();
  }
  /** temporaryは、今回だけのアドレスで開いているか */
  view(project: string, temporary = false): View {
    return this.#parts.overview.view(project, temporary);
  }
  /** 画面に渡していない、古い会話 */
  past(project: string, before: string, from = '', part?: Part): Pick<View, 'msgs' | 'older'> {
    return this.#parts.overview.past(project, before, from, part);
  }
  find(query: string): FoundAll {
    return new Finder(this.#core).find(query);
  }
  /** 画面から届いたファイル */
  attach(project: string, name: string, data: Buffer): AttachedFile {
    this.#parts.removal.mustStay({ project });
    return this.#parts.attached.add(project, name, data);
  }
  file(project: string, id: string): { data: Buffer; type: string } | null {
    return this.#parts.attached.read(project, id);
  }
  thought(id: string): Omit<Thought, 'id'> {
    return this.#parts.overview.thought(id);
  }
  async wait(rev: number, ms: number): Promise<void> {
    await this.#core.wait(rev, ms);
  }
  /** 作業が作成か変更したファイルの、今の中身 */
  content(id: string, file: string): FileContent {
    return this.#parts.areas.content(id, file);
  }
  /** 渡したファイルの中身 */
  given(project: string, id: string): FileContent {
    return this.#parts.attached.content(project, id);
  }
  /** ターミナルの今の画面と、その続きを渡す */
  watchTerm(id: string, tell: (e: TermEvent) => void): (() => void) | null {
    return this.#parts.terms.watch(id, tell);
  }
  async diff(id: string, file: string): Promise<string> {
    return await this.#parts.areas.diff(id, file);
  }

  /** 起動時に、前回の残りを片付け、動いていたものは「停止」にする */
  async recover(): Promise<void> {
    const left = this.#core.store.all('proc');
    const all = left.length > 0 ? await procs() : null;
    if (all !== null) {
      for (const p of left) {
        if (all.some((a) => same(a, p))) killTree(p.pid);
        this.#core.store.del('proc', p.id);
      }
    }
    this.#stopAll(INTERRUPTED);
    this.#parts.jobs.migrate();
    this.#parts.projects.markSeen();
    this.#parts.own.recover();
    this.#parts.attached.recover();
    this.#parts.permits.recover();
    // 初めの既定のフォルダを記録する。次に別の場所から起動しても、同じ所を使う
    if (this.#core.store.get('kv', 'settings') === undefined)
      this.#core.store.put('kv', this.#core.settings());
    await this.#parts.projects.findMoved();
    // 本番では、フォルダを利用者が選んで作る。全部外した後に、勝手に作り直すこともしない
    if (this.#core.options.sample && this.#core.store.all('project').length === 0)
      this.#parts.projects.makeFirst(FIRST_PROJECT.name, FIRST_PROJECT.folder);
    this.#parts.projects.renameOldFirst();
    await this.#parts.removal.resume();
  }

  #stopAll(why: string): void {
    for (const t of this.#core.store.all('task')) {
      if (isLive(t.state) || t.checking) this.#parts.plans.keepForResume(t);
      if (isLive(t.state)) this.#core.setTask(t, { state: 'stopped', why, halt: null });
      else {
        // 検査の途中で終わった。印が残ると、待っている指示が、いつまでも始まらない
        if (t.checking) this.#core.setTask(t, { checking: false });
        // 前の版の記録には、終わったのに指示の残った作業がある
        if (t.next !== undefined && (t.state === 'done' || t.state === 'dropped'))
          this.#core.setTask(t, { next: undefined });
        else if (t.next !== undefined && !this.#parts.queue.planned(t))
          this.#parts.queue.rest(t, why);
      }
      // Kiroはもう動いていない。途中のワークフローも、続きからは動かない
      const { flow } = t;
      if (flow?.run && flowActive(flow.run)) {
        const run = { ...flow.run, state: 'aborted' as const, ended: now() };
        this.#core.setTask(t, { flow: { approved: false, run } });
      }
    }
    for (const p of this.#core.store.all('project')) {
      this.#parts.plans.halt(p.id, why);
      this.#parts.lead.calm(p.id, 'restart');
      if (p.main === 'running') this.#core.setProject(p, { main: 'stopped', mainWhy: why });
    }
  }

  async close(): Promise<void> {
    if (this.#core.closing) return;
    this.#core.closing = true;
    for (const p of this.#parts.checks.commands.values()) killTree(p.pid);
    // 応答の途中なら、計画と一緒に止めたことを、先に残す
    for (const p of this.#core.store.all('project')) this.#parts.plans.halt(p.id, CLOSED);
    for (const t of this.#core.store.all('task')) {
      if (!isLive(t.state)) continue;
      this.#parts.plans.keepForResume(t);
      t.halt = CLOSED;
    }
    await Promise.all(
      [...this.#parts.actors.running.keys()].map(
        async (id) => await this.#parts.actors.stopActor(id),
      ),
    );
    await this.#parts.terms.closeAll();
    this.#stopAll(CLOSED);
  }
}
