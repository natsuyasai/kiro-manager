// 管理役と画面の両方で使う形。どちらかだけを変えると、型の検査で分かる。
export type TaskState =
  | 'proposed'
  | 'preparing'
  | 'running'
  | 'question'
  | 'blocked'
  | 'agree'
  | 'check'
  | 'ready'
  | 'unread'
  | 'stopped'
  | 'done'
  | 'dropped';

/** agree: ほかの作業の前に決めておくこと / work: 変更する作業 / research: 調べるだけ */
export type TaskKind = 'agree' | 'work' | 'research';
export type ReportStatus = 'done' | 'question' | 'blocked';

/** worktree: Gitの写しで作業 / plain: その場で変更し、元の中身を保管 / read: 元のフォルダを読むだけ */
export type AreaMode = 'worktree' | 'plain' | 'read';

export interface Report {
  status: ReportStatus;
  summary: string;
  question: string;
  options: string[];
}

export interface ChangedFile {
  file: string;
  /** 文字のファイルでなければnull */
  add: number | null;
  del: number | null;
  /** unknown: Kiroの編集機能を通っていない。コマンドか、利用者か、ほかのプログラムによる変更 */
  origin: 'kiro' | 'unknown';
  undone: boolean;
}

export interface Commit {
  hash: string;
  subject: string;
}

export interface TestResult {
  ok: boolean;
  out: string;
  cmd: string;
  ms: number;
}

export interface Check {
  test: TestResult | null;
  files: ChangedFile[];
  log: Commit[];
  head: string;
  dirty: string[];
  notes: string[];
  at: string;
}

export interface GitPlace {
  /** repoのいちばん上 */
  top: string;
  /** repoのいちばん上から見た場所。いちばん上なら空 */
  sub: string;
  /** 写しの元にするブランチ */
  base: string;
}

/** Gitのないフォルダの大きさ */
export interface Size {
  files: number;
  bytes: number;
  /** 大きすぎて、始める前の全部の保管はしない */
  tooLarge: boolean;
  /** 1つが大きすぎて保管しないファイル */
  big: string[];
}

/** 場所を調べた結果。利用者に許可を聞く時に見せる */
export interface Look {
  dir: string;
  name: string;
  git: GitPlace | null;
  size: Size | null;
  notes: string[];
  prepare: string;
  test: string;
}

export interface Place {
  id: string;
  project: string;
  name: string;
  dir: string;
  git: GitPlace | null;
  size: Size | null;
  about: string;
  prepare: string;
  test: string;
  notes: string[];
}

export interface Task {
  id: string;
  project: string;
  /** どの頼みごとの作業か。2.0の記録にはない */
  job?: string;
  /** まだ許可していない場所ならnull */
  place: string | null;
  look: Look | null;
  kind: TaskKind;
  title: string;
  goal: string;
  done: string;
  state: TaskState;
  why: string;
  remember: string[];
  /** 始めた時の取り決めの番号 */
  agreed: string | null;
  proposal: string | null;
  report: Report | null;
  /** 調べた結果の本文 */
  result: string;
  check: Check | null;
  checking: boolean;
  prep: { ok: boolean; out: string } | null;
  warn: string;
  begun: boolean;
  merged: string;
  halt: string | null;
  /** この作業のフォルダを続けて使う */
  after: string | null;
  area: string | null;
  /** 今の状態になった時刻 */
  since: string;
  at: string;
}

export interface Question {
  text: string;
  options: string[];
}

/** 作業の前に決めたこと（API契約など） */
export interface Agreement {
  id: string;
  task: string;
  place: string;
  placeName: string;
  version: string;
  files: string[];
  at: string;
}

export type MainState = 'idle' | 'running' | 'stopped';

/** 利用者の頼みごと1つ。メインは、これを作業に分ける */
export interface Job {
  id: string;
  title: string;
}

export interface Project {
  id: string;
  /** 表示名。フォルダ名はdirの最後の部分で、表示名とは別に決められる */
  name: string;
  dir: string;
  /** 頼みごと。古い順。2.0の記録にはない */
  jobs?: Job[];
  main: MainState;
  mainWhy: string;
  inbox: string[];
  agreement: Agreement | null;
  question: Question | null;
  finish: string | null;
  started: boolean;
  hidden: boolean;
  at: string;
}

export interface CopiedFile {
  rel: string;
  hash: string;
}

export interface Area {
  id: string;
  project: string;
  place: string;
  mode: AreaMode;
  /** worktreeのいちばん上か、元のフォルダ */
  dir: string;
  /** Kiroを起動する場所 */
  cwd: string;
  branch: string;
  base: string;
  copied: CopiedFile[];
  prepared: boolean;
  /** 保管した元の中身の大きさ */
  bytes: number;
  gone: boolean;
}

export interface Message {
  id: string;
  project: string;
  /** user / main / manager / 作業の番号 */
  who: string;
  to: string;
  text: string;
  bad: string;
  at: string;
}

export interface Permission {
  id: string;
  project: string;
  actor: string;
  what: string;
  files: string[];
  yes: boolean;
  by: string;
  at: string;
}

export interface Settings {
  id: 'settings';
  /** 同時に動かす作業の数 */
  max: number;
  hooks: boolean;
  /** worktreeの置き場所 */
  wtRoot: string;
  /** プロジェクトのフォルダの置き場所 */
  root: string;
}

export interface Ask {
  id: string;
  actor: string;
  project: string;
  label: string;
  title: string;
  command: string | null;
  files: string[];
  care: string[];
  canRemember: boolean;
  detail: string;
  at: string;
}

export interface ToolView {
  id: string;
  title: string;
  status: string;
}

export interface ActorView {
  live: string;
  tools: ToolView[];
  /** 最後の動きからの秒数。動いていなければ0 */
  quiet: number;
  flow: boolean;
}

/** 入力の誤り。fieldがあれば、その欄のそばに出す */
export interface OpError {
  error: string;
  field?: string;
}

/** 利用者の番になっているもの */
export interface Turn {
  id: string;
  project: string;
  projectName: string;
  /** 開く作業。メインの用ならnull */
  task: string | null;
  label: string;
  title: string;
  since: string;
}

/** 横の一覧に出す作業。開いていないプロジェクトの分も届く */
export type TreeTask = Pick<Task, 'id' | 'project' | 'title' | 'state' | 'checking' | 'job'> & {
  place: string;
};

export type TaskView = Task & { act: ActorView | null; asking: boolean };
export type ProjectView = Omit<Project, 'inbox'> & { waiting: number; live: number };

export interface View {
  rev: number;
  practice: boolean;
  sample: boolean;
  /** 見本で最初に送る文の例 */
  examples: string[];
  version: string;
  settings: Settings;
  projects: ProjectView[];
  turns: Turn[];
  asks: Ask[];
  places: Place[];
  tasks: TaskView[];
  tree: TreeTask[];
  main: ActorView | null;
  msgs: Message[];
  perms: Permission[];
  areas: Area[];
  /** 動いているKiroの数 */
  running: number;
  /** 保管している元の中身の大きさの合計 */
  kept: number;
}

export interface CleanupPreview {
  mode: AreaMode;
  dir: string;
  branch: string;
  bytes: number;
  dirty: string[];
  ignored: string[];
}

export interface PlaceInput {
  name: string;
  base: string;
  about: string;
  prepare: string;
  test: string;
}

interface ById {
  id: string;
}
interface ByProject {
  project: string;
}

/** 画面から頼める操作と、その引数 */
export interface Ops {
  permit: { id: string; yes: boolean; remember: boolean };
  say: { project: string; text: string };
  resumeMain: ByProject;
  stopMain: ByProject;
  keepGoing: ByProject;
  newProject: { name: string; folder: string };
  /** 表示名だけを変える */
  renameProject: { id: string; name: string };
  /** フォルダの名前だけを変える */
  moveProject: { id: string; folder: string };
  hideProject: ById;
  look: { project: string; dir: string };
  addPlace: PlaceInput & { project: string; dir: string };
  savePlace: PlaceInput & ById;
  removePlace: ById;
  setSettings: { max: number; hooks: boolean; wtRoot: string; root: string };
  approveStart: { id: string; title: string; goal: string; done: string; place: PlaceInput | null };
  dropTask: ById;
  answer: { id: string; text: string };
  sendProposal: { id: string; text: string };
  dropProposal: ById;
  resume: ById;
  stop: ById;
  asDone: ById;
  recheck: ById;
  approveAgreement: ById;
  accept: ById;
  merged: ById;
  undo: { id: string; files: string[]; force: boolean };
  redo: { id: string; files: string[] };
  cleanup: { id: string; sure: boolean };
  quit: Record<string, never>;
}

export type Op = keyof Ops;
export type Nothing = Record<string, never>;

/** 戻せなかったファイルと、その理由 */
export interface UndoResult {
  done: string[];
  changed: string[];
  failed: { file: string; why: string }[];
}

/** 結果を返す操作だけを書く。ほかは空の結果 */
export interface OpResults {
  newProject: { id: string };
  look: Look;
  addPlace: { id: string };
  undo: UndoResult;
  redo: UndoResult;
  /** 片付けた後はnull */
  cleanup: { preview: CleanupPreview | null };
}

export type OpResult<K extends Op> = K extends keyof OpResults ? OpResults[K] : Nothing;
