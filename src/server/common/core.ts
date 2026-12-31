// 記録と、画面への知らせ。ほかの部分は、これを通して記録を読み書きする。
import { FIRST_PICK } from '../../shared/models.ts';
import { homeId, homePlace, isHome } from '../../shared/places.ts';
import { PANE } from '../../shared/states.ts';
import { TOOL_IDS, toolNow } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type {
  Area,
  Mark,
  Message,
  OrderWay,
  Place,
  Project,
  Settings,
  Task,
  Thought,
} from '../../shared/types.ts';
import { found } from './errors.ts';
import type { Store } from './store.ts';
import { now } from './values.ts';

const TOUCH_MS = 80;
/** 1つのプロジェクトに残す、考えた内容の数。古いものから消す */
const MAX_THOUGHTS = 200;

/** 動かすツールのファイルと、先に付ける引数 */
export interface Program {
  cmd: string;
  pre: string[];
  version: string;
}

export interface ManagerOptions {
  store: Store;
  /** 記録を置くフォルダ */
  data: string;
  /** 見つかったツール */
  tools: Partial<Record<ToolId, Program>>;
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

export class Core {
  readonly options: ManagerOptions;
  readonly store: Store;
  readonly #waiters = new Set<() => void>();
  #touching: NodeJS.Timeout | null = null;
  rev = 1;
  closing = false;
  /** 変わったことが落ち着くたびに見直すこと。順番待ちや、止まっていないかの確認 */
  readonly onSettle: (() => void)[] = [];
  /** 利用者が、カードで答えた時 */
  readonly onChose: ((project: string, job: string | undefined) => void)[] = [];
  /** 削除のために止めているプロジェクト。新しいことを始めない */
  readonly ending = new Set<string>();
  /** フォルダを付け直している途中のプロジェクト。終わるまで、新しいことを始めない */
  readonly moving = new Set<string>();

  constructor(o: ManagerOptions) {
    this.options = o;
    this.store = o.store;
  }

  /** 削除か、フォルダの付け直しの途中 */
  isHeld(project: string): boolean {
    return this.ending.has(project) || this.moving.has(project);
  }

  touch(): void {
    if (this.#touching !== null) return;
    this.#touching = setTimeout(() => {
      this.#touching = null;
      this.rev++;
      for (const wake of this.#waiters) wake();
      this.#waiters.clear();
      for (const look of this.onSettle) look();
    }, TOUCH_MS);
  }

  /** 画面が持っている版と違うものになるまで待つ */
  async wait(rev: number, ms: number): Promise<void> {
    if (this.rev !== rev) return;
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

  log(
    project: string,
    who: string,
    to: string,
    text: string,
    {
      bad = '',
      thought,
      ...about
    }: { bad?: string; thought?: Thought | undefined } & Partial<
      Pick<
        Message,
        'task' | 'asked' | 'quiet' | 'way' | 'step' | 'marks' | 'job' | 'reply' | 'files'
      >
    > = {},
  ): string {
    const id = `m${String(this.store.next('msg')).padStart(7, '0')}`;
    this.store.put('msg', { id, project, who, to, text, bad, ...about, at: now() });
    if (thought !== undefined) this.think(id, thought);
    this.touch();
    return id;
  }

  /** 考えた内容を、発言に付けて残す */
  think(message: string, thought: Thought): void {
    const m = this.store.get('msg', message);
    if (m === undefined) return;
    this.store.put('thought', { ...thought, project: m.project });
    this.store.put('msg', { ...m, thought: thought.id });
    const all = this.store.all('thought', (x) => x.project === m.project);
    const old = new Set(all.slice(0, -MAX_THOUGHTS).map((x) => x.id));
    if (old.size === 0) return;
    for (const { thought: at, ...rest } of this.store.all('msg', (x) => old.has(x.thought ?? '')))
      if (at !== undefined) this.store.put('msg', rest);
    for (const id of old) this.store.del('thought', id);
  }

  /** 任せたサブエージェントを、発言に付けて残す */
  delegated(message: string, marks: Mark[]): void {
    const m = this.store.get('msg', message);
    if (m !== undefined) this.store.put('msg', { ...m, marks });
  }

  /** 送った指示が、どう届いたかを残す */
  delivered(id: string, way: OrderWay): void {
    const m = this.store.get('msg', id);
    if (m === undefined) return;
    this.store.put('msg', { ...m, way, ...(way === 'sent' ? {} : { got: now() }) });
    this.touch();
  }

  /** どの依頼の発言かが、後で分かった。いくつもの依頼に分かれたら、どれとも決めない */
  tie(id: string, job: string | undefined): void {
    const m = this.store.get('msg', id);
    if (m === undefined) return;
    const { job: _, ...rest } = m;
    this.store.put('msg', job === undefined ? rest : { ...rest, job });
    this.touch();
  }

  messages(keep: (m: Message) => boolean, last: number): Message[] {
    return this.store.all('msg', keep).slice(-last);
  }

  settings(): Settings {
    // 前の版の記録にない項目は、初めの値で補う
    return {
      id: 'settings',
      max: 2,
      hooks: true,
      backs: false,
      code: false,
      wtRoot: this.options.wtRoot,
      root: this.options.root,
      sendKey: 'enter',
      theme: 'system',
      pane: PANE.first,
      tree: true,
      pick: FIRST_PICK,
      ...this.store.get('kv', 'settings'),
    };
  }

  /** このPCで見つかったツール */
  get here(): ToolId[] {
    return TOOL_IDS.filter((id) => this.options.tools[id] !== undefined);
  }

  /** 会話を進めるツール。アプリ設定で選んだもの。まだ選んでいない間は、前の版と同じように、その所で選んだもの */
  toolOf(x: Pick<Project | Place, 'tool'>): ToolId {
    return toolNow(this.settings().tool, x.tool, this.here);
  }

  /** 作業の場所。登録したワークスペースか、プロジェクトのフォルダそのもの */
  findPlace(id: string | null): Place | undefined {
    if (!isHome(id)) return this.store.get('place', id ?? '');
    const p = this.store.all('project', (x) => homeId(x.id) === id)[0];
    return p === undefined ? undefined : homePlace(p);
  }

  placeOf(id: string | null): Place {
    return found(
      this.findPlace(id),
      'ワークスペースの記録が見つかりません。画面を再読み込みしてください。',
    );
  }

  taskOf(id: string): Task {
    return found(this.store.get('task', id), '作業が見つかりません。');
  }

  projectOf(id: string): Project {
    return found(this.store.get('project', id), 'プロジェクトが見つかりません。');
  }

  areaOf(t: Task): Area {
    return found(this.store.get('area', t.area ?? ''), 'まだ開始していない作業です。');
  }

  tasksOf(project: string): Task[] {
    return this.store.all('task', (t) => t.project === project);
  }

  placesOf(project: string): Place[] {
    return this.store.all('place', (p) => p.project === project);
  }

  placeName(t: Task): string {
    return this.findPlace(t.place)?.name ?? t.look?.name ?? '';
  }

  setTask(t: Task, change: Partial<Task>): void {
    const at = now();
    if (change.state !== undefined && change.state !== t.state) t.since = at;
    Object.assign(t, change, { at });
    this.store.put('task', t);
    this.touch();
  }

  setProject(p: Project, change: Partial<Project>): void {
    Object.assign(p, change, change.main === 'stopped' ? { mainAt: now() } : {});
    this.store.put('project', p);
    this.touch();
  }

  /** 利用者がカードで選んだことを、会話に1行で残す。Kiroには伝えない */
  chose(t: Task, asked: string, what: string): void {
    this.log(t.project, 'manager', 'main', `作業「${t.title}」${what}`, { task: t.id, asked });
    for (const heard of this.onChose) heard(t.project, t.job);
  }

  /** 出来事を会話に残した後で、利用者を待ち始める。カードが、その出来事の下に並ぶ */
  waitsForUser(t: Task): void {
    t.since = now();
    this.setTask(t, {});
  }
}
