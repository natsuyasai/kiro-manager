// このアプリ。利用者、メインセッション、作業のあいだの連絡をすべて受け持つ。
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  FIRST_PROJECT,
  folderOf,
  folderProblem,
  foldName,
  jobTitle,
  labelProblem,
  OLD_FIRST_NAME,
} from '../shared/names.ts';
import {
  PANE,
  paneWidth,
  currentJob,
  isLive,
  isOpen,
  lastJob,
  needsUser,
  STATE_LABEL,
  stateAfterCheck,
  stateAfterReport,
} from '../shared/states.ts';
import type {
  ActorView,
  Agreement,
  Area,
  Ask,
  ChangedFile,
  Check,
  CleanupPreview,
  Look,
  Message,
  Ops,
  Place,
  PlaceInput,
  Job,
  Project,
  Settings,
  Task,
  TaskState,
  Turn as Waiting,
  UndoResult,
  View,
} from '../shared/types.ts';
import { Agent } from './kiro/acp.ts';
import type { Session } from './kiro/acp.ts';
import { again, managerRule, readManager, readReport, reportRule } from './kiro/blocks.ts';
import type { Action, ReadReport, Unread } from './kiro/blocks.ts';
import { Bad, Fail, found, messageOf, must, reasonOf } from './common/errors.ts';
import * as Git from './changes/git.ts';
import { Keep } from './changes/keep.ts';
import { asList, asText, dig } from './common/json.ts';
import type { Json } from './common/json.ts';
import { countMcp } from './kiro/mcp.ts';
import { homeDir, look, realDir, systemDirs, within } from './projects/place.ts';
import type { Grounds } from './projects/place.ts';
import { inside } from './approvals/inside.ts';
import { AUTO, commandOf, filesOf, isCommand, judge } from './approvals/policy.ts';
import type { Scope, Verdict } from './approvals/policy.ts';
import { killTree, procs, same, WIN } from './common/proc.ts';
import { agreementNote, mainHandover, mainIntro, taskHandover, taskIntro } from './kiro/prompts.ts';
import type { Progress } from './kiro/prompts.ts';
import type { ProcRecord, Store } from './common/store.ts';
import { cut, decodeOutput } from './common/text.ts';

const TEST_MS = Number(process.env['KM_TEST_MS'] ?? 15 * 60_000);
const LATE_MS = Number(process.env['KM_LATE_MS'] ?? 4000);
const TOUCH_MS = 80;
const MAX_OUTPUT = 4_000_000;
const MAX_SHOWN = 20_000;
const MAX_RESULT = 8000;
const SHORT = 9;
/** 手が空いていても起動したままにするKiroの数。メインセッションと作業のそれぞれ */
const WARM = 3;
/** 使えない場所を続けて頼まれた時に、メインセッションへすぐ返す回数 */
const MAX_REFUSALS = 2;
const INTERRUPTED = '前回、このアプリかPCが作業の途中で終了しました';
const CLOSED = 'アプリを終了しました';

const now = (): string => new Date().toISOString();
const random = (): string => randomBytes(3).toString('hex');
const isMain = (id: string): boolean => id.startsWith('main-');
const realOr = (d: string): string => realDir(d) ?? d;
const mainId = (project: string): string => `main-${project}`;

export interface Kiro {
  cmd: string;
  pre: string[];
  version: string;
}

export interface ManagerOptions {
  store: Store;
  /** 記録を置くフォルダ */
  data: string;
  kiro: Kiro;
  practice: boolean;
  sample: boolean;
  /** 作業用コピーを置く場所の初めの値 */
  wtRoot: string;
  /** プロジェクトのフォルダを置く場所の初めの値 */
  root: string;
  /** サンプルで最初に送る文の例 */
  examples: string[];
  /** このアプリを展開したフォルダか */
  isUnpacked: (dir: string) => boolean;
}

interface Actor {
  id: string;
  agent: Agent;
  session: Session | null;
  busy: boolean;
  key: string;
  live: string;
  flow: boolean;
  note: string;
  procs: ProcRecord[];
  /** 最後に使った時刻 */
  used: number;
  /** 応答の中で読み終えた長さ */
  seen: number;
  lateTimer: NodeJS.Timeout | undefined;
  onLate: ((r: ReadReport) => void) | null;
}

interface PendingAsk {
  view: Ask;
  answer: (yes: boolean, by?: string) => void;
  /** 注意つきの編集を利用者が許可した時にすること */
  onYes: () => void;
}

interface Who {
  actor: string;
  project: string;
  label: string;
}

const noCheck = (note: string): Check => ({
  test: null,
  files: [],
  log: [],
  head: '',
  dirty: [],
  notes: [note],
  at: now(),
});

interface CommandResult {
  ok: boolean;
  out: string;
  ms: number;
}

type Turn<T> = { read: T | Unread; raw: string; open: number };

export class Manager {
  readonly #o: ManagerOptions;
  readonly #store: Store;
  readonly #actors = new Map<string, Actor>();
  readonly #asks = new Map<string, PendingAsk>();
  readonly #commands = new Map<string, ChildProcess>();
  readonly #waiters = new Set<() => void>();
  readonly #keeps = new Map<string, Keep>();
  readonly #refusals = new Map<string, number>();
  /** 応答が終わったら、続けて文を渡すプロジェクト */
  readonly #awake = new Set<string>();
  /** 自動承認がオンのプロジェクト。起動し直すとオフに戻るよう、記録には残さない */
  readonly #auto = new Set<string>();
  #touching: NodeJS.Timeout | null = null;
  #rev = 1;
  #closing = false;

  constructor(o: ManagerOptions) {
    this.#o = o;
    this.#store = o.store;
    fs.mkdirSync(path.join(o.data, 'agents'), { recursive: true });
  }

  // ── 画面への知らせ ──
  #touch(): void {
    if (this.#touching !== null) return;
    this.#touching = setTimeout(() => {
      this.#touching = null;
      this.#rev++;
      for (const wake of this.#waiters) wake();
      this.#waiters.clear();
    }, TOUCH_MS);
  }

  /** 画面が持っている版と違うものになるまで待つ */
  async wait(rev: number, ms: number): Promise<void> {
    if (this.#rev !== rev) return;
    await new Promise<void>((resolve) => {
      const wake = (): void => {
        clearTimeout(timer);
        this.#waiters.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.#waiters.add(wake);
    });
  }

  #log(
    project: string,
    who: string,
    to: string,
    text: string,
    { bad = '', ...about }: { bad?: string; task?: string; asked?: string } = {},
  ): void {
    const id = `m${String(this.#store.next('msg')).padStart(7, '0')}`;
    this.#store.put('msg', { id, project, who, to, text, bad, ...about, at: now() });
    this.#touch();
  }

  #messages(keep: (m: Message) => boolean, last: number): Message[] {
    return this.#store.all('msg', keep).slice(-last);
  }

  #settings(): Settings {
    // 前の版の記録にない項目は、初めの値で補う
    return {
      id: 'settings',
      max: 2,
      hooks: true,
      wtRoot: this.#o.wtRoot,
      root: this.#o.root,
      sendKey: 'enter',
      theme: 'system',
      pane: PANE.first,
      ...this.#store.get('kv', 'settings'),
    };
  }

  #place(id: string | null): Place {
    return found(
      this.#store.get('place', id ?? ''),
      'ワークスペースの記録が見つかりません。画面を再読み込みしてください。',
    );
  }
  #task(id: string): Task {
    return found(this.#store.get('task', id), '作業が見つかりません。');
  }
  #project(id: string): Project {
    return found(this.#store.get('project', id), 'プロジェクトが見つかりません。');
  }
  #area(t: Task): Area {
    return found(this.#store.get('area', t.area ?? ''), 'まだ開始していない作業です。');
  }
  #tasks(project: string): Task[] {
    return this.#store.all('task', (t) => t.project === project);
  }
  #places(project: string): Place[] {
    return this.#store.all('place', (p) => p.project === project);
  }
  #placeName(t: Task): string {
    return this.#store.get('place', t.place ?? '')?.name ?? t.look?.name ?? '';
  }

  #setTask(t: Task, change: Partial<Task>): void {
    const at = now();
    if (change.state !== undefined && change.state !== t.state) t.since = at;
    Object.assign(t, change, { at });
    this.#store.put('task', t);
    this.#touch();
  }
  #setProject(p: Project, change: Partial<Project>): void {
    const waits =
      change.main === 'stopped' || typeof change.finish === 'string' || Boolean(change.question);
    Object.assign(p, change, waits ? { mainAt: now() } : {});
    this.#store.put('project', p);
    this.#touch();
  }

  get root(): string {
    return this.#settings().root;
  }
  /** 起動の時に指定された、プロジェクトの保存先 */
  setRoot(root: string): void {
    this.setSettings({ ...this.#settings(), root });
  }

  // ── 起動時: 前回の残りを片付け、動いていたものは「停止」にする ──
  async recover(): Promise<void> {
    const left = this.#store.all('proc');
    const all = left.length > 0 ? await procs() : null;
    if (all !== null) {
      for (const p of left) {
        if (all.some((a) => same(a, p))) killTree(p.pid);
        this.#store.del('proc', p.id);
      }
    }
    this.#stopAll(INTERRUPTED);
    // 初めの保存先を記録する。次に別の場所から起動しても、同じ所を使う
    if (this.#store.get('kv', 'settings') === undefined) this.#store.put('kv', this.#settings());
    await this.#findMoved();
    if (this.#store.all('project').length === 0)
      this.#makeProject(FIRST_PROJECT.name, FIRST_PROJECT.folder);
    this.#renameOldFirst();
  }

  /** 前の版の初めのプロジェクトを、利用者が名前を決めていない時だけ、分かりやすい表示名にする。フォルダは変えない */
  #renameOldFirst(): void {
    const taken = this.#store.all('project', (p) => p.name === FIRST_PROJECT.name).length > 0;
    const [old] = this.#store.all(
      'project',
      (p) => p.name === OLD_FIRST_NAME && folderOf(p.dir) === OLD_FIRST_NAME && p.named !== true,
    );
    if (old !== undefined && !taken) this.#setProject(old, { name: FIRST_PROJECT.name });
  }

  /** 利用者が動かしたプロジェクトのフォルダを、今の保存先から見つけて記録を直す。フォルダには触らない */
  async #findMoved(): Promise<void> {
    const old = this.#settings();
    // 保存先ごと動かされていて、初めの値の場所にフォルダがあれば、そちらを使う
    if (!fs.existsSync(old.root) && fs.existsSync(this.#o.root)) this.setRoot(this.#o.root);
    const { root } = this.#settings();
    const all = this.#store.all('project');
    for (const p of all) {
      if (fs.existsSync(p.dir)) continue;
      const dir = realDir(path.join(root, folderOf(p.dir)));
      if (dir === null || path.dirname(dir) !== realDir(root)) continue;
      if (all.some((x) => foldName(x.dir) === foldName(dir))) continue;
      await this.#relocate(p, dir);
    }
  }

  /** プロジェクトのフォルダの場所が変わった後に、その中を指していた記録もそろえて直す */
  async #relocate(p: Project, dir: string): Promise<void> {
    const from = p.dir;
    const moved = (at: string): string =>
      within(from, at) ? path.join(dir, path.relative(from, at)) : at;
    const gitMoved = (g: Place['git']): Place['git'] =>
      g === null ? null : { ...g, top: moved(g.top) };
    for (const x of this.#store.all('place', (y) => within(from, y.dir))) {
      const place = { ...x, dir: moved(x.dir), git: gitMoved(x.git) };
      this.#store.put('place', place);
      // 作業用コピーは別の場所に残っているので、元のリポジトリとのつながりだけを直す
      const copies = this.#store.all(
        'area',
        (a) => a.place === x.id && a.mode === 'worktree' && !a.gone && fs.existsSync(a.dir),
      );
      if (place.git !== null && copies.length > 0) {
        await Git.tryGit(place.git.top, ['worktree', 'repair', ...copies.map((a) => a.dir)]);
      }
    }
    for (const a of this.#store.all('area', (y) => y.mode !== 'worktree')) {
      if (within(from, a.dir)) {
        this.#keeps.delete(a.id);
        this.#store.put('area', { ...a, dir: moved(a.dir), cwd: moved(a.cwd) });
      }
    }
    for (const t of this.#store.all('task')) {
      if (t.look !== null && within(from, t.look.dir)) {
        const look = { ...t.look, dir: moved(t.look.dir), git: gitMoved(t.look.git) };
        this.#setTask(t, { look });
      }
    }
    this.#setProject(p, { dir });
  }

  #stopAll(why: string): void {
    for (const t of this.#store.all('task')) {
      if (isLive(t.state)) this.#setTask(t, { state: 'stopped', why, halt: null });
      else if (t.checking) this.#setTask(t, { checking: false });
    }
    for (const p of this.#store.all('project')) {
      if (p.main === 'running') this.#setProject(p, { main: 'stopped', mainWhy: why });
    }
  }

  // ── Kiroの起動 ──
  #mcpFiles(cwd: string): string[] {
    const own = process.env['KIRO_HOME'] ?? '';
    const home = path.isAbsolute(own) ? own : path.join(os.homedir(), '.kiro');
    const files = [path.join(cwd, '.kiro', 'settings', 'mcp.json')];
    if (!this.#o.practice) files.push(path.join(home, 'settings', 'mcp.json'));
    return files.filter((f) => {
      try {
        return countMcp(fs.readFileSync(f, 'utf8')) !== 0;
      } catch {
        return false;
      }
    });
  }

  async #startActor(
    id: string,
    cwd: string,
    onAsk: (tool: Json) => Promise<boolean>,
    onDone: (tool: Json) => void = () => undefined,
  ): Promise<Actor> {
    await this.#coolDown(id);
    const bad = this.#mcpFiles(cwd);
    if (bad.length > 0) {
      const where = `次のファイルの登録を無効にしてから、再開してください: ${bad.join('、')}`;
      throw new Fail('MCPサーバーが有効になっているため、Kiroを起動しませんでした', where);
    }
    const agents = path.join(cwd, '.kiro', 'agents');
    const before = fingerprint(agents);
    // oxlint-disable-next-line prefer-const -- 下のonFlowが、作り終わる前の自分を見る
    let actor: Actor;
    const agent = new Agent({
      cmd: this.#o.kiro.cmd,
      args: [...this.#o.kiro.pre, 'acp', '--agent-engine=v3'],
      cwd,
      hooks: this.#settings().hooks,
      env: {
        ...process.env,
        KIRO_AGENT_CONFIG_DIR: path.join(this.#o.data, 'agents'),
        ...(this.#o.practice ? { KM_PRACTICE: path.join(this.#o.data, 'practice-') } : {}),
      },
      onAsk,
      onDone,
      onFlow: (kind) => {
        if (kind === 'run_start') actor.flow = true;
      },
      onDead: () => {
        for (const a of this.#asks.values()) if (a.view.actor === id) a.answer(false);
        this.#touch();
      },
    });
    actor = {
      id,
      agent,
      session: null,
      busy: false,
      key: '',
      live: '',
      flow: false,
      note: '',
      procs: [],
      used: Date.now(),
      seen: 0,
      lateTimer: undefined,
      onLate: null,
    };
    this.#actors.set(id, actor);
    try {
      await agent.boot();
      actor.session = await agent.open(cwd, (when) => {
        // 応答の後に届いた知らせで、済んだ返答をもう一度「途中」として見せない
        if (when === 'late') this.#late(actor);
        else actor.live = actor.session?.text ?? '';
        this.#touch();
      });
      actor.procs = (await agent.tree()).map((p) =>
        this.#store.put('proc', { id: `${p.pid}-${p.start}`, ...p }),
      );
    } catch (e) {
      await this.#stopActor(id);
      throw e;
    }
    if (fingerprint(agents) !== before) {
      actor.note =
        'Kiroが起動した時に .kiro/agents の形式を書き換えました。コミットに含まれていないか確認してください。';
    }
    return actor;
  }

  async #stopActor(id: string): Promise<void> {
    const actor = this.#actors.get(id);
    if (actor === undefined) return;
    clearTimeout(actor.lateTimer);
    await actor.agent.stop();
    for (const p of actor.procs) this.#store.del('proc', p.id);
    if (this.#actors.get(id) === actor) this.#actors.delete(id);
    this.#touch();
  }

  /** 手の空いたKiroが多すぎたら、長く使っていない順に止める。次は記録から始め直す */
  async #coolDown(next: string): Promise<void> {
    const idle = [...this.#actors.values()]
      .filter((a) => !a.busy && a.id !== next && isMain(a.id) === isMain(next))
      .toSorted((a, b) => a.used - b.used);
    const extra = idle.slice(0, Math.max(0, idle.length - WARM + 1));
    await Promise.all(extra.map(async (a) => await this.#stopActor(a.id)));
  }

  /** 1回の応答。枠を読めなければ、1回だけ理由を示して聞き直す */
  async #turn<T extends { ok: true }>(
    actor: Actor,
    text: string,
    rule: (key: string) => string,
    read: (text: string, key: string) => T | Unread,
  ): Promise<Turn<T>> {
    const session = found(actor.session, 'Kiroとの会話が始まっていません。');
    actor.busy = true;
    actor.live = '';
    const once = async (question: string): Promise<{ text: string; open: number }> => {
      const r = await session.prompt(question);
      if (r.cancelled) throw new Fail('応答が取り消された');
      return r;
    };
    try {
      actor.key = random();
      const first = await once(text + rule(actor.key));
      const result = read(first.text, actor.key);
      if (result.ok) return { read: result, raw: first.text, open: first.open };
      actor.key = random();
      const second = await once(again(result, rule(actor.key)));
      return {
        read: read(second.text, actor.key),
        raw: `${first.text}\n\n――― 聞き直し ―――\n\n${second.text}`,
        open: first.open + second.open,
      };
    } finally {
      actor.busy = false;
      actor.used = Date.now();
      actor.live = '';
      this.#touch();
    }
  }

  /** 応答が終わった後にKiroが自分から話した時（裏のコマンドが終わった時など） */
  #late(actor: Actor): void {
    if (actor.busy) return;
    clearTimeout(actor.lateTimer);
    actor.lateTimer = setTimeout(() => {
      const { session, onLate } = actor;
      if (actor.busy || onLate === null || session === null) return;
      const r = readReport(session.text.slice(actor.seen), actor.key);
      actor.seen = session.text.length;
      if (r.ok) onLate(r);
    }, LATE_MS);
  }

  // ── 許可 ──
  async #ask(
    who: Who,
    tool: Json,
    v: Verdict & { auto: null },
    onYes: () => void = () => undefined,
  ): Promise<boolean> {
    const title = asText(tool['title']);
    const id = `a${random()}`;
    const view: Ask = {
      id,
      ...who,
      title: (title === '' ? 'Kiroから説明のない操作' : title).slice(0, 300),
      command: isCommand(tool) ? commandOf(tool) : null,
      files: filesOf(tool),
      care: v.care,
      canRemember: v.canRemember && this.#store.get('task', who.actor) !== undefined,
      detail: cut(detailOf(tool), MAX_SHOWN),
      at: now(),
    };
    // 時間切れはない。答えるまで待つ
    return await new Promise((resolve) => {
      const answer = (yes: boolean, by = 'Kiroが先に終了'): void => {
        if (!this.#asks.delete(id)) return;
        this.#record(who, view.command ?? view.title, view.files, yes, by);
        resolve(yes);
      };
      this.#asks.set(id, { view, answer, onYes });
      this.#touch();
    });
  }

  #record(
    { actor, project, label }: Who,
    what: string,
    files: string[],
    yes: boolean,
    by: string,
  ): void {
    const id = `p${random()}${random()}`;
    this.#store.put('perm', { id, project, actor, label, what, files, yes, by, at: now() });
    this.#touch();
  }

  async #decide(
    who: Who,
    scope: Scope,
    cwd: string,
    tool: Json,
    keep: Keep | null = null,
  ): Promise<boolean> {
    // 求めが届いたその時のスイッチだけを見る。すでに画面で待っているものは、オンにしても通さない
    const auto = this.#auto.has(who.project) ? { auto: { cwd } } : {};
    const v = judge(tool, { ...scope, ...auto });
    const files = keep === null || isCommand(tool) ? [] : placesIn(scope.root, tool);
    const hold = (): void => {
      if (tool['kind'] !== 'read' && tool['kind'] !== 'search')
        for (const f of files) keep?.hold(f);
    };
    if (v.auto === null) return await this.#ask(who, tool, v, hold);
    if (v.auto === 'allow' && tool['kind'] === 'edit' && keep !== null) {
      // Gitのない場所では、元に戻せる編集だけを自動で通す
      const care = files.map((f) => keep.guard(f)).flatMap((g) => (g.ok ? [] : [g.care]));
      if (care.length > 0) {
        const reasons = [...new Set(care)];
        return await this.#ask(who, tool, { auto: null, care: reasons, canRemember: false }, hold);
      }
    }
    if (isCommand(tool) || v.auto === 'reject' || v.note === AUTO) {
      const what = commandOf(tool) ?? asText(tool['title']);
      this.#record(who, what, filesOf(tool), v.auto === 'allow', v.note);
    }
    return v.auto === 'allow';
  }

  permit({ id, yes, remember }: Ops['permit']): void {
    const a = found(this.#asks.get(id), 'この確認は、もう終わっています。');
    const { command, canRemember, actor } = a.view;
    if (yes && remember && canRemember && command !== null) {
      const t = this.#task(actor);
      this.#setTask(t, { remember: [...new Set([...t.remember, command])] });
    }
    if (yes) a.onYes();
    const t = this.#store.get('task', actor);
    const what = `${command === null ? '操作' : 'コマンド'}を${yes ? '許可' : '拒否'}しました${yes && remember && canRemember ? '（次から確認しない）' : ''}`;
    this.#log(
      a.view.project,
      'manager',
      'main',
      `${t === undefined ? 'メインセッション' : `作業「${t.title}」`}の${what}: ${command ?? a.view.title}`,
      { asked: a.view.at, ...(t === undefined ? {} : { task: t.id }) },
    );
    a.answer(yes, 'あなた');
  }

  setAuto({ project, on }: Ops['setAuto']): void {
    const p = this.#project(project);
    if (on === this.#auto.has(project)) return;
    if (on) {
      this.#auto.add(project);
      const plain = this.#places(project).some((x) => x.git === null);
      this.#setProject(p, { autoTold: plain ? 'plain' : (p.autoTold ?? 'git') });
    } else this.#auto.delete(project);
    this.#log(project, 'manager', 'main', `自動承認を${on ? 'オン' : 'オフ'}にしました。`);
  }

  // ── メインセッション ──
  #intro(p: Project): string {
    const places = this.#places(p.id).map((place) => ({ place, docs: listDocs(place.dir) }));
    return mainIntro(p, places, this.#settings().max);
  }

  #handover(p: Project): string {
    const tasks = this.#tasks(p.id)
      .filter((t) => t.state !== 'dropped')
      .slice(-30)
      .map((task) => ({ task, place: this.#placeName(task) }));
    const talk = this.#messages(
      (m) => m.project === p.id && (m.who === 'main' || (m.who === 'user' && m.to === 'main')),
      20,
    );
    return mainHandover(this.#intro(p), p.agreement, tasks, talk);
  }

  /**
   * 出来事はためておき、メインセッションの手が空いた時にまとめて渡す。
   * Kiroには番号の入ったtextを、画面には利用者が見て分かるshownを残す
   */
  #tell(
    project: string,
    text: string,
    shown: string,
    hold = false,
    about: { task?: string; asked?: string } = {},
  ): void {
    const p = this.#project(project);
    this.#setProject(p, { inbox: [...p.inbox, text] });
    this.#log(project, 'manager', 'main', shown, about);
    if (!hold) this.#wake(project);
  }

  /** 作業の出来事を伝える。利用者が直接始めた作業では、メインセッションを起こさず、次に動く時にまとめて渡す */
  #report(
    t: Task,
    text: string,
    shown: string,
    { hold = false, asked }: { hold?: boolean; asked?: string } = {},
  ): void {
    this.#tell(t.project, text, shown, hold || t.direct === true, {
      task: t.id,
      ...(asked === undefined ? {} : { asked }),
    });
  }

  /** 利用者がカードで選んだことを、会話に1行で残す。Kiroには伝えない */
  #chose(t: Task, asked: string, what: string): void {
    this.#log(t.project, 'manager', 'main', `作業「${t.title}」${what}`, { task: t.id, asked });
  }

  /** 出来事を会話に残した後で、利用者を待ち始める。カードが、その出来事の下に並ぶ */
  #waits(t: Task): void {
    t.since = now();
    this.#setTask(t, {});
  }

  /**
   * 利用者の文を受けた後の依頼。前の依頼の作業が残っている間、メインセッションが考えている間、質問への答えは、
   * 同じ依頼の続きとみなす。まだ作業のない依頼は、新しい文で題名を付け直す
   */
  #jobsAfter(p: Project, text: string): Job[] {
    const jobs = p.jobs ?? [];
    const tasks = this.#tasks(p.id);
    if (currentJob(p, tasks) !== null) return jobs;
    const last = lastJob(p);
    const mine = tasks.filter((t) => t.job !== undefined && t.job === last?.id);
    const title = jobTitle(text);
    if (last !== undefined && mine.length === 0) {
      return jobs.map((j) => (j === last ? { ...j, title } : j));
    }
    return [...jobs, { id: `k${this.#store.next('job')}`, title }];
  }

  say({ project, text }: Ops['say']): void {
    const p = this.#project(project);
    must(text.trim() !== '', '内容を入力してください。', 'text');
    this.#refusals.delete(project);
    this.#log(project, 'user', 'main', text.trim());
    this.#setProject(p, {
      jobs: this.#jobsAfter(p, text),
      question: null,
      finish: null,
      hidden: false,
      main: p.main === 'stopped' ? 'idle' : p.main,
      inbox: [...p.inbox, `利用者から:\n${text.trim()}`],
    });
    this.#wake(project);
  }

  /** 届いた文をすぐに渡す。応答中なら、終わった後に続けて渡す */
  #wake(id: string): void {
    this.#awake.add(id);
    void this.#pump(id);
  }

  async #pump(id: string): Promise<void> {
    const p = this.#project(id);
    if (this.#closing || p.main !== 'idle' || p.inbox.length === 0) return;
    this.#awake.delete(id);
    const batch = [...p.inbox];
    this.#setProject(p, { main: 'running', mainWhy: '' });
    try {
      const { actor, text } = await this.#mainActor(p, batch.join('\n\n'));
      const tasks = this.#tasks(id);
      const known = {
        places: this.#places(id).map((x) => x.name),
        open: tasks.filter((t) => isOpen(t.state)).map((t) => t.id),
        closed: tasks.filter((t) => t.state === 'done').map((t) => t.id),
      };
      const { read, raw } = await this.#turn(actor, text, managerRule, (t, key) =>
        readManager(t, key, known),
      );
      this.#setProject(p, { inbox: p.inbox.slice(batch.length) });
      if (read.ok) {
        this.#log(id, 'main', 'user', read.body === '' ? '（本文なし）' : read.body);
        for (const a of read.actions) await this.#act(p, a);
      } else {
        const bad =
          'メインセッションの返信を正しく読み取れませんでした。受け取った全文を表示しています。続ける時は、もう一度依頼を送信してください。';
        this.#log(id, 'main', 'user', raw, { bad });
      }
      this.#setProject(p, { main: 'idle' });
      // 後で伝えればよいものだけが残っている時は、起こさない。起こすと、同じ失敗を繰り返して止まらなくなる
      if (this.#awake.has(id)) void this.#pump(id);
    } catch (e) {
      await this.#stopActor(mainId(id));
      this.#setProject(p, { main: 'stopped', mainWhy: reasonOf(e) });
    }
  }

  /** メインセッションの会話。なければ始めて、これまでの経過を文に足す */
  async #mainActor(p: Project, text: string): Promise<{ actor: Actor; text: string }> {
    const id = mainId(p.id);
    const old = this.#actors.get(id);
    if (old !== undefined && !old.agent.dead) return { actor: old, text };
    await this.#stopActor(id);
    if (!fs.existsSync(p.dir)) throw new Fail('プロジェクトのフォルダが見つからない', p.dir);
    const who = { actor: id, project: p.id, label: 'メインセッション' };
    const actor = await this.#startActor(
      id,
      p.dir,
      async (tool) => await this.#decide(who, { root: p.dir, edits: 'ask' }, p.dir, tool),
    );
    const head = p.started
      ? `${this.#handover(p)}\n\n続けて、次の連絡に対応してください。`
      : this.#intro(p);
    this.#setProject(p, { started: true });
    return { actor, text: `${head}\n\n${text}` };
  }

  async #act(p: Project, a: Action): Promise<void> {
    switch (a.type) {
      case 'start':
        await this.#propose(p, a);
        break;
      case 'send':
        this.#setTask(this.#task(a.task), { proposal: a.text });
        break;
      case 'ask_user':
        this.#setProject(p, { question: { text: a.question, options: a.options } });
        break;
      case 'finish':
        this.#setProject(p, { finish: a.summary });
        break;
    }
  }

  /** メインセッションの頼みを、利用者が確かめる案にする。使えない場所なら、案にせず理由を返す */
  async #propose(p: Project, a: Action & { type: 'start' }): Promise<void> {
    const places = this.#places(p.id);
    let place = places.find((x) => x.name === a.place);
    let seen: Look | null = null;
    if (place === undefined) {
      const r = await look(a.place, this.#grounds(p));
      if (typeof r === 'string') {
        const n = (this.#refusals.get(p.id) ?? 0) + 1;
        this.#refusals.set(p.id, n);
        const text = `「${a.title}」は開始できません。フォルダ ${a.place}: ${r}`;
        this.#tell(p.id, text, `作業${text}`, n > MAX_REFUSALS);
        return;
      }
      place = places.find((x) => foldName(x.dir) === foldName(r.dir));
      if (place === undefined) seen = r;
    }
    this.#newTask(p, {
      ...pick(a, lastJob(p)),
      place: place?.id ?? null,
      look: seen,
      after: a.after,
    });
  }

  #newTask(
    p: Project,
    o: Pick<Task, 'place' | 'look' | 'kind' | 'title' | 'goal' | 'done' | 'after'> &
      Pick<Partial<Task>, 'job' | 'direct'>,
  ): Task {
    const at = now();
    const task = this.#store.put('task', {
      id: `t${this.#store.next('task')}`,
      project: p.id,
      ...o,
      state: 'proposed',
      why: '',
      remember: [],
      agreed: null,
      proposal: null,
      report: null,
      result: '',
      check: null,
      checking: false,
      prep: null,
      warn: '',
      begun: false,
      merged: '',
      halt: null,
      area: null,
      since: at,
      at,
    });
    this.#touch();
    return task;
  }

  /** 利用者が、メインセッションを通さずに作業を始める。決まりは、メインセッションの提案を許可した時と同じ */
  async newSession(o: Ops['newSession']): Promise<{ id: string }> {
    const p = this.#project(o.project);
    const goal = o.goal.trim();
    must(goal !== '', '作業の内容を入力してください。', 'goal');
    let place = o.place === null ? null : this.#place(o.place);
    must(place === null || place.project === p.id, 'ワークスペースを選び直してください。', 'place');
    if (!o.later) this.#slot();
    if (place === null) {
      const { dir, ...input } = found(o.folder, 'ワークスペースを選んでください。');
      // 前の送信で追加だけ済んでいれば、それを使う
      place =
        this.#places(p.id).find((x) => foldName(x.dir) === foldName(dir)) ??
        (await this.#allowPlace(p.id, dir, input));
    }
    const start = { place: place.id, kind: o.kind };
    if (!o.later) this.#mustBeAlone({ ...start, id: '' });
    const title = jobTitle(goal);
    const job: Job = { id: `k${this.#store.next('job')}`, title, direct: true };
    this.#setProject(p, { jobs: [...(p.jobs ?? []), job] });
    const done = o.done.trim() === '' ? '「すること」がすべて終わっていること' : o.done.trim();
    const t = this.#newTask(p, {
      ...start,
      look: null,
      title,
      goal,
      done,
      after: null,
      job: job.id,
      direct: true,
    });
    this.#tell(
      p.id,
      `利用者が、あなたを通さずに、作業 ${t.id}（${place.name}「${title}」）を用意しました。すること: ${goal}\n同じ作業を重ねて提案しないでください。`,
      `セッション「${title}」を${o.later ? '開始待ちにしました' : '開始しました'}。`,
      true,
      { task: t.id },
    );
    if (o.later) this.#waits(t);
    else this.#start(t, place.id);
    return { id: t.id };
  }

  resumeMain({ project }: Ops['resumeMain']): void {
    const p = this.#project(project);
    must(p.main === 'stopped', 'メインセッションは停止していません。');
    const ask = '会話を引き継ぎました。今の状況を短くまとめ、次に要ることがあれば頼んでください。';
    this.#log(project, 'manager', 'main', 'メインセッションを再開しました。', {
      asked: p.mainAt ?? now(),
    });
    this.#setProject(p, { main: 'idle', mainWhy: '', inbox: p.inbox.length > 0 ? p.inbox : [ask] });
    this.#wake(project);
  }

  async stopMain({ project }: Ops['stopMain']): Promise<void> {
    await this.#stopActor(mainId(project));
  }

  keepGoing({ project }: Ops['keepGoing']): void {
    const p = this.#project(project);
    if (p.finish === null) return;
    this.#log(project, 'manager', 'main', `依頼の完了を確認済みにしました: ${p.finish}`, {
      asked: p.mainAt ?? now(),
    });
    this.#setProject(p, { finish: null });
  }

  // ── プロジェクト ──
  #others(except = ''): Project[] {
    return this.#store.all('project', (p) => p.id !== except && !p.hidden);
  }

  #checkLabel(name: string, except = ''): void {
    const problem = labelProblem(
      name,
      this.#others(except).map((p) => p.name),
    );
    if (problem !== null) throw new Bad(problem, 'name');
  }

  /** rootのすぐ下のフォルダ名として使えるか */
  #checkFolder(root: string, folder: string, except = ''): void {
    const beside = this.#others(except).filter(
      (p) => foldName(path.dirname(p.dir)) === foldName(realOr(root)),
    );
    const problem = folderProblem(
      folder,
      beside.map((p) => folderOf(p.dir)),
    );
    if (problem !== null) throw new Bad(problem, 'folder');
  }

  /** ルートのすぐ下のフォルダを用意する。すでにあれば、中身に触らずそのまま使う */
  #makeProject(name: string, folder: string): Project {
    const { root } = this.#settings();
    fs.mkdirSync(path.join(root, folder), { recursive: true });
    const dir = found(
      realDir(path.join(root, folder)),
      'プロジェクトのフォルダを作れませんでした。',
    );
    must(
      path.dirname(dir) === realDir(root),
      'その名前のフォルダは、ほかのフォルダへのリンクです。別の名前にしてください。',
      'folder',
    );
    const [old] = this.#store.all('project', (p) => foldName(p.dir) === foldName(dir));
    if (old !== undefined) {
      this.#setProject(old, { hidden: false, name });
      return old;
    }
    const project = this.#store.put('project', {
      id: `j${this.#store.next('project')}`,
      name,
      dir,
      main: 'idle',
      mainWhy: '',
      inbox: [],
      agreement: null,
      question: null,
      finish: null,
      started: false,
      hidden: false,
      at: now(),
    });
    this.#touch();
    return project;
  }

  newProject({ name, folder }: Ops['newProject']): { id: string } {
    this.#checkLabel(name);
    this.#checkFolder(this.#settings().root, folder);
    const made = this.#makeProject(name, folder);
    this.#setProject(made, { named: true });
    return { id: made.id };
  }

  #mustRest(p: Project, what: string): void {
    const busy = this.#tasks(p.id).some((t) => isLive(t.state) || t.checking);
    must(p.main !== 'running' && !busy, `実行中の作業があります。停止してから、${what}ください。`);
  }

  /** 表示名だけを変える。フォルダにも、動いている作業にも触らない */
  renameProject({ id, name }: Ops['renameProject']): void {
    this.#checkLabel(name, id);
    this.#setProject(this.#project(id), { name, named: true });
  }

  async moveProject({ id, folder }: Ops['moveProject']): Promise<void> {
    const p = this.#project(id);
    this.#checkFolder(path.dirname(p.dir), folder, id);
    this.#mustRest(p, 'フォルダ名を変更して');
    const dir = path.join(path.dirname(p.dir), folder);
    const same = foldName(dir) === foldName(p.dir);
    must(same || !fs.existsSync(dir), '同じ名前のフォルダがすでにあります。', 'folder');
    await Promise.all(this.#tasks(id).map(async (t) => await this.#stopActor(t.id)));
    await this.#stopActor(mainId(id));
    try {
      fs.renameSync(p.dir, dir);
    } catch (e) {
      throw new Bad(
        `フォルダ名を変更できません。ほかのプログラムがこのフォルダを使っていないか確認してください（${messageOf(e)}）。`,
        'folder',
      );
    }
    await this.#relocate(p, dir);
  }

  /** 一覧から外すだけ。フォルダも記録も残り、同じフォルダ名で作ると戻る */
  async hideProject({ id }: Ops['hideProject']): Promise<void> {
    const p = this.#project(id);
    this.#mustRest(p, '一覧から外して');
    must(this.#others(id).length > 0, '最後の1つのプロジェクトは、一覧から外せません。');
    for (const t of this.#tasks(id)) void this.#stopActor(t.id);
    await this.#stopActor(mainId(id));
    this.#auto.delete(id);
    this.#setProject(p, { hidden: true });
  }

  // ── 場所 ──
  #grounds(p: Project): Grounds {
    const { root, wtRoot } = this.#settings();
    return {
      home: realOr(homeDir()),
      system: systemDirs(),
      // サンプルのワークスペースは記録のフォルダの中に作るので、そこだけは使えるようにする
      own: (this.#o.sample ? ['keep', 'agreements', 'agents'] : ['.'])
        .map((d) => path.join(realOr(this.#o.data), d))
        .concat(realOr(wtRoot)),
      root: realOr(root),
      project: p.dir,
    };
  }

  async look({ project, dir }: Ops['look']): Promise<Look> {
    const r = await look(dir, this.#grounds(this.#project(project)));
    if (typeof r === 'string') throw new Bad(r, 'dir');
    return r;
  }

  /** 画面から届いた場所の設定を確かめる */
  async #placeInput(
    project: string,
    input: PlaceInput,
    git: Place['git'],
    id = '',
  ): Promise<PlaceInput> {
    const name = input.name.trim();
    const base = input.base.trim();
    must(
      /^[^\r\n"\\/]{1,60}$/.test(name),
      '名前は60文字までです。「/」「\\」「"」は使えません。',
      'name',
    );
    const twin = this.#places(project).some(
      (p) => p.id !== id && foldName(p.name) === foldName(name),
    );
    must(!twin, '同じ名前のワークスペースがあります。別の名前にしてください。', 'name');
    if (git !== null) {
      must(await Git.hasBranch(git.top, base), `ブランチ「${base}」が見つかりません。`, 'base');
    }
    return {
      name,
      base,
      about: input.about.trim().slice(0, 500),
      prepare: input.prepare.trim(),
      test: input.test.trim(),
    };
  }

  /** 利用者が許可した場所を記録する */
  async #allowPlace(project: string, dir: string, input: PlaceInput): Promise<Place> {
    const seen = await this.look({ project, dir });
    const { base, ...rest } = await this.#placeInput(project, input, seen.git);
    const twin = this.#places(project).some((p) => foldName(p.dir) === foldName(seen.dir));
    must(!twin, 'このフォルダは、すでに追加されています。', 'dir');
    const place = this.#store.put('place', {
      id: `l${this.#store.next('place')}`,
      project,
      ...rest,
      dir: seen.dir,
      git: seen.git === null ? null : { ...seen.git, base },
      size: seen.size,
      notes: seen.notes,
    });
    this.#touch();
    return place;
  }

  async addPlace({ project, dir, ...input }: Ops['addPlace']): Promise<{ id: string }> {
    return { id: (await this.#allowPlace(project, dir, input)).id };
  }

  async savePlace({ id, ...input }: Ops['savePlace']): Promise<void> {
    const p = this.#place(id);
    const { base, ...rest } = await this.#placeInput(p.project, input, p.git, id);
    this.#store.put('place', {
      ...p,
      ...rest,
      git: p.git === null ? null : { ...p.git, base },
    });
    this.#touch();
  }

  removePlace({ id }: Ops['removePlace']): void {
    const used = this.#store.all('task', (t) => t.place === id && isOpen(t.state));
    must(
      used.length === 0,
      'このワークスペースに、終わっていない作業があります。完了か中止にしてから外してください。',
    );
    const left = this.#store.all('area', (a) => a.place === id && !a.gone);
    must(
      left.length === 0,
      'このワークスペースの作業用コピーかバックアップが残っています。先に「不要なデータの削除」で削除してください。',
    );
    for (const t of this.#store.all('task', (x) => x.place === id && x.state === 'proposed')) {
      this.#setTask(t, { state: 'dropped' });
    }
    this.#store.del('place', id);
    this.#touch();
  }

  setSettings({ max, hooks, wtRoot, root, sendKey }: Ops['setSettings']): void {
    must(
      Number.isInteger(max) && max >= 1 && max <= 4,
      '同時に実行する作業の数は、1から4までです。',
      'max',
    );
    const full = 'C:\\ から始まるパスを入力してください。';
    must(path.isAbsolute(wtRoot), full, 'wtRoot');
    must(path.isAbsolute(root), full, 'root');
    const paths = { wtRoot: path.resolve(wtRoot), root: path.resolve(root) };
    must(
      !within(paths.root, paths.wtRoot) && !within(paths.wtRoot, paths.root),
      'プロジェクトの保存先と作業用コピーの保存先は、別のフォルダにしてください。',
      'wtRoot',
    );
    this.#store.put('kv', { ...this.#settings(), max, hooks, sendKey, ...paths });
    this.#touch();
  }

  setTheme({ theme }: Ops['setTheme']): void {
    this.#store.put('kv', { ...this.#settings(), theme });
    this.#touch();
  }

  setPane({ width }: Ops['setPane']): void {
    must(Number.isFinite(width), '詳細パネルの幅が正しくありません。');
    this.#store.put('kv', { ...this.#settings(), pane: paneWidth(width) });
    this.#touch();
  }

  // ── 作業 ──
  /** 始める前に、作業のフォルダを用意する。Gitなら写しを作り、なければ変更前の内容を保管する */
  async #ensureArea(t: Task): Promise<Area> {
    const old = this.#store.get('area', t.area ?? '');
    if (old !== undefined && !old.gone) {
      must(
        fs.existsSync(old.cwd),
        '作業フォルダが見つかりません。移動した場合は、元のフォルダに戻してください。',
      );
      return old;
    }
    const place = this.#place(t.place);
    must(realDir(place.dir) !== null, `ワークスペースのフォルダが見つかりません: ${place.dir}`);
    const id = `f${this.#store.next('area')}`;
    const common = { id, project: t.project, place: place.id, copied: [], bytes: 0, gone: false };
    let area: Area;
    if (t.kind === 'research' || place.git === null) {
      const mode = t.kind === 'research' ? 'read' : 'plain';
      const here = { dir: place.dir, cwd: place.dir, branch: '', base: '', prepared: true };
      let bytes = 0;
      if (mode === 'plain') {
        const keep = Keep.take(place.dir, this.#keepDir(id));
        this.#keeps.set(id, keep);
        ({ bytes } = keep);
      }
      area = { ...common, ...here, mode, bytes };
    } else {
      const name = `${id}-${random()}`;
      const branch = `kiro/${name}`;
      const dir = path.join(this.#settings().wtRoot, name);
      const made = await Git.addWorktree(place.git, dir, branch);
      const cwd = path.join(dir, place.git.sub);
      const prepared = place.prepare === '';
      area = { ...common, mode: 'worktree', dir, cwd, branch, ...made, prepared };
    }
    this.#store.put('area', area);
    this.#setTask(t, { area: id });
    return area;
  }

  #keepDir(area: string): string {
    return path.join(this.#o.data, 'keep', area);
  }

  #keep(a: Area): Keep | null {
    if (a.mode !== 'plain') return null;
    const keep = this.#keeps.get(a.id) ?? Keep.open(a.dir, this.#keepDir(a.id));
    this.#keeps.set(a.id, keep);
    return keep;
  }

  async approveStart({ id, title, goal, done, place }: Ops['approveStart']): Promise<void> {
    const t = this.#task(id);
    must(t.state === 'proposed', 'この作業は、もう開始しています。');
    must(title.trim() !== '', '作業名を入力してください。', 'title');
    must(goal.trim() !== '', '作業の内容を入力してください。', 'goal');
    must(done.trim() !== '', '完了の条件を入力してください。', 'done');
    this.#slot();
    let where = t.place;
    if (where === null) {
      const seen = found(
        t.look,
        'フォルダの情報がありません。この作業を中止し、もう一度依頼してください。',
      );
      // 同じ場所の別の案を先に許可していれば、それを使う
      const known = this.#places(t.project).find((p) => foldName(p.dir) === foldName(seen.dir));
      where =
        known?.id ??
        (
          await this.#allowPlace(
            t.project,
            seen.dir,
            found(place, 'ワークスペースの設定を入力してください。'),
          )
        ).id;
      this.#setTask(t, { place: where, look: null });
    }
    // 場所を調べる間に、同じ案が2回押されたかもしれない
    must(this.#task(id).state === 'proposed', 'この作業は、もう開始しています。');
    const { since } = t;
    this.#start(t, where, { title: title.trim(), goal: goal.trim(), done: done.trim() });
    this.#chose(t, since, 'の開始を許可しました。');
  }

  #start(t: Task, where: string, change: Partial<Task> = {}): void {
    const { agreement } = this.#project(t.project);
    this.#begin(t, '', {
      ...change,
      area: this.#continued(t, where, agreement),
      agreed: t.kind === 'agree' ? null : (agreement?.id ?? null),
    });
  }

  /** 終わった作業の続きなら、そのフォルダを使う。共通仕様をした場所では、共通仕様の続きにする */
  #continued(t: Task, place: string, agreement: Agreement | null): string | null {
    if (t.kind !== 'work' || this.#place(place).git === null) return null;
    const from = t.after ?? (agreement?.place === place ? agreement.task : null);
    const old = from === null ? undefined : this.#store.get('task', from);
    const area = this.#store.get('area', old?.area ?? '');
    const usable =
      area !== undefined && !area.gone && area.mode === 'worktree' && area.place === place;
    if (!usable || old?.state !== 'done') return null;
    const shared = this.#store.all(
      'task',
      (x) => x.area === area.id && x.id !== t.id && isOpen(x.state),
    );
    return shared.length === 0 ? area.id : null;
  }

  dropTask({ id }: Ops['dropTask']): void {
    const t = this.#task(id);
    must(!isLive(t.state) && !t.checking, '実行中の作業は中止できません。先に停止してください。');
    must(t.state !== 'done', 'この作業は、もう完了しています。');
    const what =
      t.state === 'proposed'
        ? '開始せずに中止しました'
        : '中止しました。変更は作業フォルダに残っています';
    const { since } = t;
    this.#setTask(t, { state: 'dropped', proposal: null, checking: false });
    void this.#stopActor(id);
    this.#report(
      t,
      `利用者が作業 ${id}「${t.title}」を${what}。`,
      `作業「${t.title}」を${what}。`,
      {
        asked: since,
      },
    );
  }

  #slot(): void {
    const { max } = this.#settings();
    const live = this.#store.all('task', (t) => isLive(t.state)).length;
    must(
      live < max,
      `同時に実行できる作業は${max}つまでです。ほかの作業が終わってから開始するか、設定で数を増やしてください。`,
    );
  }

  /** 共通仕様の写しを読める所に置き、伝える文を返す */
  #giveAgreement(t: Task, a: Area): string {
    const { agreement } = this.#project(t.project);
    if (agreement === null || t.kind === 'agree') return '';
    const source = this.#agreementDir(agreement.id);
    if (a.mode !== 'worktree') return agreementNote(agreement, source);
    if (this.#task(agreement.task).area === a.id) return agreementNote(agreement, null);
    const own = path.join(a.dir, Git.OWN_DIR);
    fs.mkdirSync(own, { recursive: true });
    fs.writeFileSync(path.join(own, '.gitignore'), '*\n');
    const to = path.join(own, agreement.id);
    fs.cpSync(source, to, { recursive: true });
    return agreementNote(agreement, to);
  }

  #agreementDir(id: string): string {
    return path.join(this.#o.data, 'agreements', id);
  }

  async #progress(a: Area): Promise<Progress> {
    if (a.mode === 'worktree') {
      const s = await Git.summary(a);
      return { log: s.log.map((c) => `${c.hash} ${c.subject}`), changed: s.dirty };
    }
    const files = this.#keep(a)?.scan() ?? [];
    return { log: [], changed: files.filter((f) => !f.undone).map((f) => f.file) };
  }

  async #taskText(t: Task, a: Area): Promise<string> {
    const intro = taskIntro({
      task: t,
      project: this.#project(t.project),
      place: this.#place(t.place),
      mode: a.mode,
      agreement: this.#giveAgreement(t, a),
      windows: WIN,
    });
    if (!t.begun) return intro;
    const mine = (m: Message): boolean =>
      m.project === t.project && (m.who === t.id || m.to === t.id);
    return taskHandover(intro, t, await this.#progress(a), this.#messages(mine, 10));
  }

  /** Gitのない場所では、重なる場所の変更を1つずつにする */
  #plainRival(t: Pick<Task, 'id' | 'place' | 'kind'>): Task | undefined {
    const place = this.#place(t.place);
    if (t.kind === 'research' || place.git !== null) return undefined;
    return this.#store
      .all('task', (x) => x.id !== t.id && x.kind !== 'research' && isOpen(x.state))
      .find((x) => {
        const other = this.#store.get('place', x.place ?? '');
        if (other === undefined || other.git !== null) return false;
        return within(other.dir, place.dir) || within(place.dir, other.dir);
      });
  }

  #mustBeAlone(t: Pick<Task, 'id' | 'place' | 'kind'>): void {
    const rival = this.#plainRival(t);
    must(
      rival === undefined,
      `Gitのないワークスペースでは、ファイルを変更する作業は1つずつです。先に「${rival?.title ?? ''}」を完了か中止にしてください。`,
    );
  }

  #begin(t: Task, order: string, change: Partial<Task> = {}): void {
    this.#slot();
    this.#mustBeAlone(t);
    // 止まる前に受け取って、まだ渡していない指示も渡す
    const text = [...(t.queued ?? []), order].filter((x) => x !== '').join('\n\n');
    this.#setTask(t, {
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
    const { prepare } = this.#place(t.place);
    const { ok, out } = await this.#command(t.id, prepare, w.cwd);
    this.#setTask(t, { prep: { ok, out } });
    if (!ok) throw new Fail('準備コマンドが失敗した', prepare);
    this.#store.put('area', Object.assign(w, { prepared: true }));
  }

  /** 作業の会話。なければ始めて、これまでの経過を文に足す */
  async #taskActor(t: Task, w: Area, text: string): Promise<{ actor: Actor; text: string }> {
    const old = this.#actors.get(t.id);
    if (old !== undefined && !old.agent.dead) return { actor: old, text };
    await this.#stopActor(t.id);
    const who = { actor: t.id, project: t.project, label: this.#placeName(t) };
    const keep = this.#keep(w);
    const agreements = path.join(this.#o.data, 'agreements');
    const actor = await this.#startActor(
      t.id,
      w.cwd,
      async (tool) => {
        const { remember } = this.#task(t.id);
        const edits = w.mode === 'read' ? 'read' : 'free';
        return await this.#decide(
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
    if (actor.note !== '') this.#setTask(t, { warn: actor.note });
    const order = text === '' ? '' : `\n今回の指示:\n${text}`;
    return { actor, text: (await this.#taskText(t, w)) + order };
  }

  async #runTask(t: Task, order: string): Promise<void> {
    try {
      const w = await this.#ensureArea(t);
      await this.#prepare(t, w);
      if (t.halt !== null) throw new Fail(t.halt);
      const { actor, ...first } = await this.#taskActor(t, w, order);
      let { text } = first;
      // Kiroを起動する間に止められた
      const { halt } = this.#task(t.id);
      if (halt !== null) throw new Fail(halt);
      this.#log(t.project, 'manager', t.id, text);
      this.#setTask(t, { state: 'running', begun: true });
      let done = await this.#turn(actor, text, reportRule, readReport);
      // 応答の間に利用者が書いた指示があれば、報告として扱う前に渡す
      while ((t.queued ?? []).length > 0) {
        this.#log(t.project, t.id, 'manager', done.raw);
        text = `利用者からの追加の指示です。これまでの内容に加えて進め、もう一度報告してください。\n${(t.queued ?? []).join('\n\n')}`;
        this.#setTask(t, { queued: [] });
        this.#log(t.project, 'manager', t.id, text);
        done = await this.#turn(actor, text, reportRule, readReport);
      }
      const { read, raw, open } = done;
      actor.seen = actor.session?.text.length ?? 0;
      actor.onLate = (late) => {
        const waiting = t.state === 'check' || t.state === 'ready' || t.state === 'unread';
        if (!waiting || t.checking) return;
        this.#log(t.project, t.id, 'manager', `${late.body}\n\n（返信の後に届いた報告）`);
        void this.#received(t, w, late, 0);
      };
      this.#log(t.project, t.id, 'manager', raw);
      await this.#received(t, w, read, open);
    } catch (e) {
      const { halt } = t;
      const why = halt ?? reasonOf(e);
      await this.#stopActor(t.id);
      this.#setTask(t, { halt: null });
      if (t.state === 'dropped') return;
      this.#setTask(t, { state: 'stopped', why });
      if (this.#closing) return;
      const text = `作業 ${t.id} が停止しました。理由: ${why}。再開は利用者が行います。`;
      this.#report(t, text, `作業「${t.title}」が停止しました。理由: ${why}`, {
        hold: halt !== null,
      });
      this.#waits(t);
    }
  }

  async #received(t: Task, w: Area, r: ReadReport | Unread, open: number): Promise<void> {
    if (!r.ok) {
      this.#setTask(t, { state: 'unread', why: `決められた形式の報告がない（${r.why}）` });
      return;
    }
    const { report } = r;
    const why = report.status === 'blocked' ? report.summary : '';
    const state = stateAfterReport(t.kind, report);
    if (state === 'check') {
      this.#setTask(t, { report, why, state });
      await this.#check(t, w, open);
      return;
    }
    if (state === 'done') {
      const result = r.body === '' ? report.summary : r.body;
      this.#setTask(t, { report, why, state, result });
      const from = `調査 ${t.id}（${this.#placeName(t)}「${t.title}」）が終わりました`;
      const body = `${report.summary}\n${cut(result, MAX_RESULT)}`;
      this.#report(t, `${from}: ${body}`, `調査「${t.title}」が完了しました: ${body}`);
      return;
    }
    this.#setTask(t, { report, why, state });
    if (report.status === 'blocked') {
      const said = `続行できないと報告しました: ${report.summary}`;
      this.#report(t, `作業 ${t.id} は${said}`, `作業「${t.title}」が、${said}`);
      this.#waits(t);
      return;
    }
    const choices = report.options.length > 0 ? `\n選択肢: ${report.options.join(' / ')}` : '';
    const from = `作業 ${t.id}（${this.#placeName(t)}）`;
    this.#report(
      t,
      `${from}からの質問: ${report.question}${choices}\n状況: ${report.summary}`,
      `作業「${t.title}」からの質問: ${report.question}`,
    );
    this.#waits(t);
  }

  /** 「完了」と書かれても完了にはしない。差分とテストをこのアプリが自分で調べる */
  async #check(t: Task, w: Area, open: number): Promise<void> {
    // 止まっている作業なら、今の変更を見るだけで状態は変えない
    const paused = PAUSED.has(t.state);
    this.#setTask(t, { ...(paused ? {} : { state: 'check' }), checking: true, check: null });
    const place = this.#place(t.place);
    const testing = !paused && t.kind === 'work' && place.test !== '';
    try {
      const before = await this.#changes(w);
      const test = testing ? await this.#command(t.id, place.test, w.cwd) : null;
      const s = w.mode === 'worktree' ? await this.#changes(w) : before;
      if (!t.checking) return;
      const notes = this.#checkNotes(t, w, s, open);
      if (t.kind === 'work' && w.mode === 'worktree' && !testing && !paused) {
        notes.push('テストコマンドが設定されていないため、テストは実行していません。');
      }
      const check: Check = {
        ...s,
        test: test === null ? null : { ...test, cmd: place.test },
        notes,
        at: now(),
      };
      if (paused) {
        this.#setTask(t, { checking: false, check });
        return;
      }
      this.#setTask(t, { checking: false, check, state: stateAfterCheck(t.kind, w.mode, check) });
      this.#report(
        t,
        checkMessage(t, place.name, check),
        `作業「${t.title}」の変更とテストを検査しました: ${checkLine(check)}`,
      );
      this.#waits(t);
    } catch (e) {
      const note = `変更の検査中にエラーが起きました。「もう一度検査」で、やり直せます: ${messageOf(e).slice(0, 300)}`;
      this.#setTask(t, { checking: false, check: noCheck(note) });
    }
  }

  async #changes(w: Area): Promise<Omit<Check, 'test' | 'notes' | 'at'>> {
    if (w.mode === 'worktree') return await Git.summary(w);
    const keep = this.#keep(w);
    const files = keep?.scan() ?? [];
    this.#store.put('area', Object.assign(w, { bytes: keep?.bytes ?? 0 }));
    return { files, log: [], head: '', dirty: [] };
  }

  #checkNotes(
    t: Task,
    w: Area,
    s: { files: ChangedFile[]; dirty: string[] },
    open: number,
  ): string[] {
    const notes: string[] = [];
    if (open > 0) notes.push('まだ終わっていないコマンドがあるかもしれません。');
    if (s.files.length === 0) notes.push('変更が1つもありません。');
    if (s.dirty.length > 0) notes.push(`コミットしていない変更が${s.dirty.length}件あります。`);
    const keep = this.#keep(w);
    if (keep !== null) {
      const unknown = s.files.filter((f) => f.origin === 'unknown' && !f.undone).length;
      if (unknown > 0) {
        notes.push(
          `${unknown}件は、Kiroの編集機能以外による変更です。コマンド、あなた、またはほかのプログラムが変更した可能性があります。`,
        );
      }
      if (keep.lost.length > 0) {
        const names = keep.lost.slice(0, 5).join('、');
        notes.push(`バックアップできなかったため、元に戻せないファイルがあります: ${names}`);
      }
      if (keep.mode === 'edits') {
        notes.push('大きいフォルダのため、コマンドによる変更は一覧に表示されません。');
      }
    }
    const { agreement } = this.#project(t.project);
    if (agreement !== null && t.kind === 'work' && t.agreed !== agreement.id) {
      notes.push('共通仕様が変わる前に開始した作業です。');
    }
    return notes;
  }

  /** 登録されたコマンドを実行する */
  async #command(id: string, cmd: string, cwd: string): Promise<CommandResult> {
    return await new Promise((resolve) => {
      const start = Date.now();
      const p = spawn(cmd, {
        cwd,
        shell: true,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CI: '1' },
      });
      const chunks: Buffer[] = [];
      let size = 0;
      let late = false;
      const add = (d: Buffer): void => {
        if (size < MAX_OUTPUT) chunks.push(d);
        size += d.length;
      };
      p.stdout.on('data', add);
      p.stderr.on('data', add);
      this.#commands.set(id, p);
      const timer = setTimeout(() => {
        late = true;
        killTree(p.pid);
      }, TEST_MS);
      const end = (code: number | null): void => {
        clearTimeout(timer);
        if (this.#commands.get(id) === p) this.#commands.delete(id);
        const head = late ? '（制限時間を超えたため停止しました）\n' : '';
        const out = head + decodeOutput(Buffer.concat(chunks)).slice(-MAX_SHOWN);
        resolve({ ok: code === 0, ms: Date.now() - start, out });
      };
      p.on('error', (e) => {
        add(Buffer.from(messageOf(e)));
        end(-1);
      });
      p.on('close', end);
    });
  }

  #send(t: Task, text: string, own: boolean): void {
    must(text.trim() !== '', '内容を入力してください。', 'text');
    must(!isLive(t.state) && !t.checking, 'この作業は実行中です。終わってから送信してください。');
    must(isOpen(t.state), 'この作業は、もう完了しています。');
    const said = text.trim();
    const { since } = t;
    this.#begin(t, said);
    if (own) {
      this.#report(
        t,
        `利用者が作業 ${t.id} に直接伝えました: ${said}`,
        `作業「${t.title}」に送信しました: ${said}`,
        { asked: since },
      );
    } else this.#chose(t, since, `に送信しました: ${said}`);
  }

  tell({ id, text }: Ops['tell']): void {
    const t = this.#task(id);
    if (!isLive(t.state)) {
      must(!t.checking, '変更とテストを検査しています。検査が終わってから送信してください。');
      must(t.state !== 'proposed', 'まだ開始していません。開始してから送信してください。');
      this.#send(t, text, true);
      return;
    }
    const said = text.trim();
    must(said !== '', '内容を入力してください。', 'text');
    must(t.halt === null, 'この作業は停止しています。停止した後に送信してください。');
    this.#setTask(t, { queued: [...(t.queued ?? []), said] });
    this.#report(
      t,
      `利用者が作業 ${t.id} に直接伝えました: ${said}`,
      `作業「${t.title}」に送信しました: ${said}`,
      { hold: true },
    );
  }

  answer({ id, text }: Ops['answer']): void {
    this.#send(this.#task(id), text, true);
  }

  sendProposal({ id, text }: Ops['sendProposal']): void {
    const t = this.#task(id);
    const proposal = found(t.proposal, 'メインセッションの返信案は、もうありません。');
    this.#send(t, text, text.trim() !== proposal.trim());
  }

  dropProposal({ id }: Ops['dropProposal']): void {
    this.#setTask(this.#task(id), { proposal: null });
  }

  resume({ id }: Ops['resume']): void {
    const t = this.#task(id);
    must(t.state === 'stopped', 'この作業は停止していません。');
    const { since } = t;
    this.#begin(t, '続きから進めてください。');
    this.#chose(t, since, 'を再開しました。');
  }

  async stop({ id }: Ops['stop']): Promise<void> {
    const t = this.#task(id);
    must(isLive(t.state) || t.checking, 'この作業は実行中ではありません。');
    const command = this.#commands.get(id);
    if (command !== undefined) killTree(command.pid);
    if (!isLive(t.state)) {
      // 確認の途中。結果は使わず、再確認せるようにする
      this.#setTask(t, {
        checking: false,
        check: noCheck('検査を途中で停止しました。「もう一度検査」で、やり直せます。'),
      });
      return;
    }
    this.#setTask(t, { halt: 'あなたが停止しました' });
    const session = this.#actors.get(id)?.session;
    if (session?.turn === true) session.cancel();
    await this.#stopActor(id);
  }

  asDone({ id }: Ops['asDone']): void {
    const t = this.#task(id);
    must(t.state === 'unread' && !t.checking, '報告を読み取れなかった作業だけで使える操作です。');
    const summary = '利用者が返信を読み、作業が終わったと判断しました';
    const report = { status: 'done', summary, question: '', options: [] } as const;
    const { since } = t;
    this.#setTask(t, { report: { ...report, options: [] }, why: '' });
    if (t.kind === 'research') {
      const [last] = this.#messages((m) => m.project === t.project && m.who === t.id, 1);
      this.#setTask(t, { state: 'done', result: last?.text ?? '' });
      this.#report(
        t,
        `調査 ${id} は、${summary}。\n${cut(t.result, MAX_RESULT)}`,
        `調査「${t.title}」を完了にしました。`,
        { asked: since },
      );
      return;
    }
    this.#setTask(t, { state: 'check' });
    this.#chose(t, since, 'は終わっていると判断しました。変更とテストを検査します。');
    void this.#check(t, this.#area(t), 0);
  }

  recheck({ id }: Ops['recheck']): void {
    const t = this.#task(id);
    const can = t.kind !== 'research' && isOpen(t.state) && !isLive(t.state);
    must(can && !t.checking, '今は検査できません。実行中の作業が終わってから試してください。');
    this.#slot();
    void this.#check(t, this.#area(t), 0);
  }

  async approveAgreement({ id }: Ops['approveAgreement']): Promise<void> {
    const t = this.#task(id);
    const w = this.#area(t);
    const place = this.#place(t.place);
    must(
      t.state === 'agree' && !t.checking,
      'この共通仕様は、今は承認できません。画面の表示が変わるまで待ってください。',
    );
    const s = await this.#changes(w);
    must(
      s.dirty.length === 0,
      'コミットしていない変更があります。「修正を依頼」でコミットを頼んでから、承認してください。',
    );
    const files = s.files.filter((f) => !f.undone).map((f) => f.file);
    must(files.length > 0, '変更がないため、承認できません。');
    must(
      s.head === t.check?.head,
      '表示した後に変更が入りました。「もう一度検査」を押し、内容を確認してから承認してください。',
    );
    const agreement: Agreement = {
      id: `g${this.#store.next('agreement')}`,
      task: id,
      place: place.id,
      placeName: place.name,
      version: w.mode === 'worktree' ? s.head.slice(0, SHORT) : `${id}の結果`,
      files,
      at: now(),
    };
    await this.#copyAgreement(w, this.#agreementDir(agreement.id), files, s.head);
    this.#setProject(this.#project(t.project), { agreement });
    const { since } = t;
    this.#setTask(t, { state: 'done' });
    void this.#stopActor(id);
    this.#report(
      t,
      `利用者が共通仕様を承認しました。${place.name} の ${agreement.version}、ファイル: ${files.join('、')}。内容の要約: ${t.report?.summary ?? ''}\n残りの作業を頼んでください。`,
      `「${t.title}」を共通仕様として承認しました。ファイル: ${files.join('、')}`,
      { asked: since },
    );
  }

  async #copyAgreement(w: Area, dir: string, files: string[], head: string): Promise<void> {
    fs.mkdirSync(dir, { recursive: true });
    const keep = this.#keep(w);
    const patches: string[] = [];
    for (const f of files) {
      let body: Buffer | null;
      if (keep === null) {
        const r = await Git.tryGit(w.dir, ['show', `${head}:${f}`]);
        body = r.code === 0 ? r.out : null;
      } else {
        body = keep.contentAfter(f);
        patches.push(`${f}\n${await keep.patch(f)}`);
      }
      // 消したファイルは写せない。changes.diffに残る
      if (body === null) continue;
      const to = path.join(dir, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, body);
    }
    const args = ['diff', '--no-ext-diff', '--no-textconv', w.base, head];
    const diff = keep === null ? await Git.git(w.dir, args) : patches.join('\n');
    fs.writeFileSync(path.join(dir, 'changes.diff'), diff);
  }

  /** 確認した。Gitならマージ待ちに、その場の変更なら完了にする */
  accept({ id }: Ops['accept']): void {
    const t = this.#task(id);
    must(
      t.state === 'check' && !t.checking,
      'この作業は、今は承認できません。画面の表示が変わるまで待ってください。',
    );
    if (this.#area(t).mode !== 'worktree') {
      this.#complete(t, '');
      return;
    }
    const { since } = t;
    this.#setTask(t, { state: 'ready' });
    this.#chose(t, since, 'の変更を承認しました。');
    this.#waits(t);
  }

  async merged({ id }: Ops['merged']): Promise<void> {
    const t = this.#task(id);
    must(t.state === 'ready' && !t.checking, 'マージ待ちの作業だけで使える操作です。');
    const git = found(this.#place(t.place).git, 'Gitのないワークスペースです。');
    const args = ['merge-base', '--is-ancestor', t.check?.head ?? '', `refs/heads/${git.base}`];
    const inBase = (await Git.tryGit(git.top, args)).code === 0;
    this.#complete(
      t,
      inBase
        ? `${git.base} にマージされています`
        : `${git.base} に、このコミットは見つかりません（スカッシュマージなら正常です）`,
    );
  }

  #complete(t: Task, merged: string): void {
    const { since } = t;
    this.#setTask(t, { state: 'done', merged });
    void this.#stopActor(t.id);
    this.#report(
      t,
      `作業 ${t.id} の結果を、利用者が確認して完了にしました。`,
      `作業「${t.title}」を完了にしました。`,
      { asked: since },
    );
  }

  // ── Gitのない場所の変更を戻す ──
  #undoable(id: string): { t: Task; keep: Keep } {
    const t = this.#task(id);
    must(
      !isLive(t.state) && !t.checking,
      'この作業は実行中です。停止してから、元に戻してください。',
    );
    const area = this.#area(t);
    must(!area.gone, 'バックアップを削除したため、元に戻せません。');
    const keep = found(
      this.#keep(area),
      'この作業の変更は、作業用コピーの中だけにあります。元に戻す必要はありません。',
    );
    return { t, keep };
  }

  #afterUndo(t: Task, keep: Keep, r: UndoResult, what: string): UndoResult {
    if (t.check !== null) this.#setTask(t, { check: { ...t.check, files: keep.list() } });
    if (r.done.length > 0) {
      const done = `${what}: ${r.done.join('、')}`;
      this.#report(t, `利用者が作業 ${t.id} の変更を${done}`, `作業「${t.title}」の変更を${done}`, {
        hold: true,
      });
    }
    return r;
  }

  undo({ id, files, force }: Ops['undo']): UndoResult {
    must(files.length > 0, '元に戻すファイルを選んでください。', 'files');
    const { t, keep } = this.#undoable(id);
    return this.#afterUndo(t, keep, keep.undo(files, force), '元に戻しました');
  }

  redo({ id, files }: Ops['redo']): UndoResult {
    const { t, keep } = this.#undoable(id);
    return this.#afterUndo(t, keep, keep.redo(files), '再適用しました');
  }

  /** sureでなければ、消えるものを挙げるだけ */
  async cleanup({ id, sure }: Ops['cleanup']): Promise<{ preview: CleanupPreview | null }> {
    const w = found(this.#store.get('area', id), '作業フォルダが見つかりません。');
    must(!w.gone && w.mode !== 'read', 'すでに削除されています。');
    const used = this.#store.all('task', (t) => t.area === id && isOpen(t.state));
    must(
      used.length === 0,
      'このフォルダを使う作業が終わっていません。完了か中止にしてから削除してください。',
    );
    if (!sure) {
      const { mode, dir, branch, bytes } = w;
      const none = { dirty: [], ignored: [] };
      const { dirty, ignored } = mode === 'worktree' ? await Git.removable(w) : none;
      return { preview: { mode, dir, branch, bytes, dirty, ignored } };
    }
    if (w.mode === 'worktree') {
      await Git.removeWorktree(found(this.#place(w.place).git, 'Gitのないワークスペースです。'), w);
    } else {
      this.#keeps.delete(id);
      fs.rmSync(this.#keepDir(id), { recursive: true, force: true });
    }
    this.#store.put('area', Object.assign(w, { gone: true, bytes: 0 }));
    this.#touch();
    return { preview: null };
  }

  async diff(id: string, file: string): Promise<string> {
    const w = this.#area(this.#task(id));
    must(!w.gone, '作業用コピーかバックアップを削除したため、差分は表示できません。');
    const keep = this.#keep(w);
    return keep === null ? await Git.patch(w, file) : await keep.patch(file);
  }

  // ── 画面に渡す全体 ──
  #actorView(id: string): ActorView | null {
    const a = this.#actors.get(id);
    if (a === undefined) return null;
    const s = a.session;
    const tools = s === null ? [] : [...s.tools.entries()].slice(-12);
    const quiet = a.busy && s !== null && s.last > 0 && !s.asking;
    return {
      live: a.live.slice(-6000),
      tools: tools.map(([key, t]) => {
        const command = t['kind'] === 'execute' ? commandOf(t) : null;
        const title = command ?? asText(t['title']);
        return { id: key, title: title.slice(0, 200), status: asText(t['status']) };
      }),
      quiet: quiet ? Math.round((Date.now() - s.last) / 1000) : 0,
      flow: a.flow,
    };
  }

  /** すべてのプロジェクトから、利用者の番のものを待っている順に集める */
  #turns(): Waiting[] {
    const out: Waiting[] = [];
    for (const p of this.#store.all('project', (x) => !x.hidden)) {
      const add = (
        id: string,
        task: string | null,
        label: string,
        title: string,
        since: string,
      ): void => {
        out.push({ id, project: p.id, projectName: p.name, task, label, title, since });
      };
      const said = this.#messages((m) => m.project === p.id && m.who === 'main', 1)[0]?.at;
      const at = p.mainAt ?? said ?? p.at;
      if (p.main === 'stopped')
        add(`${p.id}-main`, null, 'メインセッションが停止中', p.mainWhy, at);
      if (p.question !== null)
        add(`${p.id}-question`, null, 'メインセッションからの質問', p.question.text, at);
      if (p.finish !== null) add(`${p.id}-finish`, null, '依頼の完了', p.finish, at);
      const tasks = this.#tasks(p.id);
      for (const t of tasks) {
        if (needsUser(t))
          add(t.id, t.id, STATE_LABEL[t.state], `${this.#placeName(t)}: ${t.title}`, t.since);
      }
      for (const { view: a } of this.#asks.values()) {
        if (a.project !== p.id) continue;
        const task = tasks.some((t) => t.id === a.actor) ? a.actor : null;
        add(a.id, task, '許可待ち', `${a.label}: ${a.command ?? a.title}`, a.at);
      }
    }
    return out.toSorted((a, b) => (a.since < b.since ? -1 : 1));
  }

  view(project: string): View {
    const asks = [...this.#asks.values()].map((a) => a.view);
    const projects = this.#store
      .all('project', (p) => !p.hidden)
      .map(({ inbox, ...p }) => ({
        ...p,
        waiting: inbox.length,
        live: this.#tasks(p.id).filter((t) => isLive(t.state)).length,
        auto: this.#auto.has(p.id),
      }));
    return {
      rev: this.#rev,
      practice: this.#o.practice,
      sample: this.#o.sample,
      examples: this.#o.examples,
      version: this.#o.kiro.version,
      settings: this.#settings(),
      rootAtRisk: this.#o.isUnpacked(path.dirname(this.root)),
      projects,
      turns: this.#turns(),
      asks: asks.filter((a) => a.project === project),
      places: this.#places(project),
      tasks: this.#tasks(project).map((t) => ({
        ...t,
        act: this.#actorView(t.id),
        asking: asks.some((a) => a.actor === t.id),
      })),
      tree: projects.flatMap((p) =>
        this.#tasks(p.id)
          .filter((t) => t.state !== 'dropped')
          .map(({ id, project: of, title, state, checking, job, ...t }) => ({
            id,
            project: of,
            title,
            state,
            checking,
            ...(job === undefined ? {} : { job }),
            place: this.#store.get('place', t.place ?? '')?.name ?? t.look?.name ?? '',
          })),
      ),
      main: this.#actorView(mainId(project)),
      msgs: this.#messages((m) => m.project === project, 300),
      perms: this.#store.all('perm', (p) => p.project === project).slice(-300),
      areas: this.#store.all('area', (a) => a.project === project && a.mode !== 'read'),
      running: this.#actors.size,
      kept: this.#store.all('area').reduce((n, a) => n + a.bytes, 0),
    };
  }

  async close(): Promise<void> {
    if (this.#closing) return;
    this.#closing = true;
    for (const p of this.#commands.values()) killTree(p.pid);
    for (const t of this.#store.all('task')) if (isLive(t.state)) t.halt = CLOSED;
    await Promise.all([...this.#actors.keys()].map(async (id) => await this.#stopActor(id)));
    this.#stopAll(CLOSED);
  }
}

/** メインセッションの提案のうち、作業の記録にそのまま入れる分 */
const pick = (
  { kind, title, goal, done }: Action & { type: 'start' },
  job: Job | undefined,
): Pick<Task, 'kind' | 'title' | 'goal' | 'done'> & Pick<Partial<Task>, 'job'> => ({
  kind,
  title,
  goal,
  done,
  ...(job === undefined ? {} : { job: job.id }),
});

/** フォルダの中のファイルの名前と中身の印 */
function fingerprint(dir: string): string {
  try {
    return fs
      .readdirSync(dir)
      .map((f) => `${f}:${Git.hashFile(path.join(dir, f))}`)
      .join('|');
  } catch {
    return '';
  }
}

/** .kiroのsteeringとspecsにある文書を、見出しつきで並べる */
function listDocs(root: string, max = 60): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return;
      const at = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(at);
      else if (e.isFile() && e.name.endsWith('.md')) {
        const text = fs.readFileSync(path.join(root, at), 'utf8').slice(0, 4000);
        const title = /^#+\s*(.+)$/m.exec(text)?.[1] ?? '';
        out.push(`  - ${at}${title === '' ? '' : `（${title.slice(0, 60)}）`}`);
      }
    }
  };
  walk('.kiro/steering');
  walk('.kiro/specs');
  return out;
}

/** 許可を求める操作の中身。編集なら新しい文、ほかは受け取ったままの内容 */
function detailOf(tool: Json): string {
  const edits = asList(tool['content'])
    .filter((c) => dig(c, 'type') === 'diff')
    .map((c) => asText(dig(c, 'newText')))
    .join('\n');
  return edits === '' ? JSON.stringify(tool['rawInput'] ?? {}, null, 2) : edits;
}

/** 途中で止まっている状態。確認しても、この状態のままにする */
const PAUSED: ReadonlySet<TaskState> = new Set(['question', 'blocked', 'unread', 'stopped']);

/** 操作の対象のうち、rootの中にあるもの */
const placesIn = (root: string, tool: Json): string[] =>
  filesOf(tool).flatMap((f) => inside(root, f) ?? []);

/** 検査の結果を1行で */
function checkLine(c: Check): string {
  const test = c.test === null ? '' : `、テスト${c.test.ok ? '合格' : '不合格'}`;
  const notes = c.notes.length > 0 ? `。${c.notes.join('')}` : '';
  return `変更${c.files.length}ファイル、コミット${c.log.length}件${test}${notes}`;
}

function checkMessage(t: Task, place: string, c: Check): string {
  const failed =
    c.test === null || c.test.ok ? '' : `\nテストの出力の終わり:\n${c.test.out.slice(-1500)}`;
  const wait = t.kind === 'agree' ? '\nこの共通仕様は、利用者が承認するまで待ってください。' : '';
  return `作業 ${t.id}（${place}「${t.title}」）が終わったと報告しました: ${t.report?.summary ?? ''}
管理アプリの検査: ${checkLine(c)}${failed}${wait}`;
}
