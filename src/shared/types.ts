// このアプリと画面の両方で使う形。どちらかだけを変えると、型の検査で分かる。
import type { KitItem } from './kit.ts';
import type { FixedId } from './fixed.ts';
import type { ToolHere, ToolId } from './tools.ts';

export type TaskState =
  | 'proposed'
  /** 開始は決まっていて、順番を待っている */
  | 'queued'
  | 'preparing'
  | 'running'
  | 'plan'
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
export type ReportStatus = 'done' | 'question' | 'blocked' | 'plan';

/** worktree: Gitの写しで作業 / plain: その場で変更し、変更前の内容を保管 / read: 元のフォルダを読むだけ */
export type AreaMode = 'worktree' | 'plain' | 'read';

/** ワークフローの計画の1段 */
export interface PlanStep {
  /** ワークフローの中での段の番号。英数字 */
  id: string;
  title: string;
  what: string;
  /** ファイルを変更する */
  changes: boolean;
}

export interface Report {
  status: ReportStatus;
  summary: string;
  question: string;
  options: string[];
  /** 承認を求めている計画。statusがplanの時だけ */
  plan?: PlanStep[];
}

export type FlowState = 'running' | 'paused' | 'completed' | 'failed' | 'aborted';

/** 動き始めたワークフローの1段 */
export interface FlowStep {
  id: string;
  /** 計画に書いた名前。計画にない段は、番号のまま */
  title: string;
  agent: string;
  state: FlowState | 'pending' | 'skipped';
  /** 承認した計画になかった段 */
  extra?: boolean;
  /** 計画の段を並べるために、Kiroが初めに1つだけ動かす段。計画にはないが、計画どおりの進み方に含める */
  lead?: true;
  /** 始まりの知らせが届いた時刻。2.29までの記録にはない */
  at?: string;
  /** 終わりの知らせが届いた時刻。様子を聞いて終わりが分かった時は、分からないので付けない */
  ended?: string;
  /** 何回目か。2回目からだけ */
  round?: number;
  /** 並べて進む段のまとまりと、その中の何列目か */
  side?: { id: string; lane: number };
  /** 繰り返しの中の段 */
  loop?: true;
  /** 自分では作業せず、外の変化を待つ段 */
  watch?: true;
}

export interface FlowRun {
  id: string;
  name: string;
  state: FlowState;
  steps: FlowStep[];
  /** 止まって返事を待っている段が聞いていること */
  question: string;
  /** その段のセッションの番号。段からの質問でなければ空 */
  asker: string;
  at: string;
  /** 終わった時刻。終わるまでは空 */
  ended: string;
}

/** ワークフローを使う作業だけにある */
export interface Flow {
  /** 計画を承認し、まだ始まっていない。始められるのは1回だけ */
  approved: boolean;
  /** いちばん新しいワークフロー */
  run: FlowRun | null;
}

/** Kiroが選べるモデル。一覧は、Kiroから受け取ったもの */
export interface ModelItem {
  id: string;
  name: string;
  /** クレジットの消費の倍率。Kiroが知らせなければnull */
  rate: number | null;
  /** 選べるエフォート。低い順。なければ空 */
  levels: string[];
  /** 指定しない時のエフォート */
  standard: string;
}

/** 利用者が選んだモデルとエフォート。空なら、既定を使う */
export interface KiroPick {
  model: string;
  effort: string;
}

/** Kiroが、使っていると知らせたもの */
export interface KiroUse {
  model: string;
  name: string;
  /** エフォートのないモデルでは空 */
  effort: string;
}

/** Kiroのセッション1つ分。アプリが止めた後も、最後の様子として残す */
export interface KiroChat {
  /** どのツールのセッションか。なければKiro */
  tool?: ToolId;
  /** Kiroが付けた番号 */
  id: string;
  /** コンテキスト使用量（%）。Kiroがまだ知らせていなければnull。0とは違う */
  filled: number | null;
  /** 使ったクレジットの合計。新しいセッションに替わっても、足し続ける。2.28までの記録と、Kiroが知らせない時はない */
  credits?: number;
  /** creditsのうち、前のセッションまでの分 */
  earlier?: number;
  /** 前回の応答で使ったクレジット */
  lately?: number;
  /** API料金での目安（米ドル）の合計。金額で知らせるツールだけ。新しいセッションに替わっても、足し続ける */
  cost?: number;
  /** costのうち、前のセッションまでの分 */
  spent?: number;
  /** Kiroが、このセッションの古い会話を短くまとめた回数。なければ0 */
  compacted?: number;
  /** 使用量の内訳。多い順。2.44までの記録と、Kiroが知らせない時はない */
  parts?: ContextPart[];
  /** コマンドの隔離（サンドボックス）が効いているか。Kiroが知らせた時だけ */
  sandbox?: SandboxState;
}

export type ContextKind = 'files' | 'tools' | 'memory' | 'replies' | 'sent' | 'read';
/** 使用量のうち、1つの種類が使っている割合（%） */
export interface ContextPart {
  kind: ContextKind;
  percent: number;
}
/** active: 効いている / disabled: 使っていない / unavailable: 使う設定だが、動かせない */
export type SandboxState = 'active' | 'disabled' | 'unavailable';

/** 応答が、Kiroの都合で途中で終わった理由 */
export type CutShort = 'max_tokens' | 'max_turn_requests' | 'refusal';

export interface ChangedFile {
  file: string;
  /** 文字のファイルでなければnull */
  add: number | null;
  del: number | null;
  /**
   * unknown: 編集機能を通っていない。コマンドか、利用者か、ほかのプログラムによる変更。
   * outside: 作業の間の、コマンドが動いていない時の変更。利用者か、ほかのプログラムによる。2.59までの記録にはない
   */
  origin: 'kiro' | 'unknown' | 'outside';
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
  /** メインセッションだけでは受け入れられない理由。fix: 直せばよい / user: 利用者が決める。2.8までの記録にはない */
  bar?: { by: 'fix' | 'user'; why: string };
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

/** プロジェクトに使う前に調べた、フォルダの様子 */
export interface ProjectLook {
  dir: string;
  /** まだなく、作成する時に作るフォルダ */
  isNew: boolean;
  notes: string[];
}

/** same: 記録にあるファイルやコミットが見つかる / differs: 1つも見つからない / unknown: 比べられる記録がない */
export type MoveMatch = 'same' | 'differs' | 'unknown';

/** フォルダを付け直す前に見せる内容 */
export interface MoveLook {
  /** 記録にある、今の場所 */
  from: string;
  dir: string;
  match: MoveMatch;
  notes: string[];
  /** 一緒に付いていくワークスペース。元にも先にもないものは、見つからないまま付いていく */
  along: (FolderItem & { found: boolean })[];
  /** 新しい場所には見つからず、元の場所のまま残すワークスペース */
  stays: (FolderItem & { why: string })[];
}

export interface FolderItem {
  name: string;
  dir: string;
}

/** フォルダを選ぶ時の、1つのフォルダの中 */
export interface Folders {
  /** 空なら、初めの一覧（ユーザーフォルダとドライブ） */
  dir: string;
  /** 1つ上。初めの一覧に戻る時は空。それより上がなければnull */
  up: string | null;
  items: FolderItem[];
  /** 多すぎて出していない数 */
  more: number;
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
  /** この中の作業のモデルとエージェントを選んだ時のツール。2.55までは、この中の作業を進めるツールだった。なければKiro */
  tool?: ToolId;
  /** この中の作業が使うモデル。2.8までの記録と、選んでいない時はない */
  pick?: KiroPick;
  /** この中の作業を進めるエージェント。空か、2.45までの記録なら、Kiroの標準 */
  agent?: string;
  /** 上とは別のツールで選んだ、モデルとエージェント。元のツールに戻すと、また使う。2.59までの記録と、選んでいない時はない */
  kept?: Partial<Record<ToolId, { pick?: KiroPick; agent?: string }>>;
}

export interface Task {
  id: string;
  project: string;
  /** どの依頼の作業か。2.0の記録にはない */
  job?: string;
  /** 利用者が、メインセッションを通さずに始めた */
  direct?: boolean;
  /** メインセッションが、プロジェクトのフォルダに自分で書いた分。作業ではなく、変更の記録 */
  own?: boolean;
  /** どの計画の作業か。計画なしで始めた作業にはない */
  plan?: string;
  /** 利用者に任されて、メインセッションが返事と結果の受け入れを進めている */
  led?: boolean;
  /** 順番が来たら渡す文。あれば、空きを待っている */
  next?: string | undefined;
  /** 順番を待つ間に停止した時の、まだ渡していない文。再開した時に渡す。2.20までの記録にはない */
  left?: string | undefined;
  /** すべて停止したか、アプリが終わった時に動いていた。計画を再開すると、一緒に再開する */
  paused?: boolean;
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
  /** 始めた時の共通仕様の番号 */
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
  /** 2.19までの版が残した、まだ渡していない指示 */
  queued?: string[];
  /** 実行中に送られ、まだKiroが読んでいない指示。2.19までの記録にはない */
  orders?: Order[];
  /** 2.5までの記録と、ワークフローを使わない作業にはない */
  flow?: Flow;
  /** できるまで繰り返す時の、繰り返しの上限。2.47までの記録と、使わない時はない */
  rounds?: number;
  /** いちばん新しい応答が使ったモデル。2.8までの記録にはない */
  used?: KiroUse;
  /** いちばん新しいKiroのセッション。2.27までの記録と、まだ始めていない作業にはない */
  chat?: KiroChat;
  /** ワークフローの段の番号ごとの、いちばん新しいセッション。2.27までの記録にはない */
  stepChats?: Record<string, KiroChat>;
  /** 渡したファイルの写しの名前。2.16までの記録と、渡していない作業にはない */
  handed?: string[];
  /** Kiroが途中で終了した後、自動で再開した。報告が届いたら消す */
  retried?: boolean | undefined;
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
  /** 2.12までの記録にはない */
  id?: string;
  /** どの依頼の質問か。2.12までの記録にはない */
  job?: string;
  at?: string;
  /** アプリが自分で出した確認。メインセッションの質問には付かない */
  by?: 'app';
}

/** 依頼の完了の報告。利用者が確認済みにするまで残す */
export interface Finish {
  /** 2.12までの記録から移したもので、分からなければ空 */
  job: string;
  text: string;
  at: string;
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
  /** どの依頼で決めたか。2.12までの記録にはない */
  job?: string;
}

/** plan: 計画を1回承認すれば、メインセッションが進める / each: 開始、返事、結果を1つずつ確認する */
export type Pace = 'plan' | 'each';

/** 任せ方。1つずつ確認する、計画だけ確認する、計画も任せる */
export type Trust = 'each' | 'plan' | 'all';

/** proposed: 承認待ち / active: 進行中 / paused: 一時停止 / done: 完了の報告済み / over: 中止したか、別の計画に入れ替わった */
export type PlanState = 'proposed' | 'active' | 'paused' | 'done' | 'over';

/** stop: 利用者かアプリの終了で止まった / limit: 続けて進められる回数に届いた / stuck: 次に進める方法が決まらない */
export type PauseReason = 'stop' | 'limit' | 'stuck';

/** 任せる計画の手順。ワークフローの段（PlanStep）とは別のもの */
export interface LeadStep {
  id: string;
  /** まだ許可していない場所ならnull */
  place: string | null;
  look: Look | null;
  kind: TaskKind;
  title: string;
  /** すること。利用者が読む短い説明 */
  what: string;
  /** Kiroのワークフローで進めるか。承認する時に、利用者が決める */
  flow?: boolean;
  /** 始めた作業 */
  task: string | null;
}

/** 利用者が1回承認すると、この中だけは、メインセッションが確認なしで進める */
export interface Plan {
  id: string;
  project: string;
  job?: string;
  goal: string;
  steps: LeadStep[];
  state: PlanState;
  /** 進行中の計画への追加なら、その計画 */
  adds: string | null;
  pause: { by: PauseReason; why: string } | null;
  /** 承認してから、利用者を待たずにKiroを動かした回数と、その上限 */
  used: number;
  max: number;
  since: string;
  at: string;
}

export type MainState = 'idle' | 'running' | 'stopped';

/** 利用者の依頼1つ。メインセッションは、これを作業に分ける */
export interface Job {
  id: string;
  title: string;
  /** 利用者が、メインセッションを通さずに始めたセッション。作業は1つだけ */
  direct?: boolean;
  /** 完了を報告した時刻。続きが始まると消える。2.12までの記録にはない */
  over?: string;
  /** 何も動いていないことを、メインセッションに1度伝えた */
  nudged?: boolean;
  /** 完了を報告した時の文。会話を始め直す時に引き継ぐ。2.15までの記録にはない */
  result?: string;
  /** 利用者がこの依頼について書いた後、まだ計画を始めていない。承認を省く設定で、計画を1つだけ始められる */
  free?: boolean;
}

/** user: 利用者の指示から残した / work: 作業の報告などから分かった */
export type NoteFrom = 'user' | 'work';

/** プロジェクトの記憶の1つ */
export interface Note {
  id: string;
  text: string;
  from: NoteFrom;
  at: string;
}

/** 強い順。拒否は、ほかのどのルールよりも強い */
export type RuleEffect = 'deny' | 'ask' | 'allow';
/** ルールの対象の操作。名前は、Kiroのpermissions.yamlと同じ。builtinとallは、どの操作にも当たる */
export type RuleTarget =
  | 'shell'
  | 'fs_read'
  | 'fs_write'
  | 'filesystem'
  | 'web_fetch'
  | 'web_search'
  | 'builtin'
  | 'all';

/** 利用者が決めた、許可、確認、拒否のルール。形は、Kiroのpermissions.yamlの1項目と同じ */
export interface RuleBody {
  capability: RuleTarget;
  /** 当てはまるパターン。空なら、その操作のすべて */
  match: string[];
  /** 当てはめないパターン */
  exclude: string[];
  effect: RuleEffect;
}
export interface Rule extends RuleBody {
  id: string;
  /** 取り込んだ元のファイル。自分で書いたルールにはない */
  source?: string;
}
/** 取り込んだpermissions.yaml。取り込んだ時の内容の印と比べて、変わったかどうかを見る */
export interface RuleSource {
  file: string;
  stamp: string;
  at: string;
}
/** 自動承認の範囲で分ける、操作の種類 */
export type OpKind =
  | 'delete'
  | 'history'
  | 'install'
  | 'network'
  | 'unknown'
  | 'outside'
  | 'loss'
  | 'push'
  | 'publish'
  | 'system'
  | 'guard'
  | 'flow'
  | 'extra';
/** 種類ごとの、自動承認がオンの間の答え */
export type AutoRange = Record<OpKind, RuleEffect>;

export interface RuleSet {
  rules: Rule[];
  sources: RuleSource[];
}

/** new: まだ取り込んでいない / same: 取り込んだ時のまま / changed: 取り込んだ後に変わった / gone: 元のファイルがない */
export type RuleFileState = 'new' | 'same' | 'changed' | 'gone';
export interface RuleFile {
  file: string;
  state: RuleFileState;
  /** Kiroが自分でこのファイルを使うと、プッシュが、このアプリに確認の届かないまま動く */
  pushes: boolean;
}

/** 取り込む前に見せる内容 */
export interface RulePreview {
  file: string;
  stamp: string;
  /** 読めない理由。あれば、1つも取り込まない */
  bad: string;
  rules: RuleBody[];
  /** このアプリでは使えない項目と、その理由 */
  unusable: { text: string; why: string }[];
  /** 取り込むと、確認なしで動くようになる、注意が要るコマンドの例 */
  wide: string[];
  /** 前に同じファイルから取り込んでいて、入れ替わるルールの数 */
  replaces: number;
}

/** 試した結果 */
export interface RuleTrial {
  effect: RuleEffect;
  why: string[];
}

export interface Project {
  id: string;
  /** 表示名。フォルダ名はdirの最後の部分で、表示名とは別に決められる */
  name: string;
  dir: string;
  /** 依頼。古い順。2.0の記録にはない */
  jobs?: Job[];
  main: MainState;
  mainWhy: string;
  /** メインセッションが利用者を待ち始めた時刻。2.1までの記録にはない */
  mainAt?: string;
  /** 計画と一緒に止めた。計画を再開すれば続くので、カードは計画の1枚にまとめる。2.20までの記録にはない */
  mainWith?: boolean;
  inbox: string[];
  agreement: Agreement | null;
  /** 前に承認した共通仕様。新しい順。2.12までの記録にはない */
  agreements?: Agreement[];
  question: Question | null;
  /** 今の質問に答えた後に出す質問。2.8までの記録にはない */
  more?: Question[];
  /** 2.12までの記録の、完了の報告。起動した時にfinishesへ移す */
  finish: string | null;
  finishes?: Finish[];
  /** メインセッションが自分で書いている依頼と、変更前の内容を残した記録。openは、まだまとめていない */
  own?: { job: string; area: string; open: boolean; at?: string } | null;
  /** 1つずつ確認するか、計画で進めるか。なければplan。画面では、skipPlanと合わせて任せ方（trust.ts）として見せる */
  pace?: Pace;
  /** このプロジェクトだけの指示。2.15までの記録と、書いていない時はない */
  guide?: string;
  /** プロジェクトの記憶。古い順。2.15までの記録にはない */
  memory?: Note[];
  /** 計画のない間に、利用者の文なしで応答した回数 */
  solo?: number;
  started: boolean;
  /** 2.9までの版で、一覧から外した。削除の途中もtrue */
  hidden: boolean;
  /** 表示名を利用者が決めた */
  named?: boolean;
  /** 既定のフォルダの中ではなく、利用者が指定したフォルダを使う。2.4までの記録にはない */
  free?: boolean;
  /** 自動承認の説明を見せた時の種類。plain: Gitのないワークスペースの注意も見せた。2.1までの記録にはない */
  autoTold?: 'git' | 'plain';
  /** 自動承認を、起動し直しても残す。初めはオフ */
  autoKeep?: boolean;
  /** 残す設定の時だけ書く、今の自動承認の様子 */
  autoLast?: boolean;
  /** 自動承認の範囲。2.31までの記録と、選んでいない時はなく、知っているコマンドだけを任せる */
  range?: AutoRange;
  /** ワークスペースと同じ名前でも使ってよいと利用者が答えた、プロジェクトのフォルダの中のフォルダの名前。2.49までの記録にはない */
  namesakes?: string[];
  /** 計画も任せる。初めはオフ。1つずつ確認する時は使わない */
  skipPlan?: boolean;
  /** このプロジェクトだけの、許可のルール。2.18までの記録と、決めていない時はない */
  ruleSet?: RuleSet;
  /** メインセッションのモデルとエージェントを選んだ時のツール。2.55までは、メインセッションを進めるツールだった。なければKiro */
  tool?: ToolId;
  /** メインセッションが使うモデル。2.8までの記録と、選んでいない時はない */
  pick?: KiroPick;
  /** メインセッションを進めるエージェント。空か、2.45までの記録なら、Kiroの標準 */
  agent?: string;
  /** 上とは別のツールで選んだ、モデルとエージェント。元のツールに戻すと、また使う。2.59までの記録と、選んでいない時はない */
  kept?: Partial<Record<ToolId, { pick?: KiroPick; agent?: string }>>;
  /** メインセッションの、いちばん新しい応答が使ったモデル */
  used?: KiroUse;
  /** メインセッションの、いちばん新しいKiroのセッション。2.27までの記録にはない */
  chat?: KiroChat;
  /** 後でやること。古い順。2.38までの記録にはない */
  later?: Later[];
  /**
   * 利用者が見た、いちばん新しい会話の番号。作った時は空で、届いた返事はすべて新しい返事になる。
   * 2.41までの記録にない時は、起動した時に、その時の最後の会話を入れる
   */
  seen?: string;
  /** プロジェクトのフォルダを、このアプリが新しく作った。2.9までの記録にはない */
  made?: boolean;
  /** 削除の途中。終わると、記録ごとなくなる */
  deleting?: Deleting;
  at: string;
}

/** 削除しきれなかったもの */
export interface Leftover {
  dir: string;
  why: string;
}

export interface Deleting {
  left: Leftover[];
  /** 消す共通仕様の番号。作業の記録を先に消しても、続きができるように残す */
  agreements: string[];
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
  /** 保管した変更前の内容の大きさ */
  bytes: number;
  gone: boolean;
}

/**
 * 実行中のセッションに書いた指示が、どう届いたか。
 * wait: まだ渡していない / sent: Kiroが受け取り、まだ読んでいない / steer: 応答の途中で読んだ /
 * after: 応答が終わった後に渡した / cut: 操作を止めて渡した
 */
export type OrderWay = 'wait' | 'sent' | 'steer' | 'after' | 'cut';

/** 応答の途中にあった、Kiroの操作か、送った指示。posは、その時までに書かれた返事の長さ */
export type Mark = { pos: number } & ({ tool: ToolView } | { note: string });

/** ワークフローの段の会話 */
export interface StepTalk {
  /** 段の番号 */
  id: string;
  title: string;
  state: FlowStep['state'];
  /** 許可への回答を待っている */
  asking?: boolean;
  /** この段から、最後に知らせが届いた時刻 */
  heard?: string;
  text: string;
  marks: Mark[];
  thought?: Thinking;
}

/** 実行中に書いて、まだKiroが読んでいない指示 */
export interface Order {
  /** 会話の記録の番号 */
  id: string;
  text: string;
  /** lead: メインセッションが伝えた */
  who: 'user' | 'lead';
  /** 段に宛てた時だけ、その番号 */
  step?: string;
}

/** 返信先の写し。元の発言が表示されていなくても、何への返信かが分かる */
export interface ReplyTo {
  /** 発言か、カードの番号 */
  id: string;
  /** cardなら、カードが出た時刻。答えた後の1行を、この時刻で探す */
  at: string;
  who: 'user' | 'main' | 'manager' | 'card';
  /** 元の文の初め */
  text: string;
}

/** 応答の途中の、Kiroが考えている内容。長いので、画面には番号だけを渡し、開いた時に読む */
export interface Thinking {
  id: string;
  /** 届いた長さ。増えたら、続きがある */
  size: number;
}

/** 考えた内容の記録。返答とは別に残し、Kiroにも、返信の引用にも渡さない */
export interface Thought {
  id: string;
  text: string;
  /** 長いので、初めの部分を省いた */
  cut: boolean;
}

/** 後でやること。依頼にする前の書き留め */
export interface Later {
  id: string;
  text: string;
  at: string;
}

/** ファイルの今の中身。文字でも画像でもなければ、パスだけ */
export interface FileContent {
  path: string;
  text?: string;
  /** 画像。data:で始まる */
  picture?: string;
  /** 長いので、初めの部分だけ */
  cut?: boolean;
}

/** 検索で見つかったもの */
export interface Found {
  kind: 'project' | 'request' | 'task' | 'note' | 'message';
  id: string;
  project: string;
  projectName: string;
  /** 名前か、合った所の前後 */
  text: string;
  /** 結果の文か、ワークスペースの名前 */
  more?: string;
  at: string;
}

/** 検索の結果。cutは、多すぎて一部だけを返した種類 */
export interface FoundAll {
  items: Found[];
  cut: Found['kind'][];
}

/** 利用者が渡したファイル。中身は、アプリの記録の中のコピー */
export interface AttachedFile {
  id: string;
  name: string;
  size: number;
  image?: boolean;
}

export interface Message {
  id: string;
  project: string;
  /** user / main / manager / lead（メインセッションから作業へ） / 作業の番号 / 段の番号 */
  who: string;
  to: string;
  text: string;
  bad: string;
  /** どの作業の出来事か。2.1までの記録にはない */
  task?: string;
  /** メインセッションが進めた作業の記録。会話では、続いた分をまとめて見せる */
  quiet?: boolean;
  /** 利用者がカードで答えた記録。カードが出た時刻。会話では、カードのあった所に1行で残す */
  asked?: string;
  /** 実行中に送った指示だけ。2.19までの記録にはない */
  way?: OrderWay;
  /** Kiroが読んだか、渡した時刻 */
  got?: string;
  /** 段とのやり取りなら、段の番号 */
  step?: string;
  /** 返事の途中にあった操作と指示。2.19までの記録にはない */
  marks?: Mark[];
  /** どの依頼の発言か。1つに決まる時だけ。2.21までの記録にはない */
  job?: string;
  /** 返信なら、返信先 */
  reply?: ReplyTo;
  /** 一緒に渡したファイル。2.36までの記録にはない */
  files?: AttachedFile[];
  /** 考えた内容の番号。2.30までの記録と、Kiroが知らせなかった時はない */
  thought?: string;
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
  /** どの作業のものか。2.1までの記録にはない */
  label?: string;
  at: string;
}

/** enter: Enterで送信し、Shift+Enterで改行 / ctrl-enter: Ctrl+Enterで送信し、Enterで改行 */
export type SendKey = 'enter' | 'ctrl-enter';

/** system: Windowsの設定に合わせる */
export type Theme = 'light' | 'dark' | 'system';

export interface Settings {
  id: 'settings';
  /** 同時に動かす作業の数 */
  max: number;
  /** Kiroのhooksを使う */
  hooks: boolean;
  /** Claude Codeのhooksを使う。初めはオフ。Kiroのものとは別に持つ */
  claudeHooks?: boolean;
  /** 時間のかかるコマンドを、Kiroの判断で裏で続けてよい。初めはオフ */
  backs: boolean;
  /** Kiroのコードの索引を使う。初めはオフ */
  code: boolean;
  /** worktreeの保存先 */
  wtRoot: string;
  /** 既定のフォルダ。場所を指定しないプロジェクトは、この中に作る */
  root: string;
  sendKey: SendKey;
  theme: Theme;
  /** 右の詳細パネルの幅 */
  pane: number;
  /** 左の欄（プロジェクト一覧）を開いている。狭い画面では使わない */
  tree: boolean;
  /** 選んでいない所で使う、既定のモデルとエフォート。Kiroのもの */
  pick: KiroPick;
  /** Claude Codeの既定。選ぶまではなく、Claude Codeの設定に従う */
  claudePick?: KiroPick;
  /** 使うツール。初期設定で選ぶ。2.55までの記録と、まだ選んでいない間はない */
  tool?: ToolId;
}

/** main: メインセッション / task: 作業のセッション */
export type GuideKind = 'main' | 'task';
/** base: 基本の指示 / extra: 追加の指示 */
export type GuideSlot = 'base' | 'extra';
/** Kiroに渡す指示の一部。nameは、設定で見せる時の見出し。slotがあれば、利用者の書いた文が見出しの下に入る */
export type GuidePart = { text: string; name?: string } | { slot: GuideSlot; head: string };

/** 今の指示と、設定で見せるもの */
export interface GuideView {
  base: string;
  extra: string;
  /** 今の版の、基本の指示の初めの内容 */
  first: string;
  /** 基本の指示を書き換えている */
  own: boolean;
  /** 書き換えた時の初めの内容。その後の版で変わっていなければnull */
  before: string | null;
  /** 渡す全文の例。場合ごとに1つ */
  samples: { name: string; parts: GuidePart[] }[];
  /** アプリが入れる部分（変更は非推奨）。使うツールで送信するものだけ */
  fixed: FixedView[];
}

/** アプリが入れる部分の1つ */
export interface FixedView {
  id: FixedId;
  /** 今の文 */
  text: string;
  /** 今の版の、初めの内容 */
  first: string;
  /** 書き換えている */
  own: boolean;
  /** 書き換えた時の初めの内容。その後の版で変わっていなければnull */
  before: string | null;
}
/** アプリが入れる部分の書き換えの相談。planは、まだ欄に入れていない案 */
export interface FixedTalk {
  id: string;
  /** 相談している項目 */
  item: FixedId;
  state: 'thinking' | 'ready' | 'failed';
  talk: AdviceTalk[];
  /** 続けられなかった理由 */
  why: string;
  plan: string | null;
}

/** 確認のカードから足す、許可のルールの案。つないだコマンドは、1つずつに分ける */
export interface Learn {
  /** exactは、そのコマンドだけに合う文。widerは、似たコマンドにも合う文 */
  parts: { exact: string; wider: string | null }[];
  /** 内容を読み切れない書き方。全文が同じ時だけ許可できる */
  whole: boolean;
  /** ルールを足しても確認がなくならない理由。空なら足せる */
  bar: string;
}
export interface AdviceTalk {
  who: 'me' | 'kiro';
  text: string;
}
/** 自動承認の範囲の相談。planは、まだ使っていない案 */
export interface Advice {
  id: string;
  state: 'thinking' | 'ready' | 'failed';
  talk: AdviceTalk[];
  /** 続けられなかった理由 */
  why: string;
  plan: { range: AutoRange; rules: RuleBody[] } | null;
}
export interface AsideSaid {
  who: 'me' | 'kiro';
  text: string;
}
/** メインセッションの会話の写しでの相談。over: 元の会話が新しくなり、もう続けられない */
export interface Aside {
  id: string;
  state: 'thinking' | 'ready' | 'failed' | 'over';
  talk: AsideSaid[];
  /** 続けられなかった理由 */
  why: string;
}
/** Kiroが自分で覚えていること。このアプリの記憶とは別 */
export interface KiroMemory {
  id: string;
  title: string;
  summary: string;
  /** どのフォルダでも使う */
  everywhere: boolean;
}
export interface RangeLook {
  /** 今より緩くなる種類 */
  loose: OpKind[];
  /** ルールで動くようになる、危険なコマンドの例 */
  wide: string[];
  samples: { command: string; before: RuleEffect; after: RuleEffect }[];
}
/** 書き直した文を調べた結果 */
export interface LearnLook {
  /** カードのコマンドの確認が、次からなくなる */
  works: boolean;
  /** 書き直した文に合わない部分 */
  missed: string[];
  /** 合っていても確認が残る理由 */
  why: string;
  /** ほかに、確認なしで動くようになるコマンド */
  samples: string[];
  /** 広すぎる時の、危険なコマンドの例 */
  wide: string[];
}

export interface Ask {
  id: string;
  actor: string;
  project: string;
  label: string;
  title: string;
  command: string | null;
  /** コマンドが実際に始まるフォルダ */
  cwd: string;
  files: string[];
  care: string[];
  /** 次から確認しないための、許可のルールの案。コマンドの確認だけにある */
  learn?: Learn;
  detail: string;
  at: string;
}

export interface ToolView {
  id: string;
  title: string;
  status: string;
  /** サブエージェントに任せた操作だけ。2.43までの記録にはない */
  sub?: SubTalk;
}

/** 会話の途中で、Kiroがサブエージェントに任せたこと。始まりと終わりは、その操作のstatusで分かる */
export interface SubTalk {
  name: string;
  /** 任せた内容 */
  ask: string;
  /** 途中の返事。答えと同じ文は除いてある */
  text: string;
  marks: { pos: number; tool: ToolView }[];
  /** 親に返した答え。失敗した時は、その理由 */
  answer: string;
  /** 長いため、一部を省いた */
  cut?: boolean;
  /** 許可への回答を待っている */
  asking?: boolean;
  at: string;
  ended?: string;
}

/** boot: 起動 / model: モデルの指定 / reply: 応答 */
export type KiroStage = 'boot' | 'model' | 'reply';

/** unknown: 終わったが、どう終わったか分からない */
export type BackState = 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';
/** 応答を待たせずに、裏で動くコマンド */
export interface BackView {
  id: string;
  /** コマンド。分からなければ、Kiroの説明 */
  title: string;
  state: BackState;
  at: string;
  ended?: string;
}

/** コードの索引の様子 */
export interface CodeLook {
  /** 索引を使えるか */
  ok: boolean;
  /** 使えない時に、Kiroが返した理由。なければ空 */
  why: string;
  /** このPCで使える言語サーバー。定義や参照を、正確にたどれる */
  servers: { name: string; languages: string[] }[];
  /** 言語サーバーを、このフォルダで使い始めてある */
  started: boolean;
}

export interface ActorView {
  /** 動いているツール。なければKiro */
  tool?: ToolId;
  live: string;
  thought?: Thinking;
  /** 今の応答で任せたサブエージェント。メインセッションだけ */
  subs?: ToolView[];
  tools: ToolView[];
  /** 最後の動きからの秒数。動いていなければ0 */
  quiet: number;
  /** 今、Kiroの何を待っているか。待っていなければない */
  stage?: KiroStage;
  /** Kiroが、利用の制限を知らせている */
  limited?: boolean;
  /** 今使っているモデル。Kiroが知らせていなければnull */
  use: KiroUse | null;
  /** 今動いているKiroのセッションの番号。始まるまではない */
  session?: string;
  /** 利用者の求めで、会話を短くまとめている途中 */
  packing?: boolean;
  /** 裏で動かしたコマンド。古い順 */
  backs?: BackView[];
  /** 応答を待たせていて、裏に回せるコマンド */
  front?: ToolView[];
  /** ワークフローの段が使ったモデル。Kiroが知らせた段だけ */
  stepUses: { title: string; use: KiroUse }[];
}

/** 動いているワークフローが、本当に動いているかの手がかり */
export interface FlowSign {
  /** 最後に、ワークフローか段の知らせが届いた時刻 */
  heard: string;
  /** 知らせがしばらく届かない間に、様子をKiroに聞いた時刻と答え。分からなければnull */
  asked?: { at: string; state: FlowState | null };
}

/** 動いている作業の会話のうち、まだ記録になっていない分 */
export interface TalkView {
  /** 今の応答。アプリが読む枠も入っている */
  text: string;
  marks: Mark[];
  thought?: Thinking;
  /** ワークフローの段の会話。始まった段だけ */
  steps: StepTalk[];
  /** ワークフローが動いている間だけ */
  flow?: FlowSign;
  /** 途中の指示を受け取れるか。まだ試していなければnull */
  steers: boolean | null;
  /** 今の操作を止めて、指示を渡せる */
  canCut: boolean;
}

/** 入力の誤り。fieldがあれば、その欄のそばに出す */
export interface OpError {
  error: string;
  field?: string;
}

/** main: メインセッションの停止 / question: 質問 / finish: 完了の報告 / plan: 計画 / task: 作業 / ask: 許可 */
export type TurnKind = 'main' | 'question' | 'finish' | 'plan' | 'task' | 'ask';

/** 利用者の番になっているもの */
export interface Turn {
  id: string;
  project: string;
  projectName: string;
  /** 開く作業。メインセッションの用ならnull */
  task: string | null;
  /** どの依頼のことか。分からなければない */
  job?: string;
  kind: TurnKind;
  label: string;
  title: string;
  since: string;
  /** 待たせている作業がない。読むか、手が空いた時に進めればよいので、確認が必要なものには数えない */
  calm?: true;
}

export type RequestState = 'you' | 'paused' | 'run' | 'wait' | 'merge' | 'done' | 'talk';

/** ホームに出す依頼。どのプロジェクトの分も届く */
export interface RequestItem {
  id: string;
  project: string;
  projectName: string;
  title: string;
  state: RequestState;
  /** 計画の手順の数と、そのうち終わった数。計画がなければない */
  steps?: { all: number; over: number };
  /** 今動いている作業の名前 */
  doing: string[];
  /** まだ確認済みにしていない、完了の報告のカード */
  report?: string;
  /** 報告の文。終わるまでは空 */
  result: string;
  /** 変更したファイルの数 */
  files: number;
  /** マージを待つ変更の数 */
  merges: number;
  /** テストに合格したか。テストがなければない */
  tested?: boolean;
  /** 利用者が直接始めたセッションの作業 */
  task?: string;
  /** 終わった時刻。進行中なら、始めた時刻 */
  at: string;
}

/** 今のフォルダの様子。記録ではなく、画面に渡す時に調べる */
export interface Disk {
  /** フォルダがある */
  found: boolean;
  /** .kiroがある */
  kiro: boolean;
  /** .claudeがある */
  claude: boolean;
}

/** ツリーとホームに出すワークスペース。開いていないプロジェクトの分も届く */
export type TreePlace = Pick<Place, 'id' | 'project' | 'name' | 'dir'>;

/** 横の一覧に出す作業。開いていないプロジェクトの分も届く */
export type TreeTask = Pick<
  Task,
  'id' | 'project' | 'title' | 'state' | 'checking' | 'job' | 'since' | 'led' | 'next'
> & {
  place: string;
  /** まだ許可していないフォルダならnull */
  placeId: string | null;
};

export type PlaceView = Place & { disk: Disk };
export type TaskView = Task & {
  act: ActorView | null;
  asking: boolean;
  /** 作業のKiroが動いていなければnull */
  talk: TalkView | null;
};
export type ProjectView = Omit<Project, 'inbox'> & {
  waiting: number;
  live: number;
  /** まだ見ていない、メインセッションの返事の数 */
  fresh: number;
  /** プロジェクトのフォルダの様子 */
  disk: Disk;
  /** 自動承認がオン。記録には残さず、起動するたびにオフから始める */
  auto: boolean;
  /** 自動承認の範囲の相談。していなければnull */
  advice: Advice | null;
  /** アプリが入れる指示の書き換えの相談。していなければない */
  fixedTalk?: FixedTalk;
  /** メインセッションの会話から分けた相談。なければない */
  aside?: Aside;
  /** 今、分けた相談を始められない理由。始められる時はない */
  asideBar?: AsideBar;
  /** そこから分けて相談できる、メインセッションの返事の番号。今の会話の分だけ */
  forks?: string[];
};

/**
 * 分けた相談を始められない理由。文は shared/aside.ts。
 * none: 会話がまだない。asleep: 会話はあるが、セッションが動いていない。busy: 応答中か、会話をまとめている
 */
export type AsideBar = 'none' | 'asleep' | 'busy';

/** 画面に渡していない古い発言のある所 */
export interface Cut {
  /** 作業の番号 */
  tasks: string[];
  /** 依頼の番号 */
  jobs: string[];
  /** 渡したファイルの付いた発言がある */
  files: boolean;
}

/** 古い発言を読む時の絞り方。1つの作業とのやり取り、1つの依頼の会話、渡したファイルの付いた発言 */
export type Part = { task: string } | { job: string } | { files: true };

/** 利用者が開いたターミナル。中の文字は、ここには入れない */
export interface TermView {
  id: string;
  project: string;
  /** プロジェクトのフォルダならnull */
  place: string | null;
  /** 開いたフォルダの名前 */
  name: string;
  dir: string;
  /** 起動したシェルの名前 */
  shell: string;
  /** 失敗で終わった時の終了コード。動いていればnull */
  over: number | null;
}

/** ターミナルを見ている画面に、順に届くもの */
export type TermEvent =
  | {
      kind: 'start';
      cols: number;
      rows: number;
      /** 今の画面を、もう一度書くための文字 */
      text: string;
      /** Windowsのビルドの番号。ほかのOSならnull */
      build: number | null;
    }
  | { kind: 'out'; text: string }
  | { kind: 'size'; cols: number; rows: number }
  | { kind: 'over'; code: number };

export interface View {
  rev: number;
  /** この内容を頼んだプロジェクト。asks、places、tasks、msgsなどは、このプロジェクトの分 */
  of: string;
  /** アプリを終了している途中 */
  closing: boolean;
  /** いつものアドレスが使えず、今回だけ別のアドレスで開いている */
  temporary: boolean;
  practice: boolean;
  sample: boolean;
  /** アプリがWindowsで動いている。案内に出す、起動のファイルの名前が変わる */
  windows: boolean;
  /** サンプルで最初に送る文の例 */
  examples: string[];
  settings: Settings;
  /** アプリ全体の、許可のルール */
  ruleSet: RuleSet;
  /** ツールごとの、選べるモデル。まだ受け取っていないツールの分はない */
  models: Partial<Record<ToolId, ModelItem[]>>;
  /** このPCで見つかったツール */
  tools: ToolHere[];
  /** ツールとのやり取りの種類と時刻を残すフォルダ */
  logDir: string;
  /** このアプリを展開したフォルダの中にある、既定のフォルダかプロジェクト。なければnull */
  riskyDir: string | null;
  /** 起動の時に指定されたが、既定のフォルダにしなかったフォルダと、その理由。なければnull */
  rootKept: { asked: string; why: string } | null;
  projects: ProjectView[];
  /** 前の版で一覧から外したものと、削除しきれなかったもの */
  shelf: ShelfProject[];
  turns: Turn[];
  /** 進行中の依頼のすべてと、最近終わった依頼。新しい順 */
  requests: RequestItem[];
  asks: Ask[];
  places: PlaceView[];
  tasks: TaskView[];
  /** このプロジェクトの、承認待ち、進行中、終わった計画 */
  plans: Plan[];
  tree: TreeTask[];
  treePlaces: TreePlace[];
  main: ActorView | null;
  msgs: Message[];
  /** 長いため渡していない、古い会話の数 */
  older: number;
  /** 長いため渡していない古い発言が、どの作業と依頼にあるか */
  cut: Cut;
  perms: Permission[];
  /** 上に入れていない、もっと古い許可の履歴の数 */
  permsLeft: number;
  areas: Area[];
  /** 開いているターミナル。すべてのプロジェクトの分 */
  terms: TermView[];
  /** ターミナルで選べるシェルの名前。初めのものを、選ばない時に使う */
  shells: string[];
  /** 動いているKiroの数 */
  running: number;
  /** 保管している変更前の内容の大きさの合計 */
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

/** 作業用コピーを消すと、失われるもの */
export interface CopyLoss {
  dir: string;
  place: string;
  /** ブランチは残る */
  branch: string;
  merged: boolean;
  /** コミットしていない変更 */
  dirty: string[];
  /** Gitの対象外のファイル */
  ignored: string[];
  /** どのブランチにも入っていないコミットの数 */
  loose: number;
  /** 調べられなかった理由。調べられたら空 */
  why: string;
}

/** バックアップを消すと、元に戻せなくなる変更 */
export interface BackupLoss {
  dir: string;
  place: string;
  bytes: number;
  files: string[];
}

/** プロジェクトのフォルダも消せるか */
export interface FolderLoss {
  dir: string;
  /** 消せない理由。消せるなら空 */
  why: string;
  files: number;
  /** すぐ下にあるものの名前 */
  names: string[];
}

/** プロジェクトを削除する前に見せる、消えるものと残るもの */
export interface DeletePreview {
  /** この内容の印。削除する時に、変わっていないかを確かめる */
  stamp: string;
  /** 停止する作業とメインセッションの数 */
  running: number;
  /** 閉じるターミナルの数 */
  terms: number;
  msgs: number;
  jobs: number;
  tasks: number;
  plans: number;
  perms: number;
  copies: CopyLoss[];
  backups: BackupLoss[];
  /** 登録だけを消す。フォルダは残る */
  places: { name: string; dir: string }[];
  /** フォルダがなければnull */
  folder: FolderLoss | null;
}

/** 一覧にないプロジェクト */
export interface ShelfProject {
  id: string;
  name: string;
  dir: string;
  /** 削除しきれなかったもの。前の版で一覧から外しただけならnull */
  left: Leftover[] | null;
}

export interface PlaceInput {
  name: string;
  base: string;
  about: string;
  prepare: string;
  test: string;
}

/** 左のツリーから、作業を直接始める時の内容 */
export interface NewSession {
  project: string;
  /** 許可済みのワークスペース。新しいフォルダならnull */
  place: string | null;
  /** 新しいフォルダを使う時だけ */
  folder: (PlaceInput & { dir: string }) | null;
  kind: 'work' | 'research';
  goal: string;
  done: string;
  /** Kiroのワークフローを使う */
  flow?: boolean;
  /** できるまで繰り返す（Kiroのゴール）。繰り返しの上限。flowより優先する */
  rounds?: number;
}

interface ById {
  id: string;
}
interface ByProject {
  project: string;
}
interface WithModel extends ByProject {
  model?: string;
}

/** 画面から頼める操作と、その引数 */
export interface Ops {
  /** learnがあれば、同じ時に許可のルールも足す。広すぎる時は、sureでなければ何もしない */
  permit: {
    id: string;
    yes: boolean;
    learn?: { patterns: string[]; app: boolean; sure: boolean };
  };
  /** 自動承認の範囲をKiroに相談する。続けて話すこともできる */
  /** planは、画面で直した後の案。まだなければnull */
  askAdvice: {
    project: string;
    text: string;
    plan: { range: AutoRange; rules: RuleBody[] } | null;
  };
  /** 相談を終え、案を捨てる */
  closeAdvice: { project: string };
  /** この範囲とルールにした時に、何が変わるかを調べる。何も保存しない */
  lookRange: { project: string; range: AutoRange; rules: RuleBody[] };
  /** 足す前に、書き直した文を調べる */
  lookLearn: { id: string; patterns: string[]; app: boolean };
  /** freshなら、進行中の依頼があっても、新しい依頼として始める */
  /** planは、書き始めた時に画面に出ていた計画。短い承諾の返事を、この計画への答えとして扱う */
  /** jobは、送り先に選んだ依頼。省くと、続きか新しい依頼かをメインセッションが決める */
  /** questionは、答える質問 */
  /** replyは、返信先の発言かカードの番号。元の文と、何への答えかは、アプリが記録から調べる */
  say: {
    project: string;
    text: string;
    fresh?: boolean;
    plan?: string;
    job?: string;
    question?: string;
    reply?: string;
    /** 先に受け取った、添付のファイルの番号 */
    files?: string[];
  };
  /** 新しいフォルダがあれば、その設定も渡す */
  /** flowsは、ワークフローを使う手順。省くと、案のとおり */
  approvePlan: { id: string; places: (PlaceInput & { dir: string })[]; flows?: string[] };
  dropPlan: ById;
  resumePlan: ById;
  /** プロジェクトで動いているものを、すべて停止する */
  stopAll: ByProject;
  /** 利用者が停止した計画を、すべて続きから再開する */
  resumeAll: ByProject;
  addLater: { project: string; text: string };
  dropLater: { project: string; id: string };
  /** 後でやることを、新しい依頼として始める */
  startLater: { project: string; id: string };
  /** 添付を外した */
  dropFile: { project: string; id: string };
  /** 会話を、この番号の発言まで見た */
  setSeen: { project: string; id: string };
  /** 1つの依頼で動いているものだけを停止する */
  stopRequest: { project: string; job: string };
  setTrust: { project: string; trust: Trust };
  setAutoKeep: { project: string; on: boolean };
  /**
   * 自動承認の範囲を変える。rulesがあれば、許可のルールも一緒に足す（Kiroの案を使う時）。
   * 今より緩くなる種類か、広すぎる許可があれば、sureでなければ保存しない
   */
  setRange: { project: string; range: AutoRange; rules: RuleBody[]; sure: boolean };
  /** projectがnullなら、アプリ全体。idがなければ、新しく足す。広すぎる許可は、sureでなければ保存しない */
  saveRule: { project: string | null; id: string | null; rule: RuleBody; sure: boolean };
  dropRule: { project: string | null; id: string };
  /** 取り込めるpermissions.yamlを探す。中身は変えない */
  findRules: { project: string | null };
  /** 取り込む前に、中身を読む */
  readRules: { project: string | null; file: string };
  /** stampは、見せた時の内容の印。変わっていれば取り込まない */
  importRules: { project: string | null; file: string; stamp: string };
  /** 実行せずに、どう判定されるかだけを調べる */
  tryRule: { project: string; target: RuleTarget; text: string };
  /** modelがあれば、メインセッションのモデルを変えてから再開する */
  resumeMain: WithModel;
  /** 応答中のメインセッションを停止し、渡した文を残したまま、続きから再開する */
  renewMain: WithModel;
  stopMain: ByProject;
  /** 会話を今まとめて、コンテキストの空きを増やす。taskがnullなら、メインセッション */
  pack: { project: string; task: string | null };
  /** 裏で動くコマンドの出力を見る、止める。taskがnullなら、メインセッション */
  backOut: { project: string; task: string | null; id: string };
  stopBack: { project: string; task: string | null; id: string };
  /** 今の会話を写して、別に相談する */
  askAside: {
    project: string;
    text: string;
    /** ここまでの会話から始める、メインセッションの返事。なければ、最後まで。始めた後は使わない */
    from?: string;
  };
  closeAside: ByProject;
  /** Kiroが自分で覚えていることを、メインセッションのKiroに聞く */
  memories: ByProject;
  /** コードの索引の様子を、Kiroに聞く */
  lookCode: { project: string; task: string | null };
  /** 応答を待たせているコマンドを、裏に回す。idは、操作の番号 */
  moveBack: { project: string; task: string | null; id: string };
  /** 完了の報告を確認済みにする。jobは依頼 */
  keepGoing: { project: string; job: string };
  /**
   * 利用者が自分でマージした後に、依頼の変更をまとめて完了にし、報告も確認済みにする。
   * sureでなければ、マージが見つからない時は何も変えずに、その場所を返す
   */
  mergedAll: { project: string; job: string; sure: boolean };
  /** dirがあれば、そのフォルダを使う。なければ、既定のフォルダの中にfolderという名前で作る */
  newProject: { name: string; folder: string; dir?: string };
  /** プロジェクトに使えるフォルダかを調べる。何も作らない */
  lookProject: { dir: string };
  /** プロジェクトの中か隣にある、リポジトリか.kiroのあるフォルダ。ワークスペースの候補に出す */
  nearby: ByProject;
  /** フォルダの中にあるフォルダの一覧。dirが空なら、初めの一覧 */
  browse: { dir: string };
  /** 表示名だけを変える */
  renameProject: { id: string; name: string };
  /** フォルダの名前だけを変える */
  moveProject: { id: string; folder: string };
  /** 利用者が移動したフォルダの、今の場所を調べる。placeがnullなら、プロジェクトのフォルダ。何も変えない */
  lookMove: { project: string; place: string | null; dir: string };
  /** 記録を、今の場所に付け直す。フォルダは動かさない。別のフォルダに見える時は、sureでなければ断る */
  relink: { project: string; place: string | null; dir: string; sure: boolean };
  /** 前の版で一覧から外したプロジェクトを、一覧に戻す */
  showProject: ById;
  /** sureでなければ、消えるものを調べるだけ。folderなら、プロジェクトのフォルダも消す */
  deleteProject: { id: string; sure: boolean; stamp: string; folder: boolean };
  look: { project: string; dir: string };
  addPlace: PlaceInput & { project: string; dir: string };
  savePlace: PlaceInput & ById;
  removePlace: ById;
  /** 変える分だけ */
  setSettings: Partial<Omit<Settings, 'id' | 'theme' | 'pane' | 'tree' | 'pick' | 'claudePick'>>;
  /** セッションへの指示を読む。全文の例には、そのプロジェクトの内容を使う */
  guides: ByProject;
  /** baseが初めの内容と同じなら、書き換えなかったことにし、次の版の内容に従う */
  setGuide: { kind: GuideKind; base: string; extra: string };
  /** アプリが入れる部分を書き換える。textがnullか、初めの内容と同じなら、初めの内容に戻す */
  setFixed: { id: FixedId; text: string | null };
  /** 書き換え方をツールに相談する。nowは、欄に書いてある今の文。続けて話すこともできる */
  askFixed: { project: string; id: FixedId; now: string; text: string };
  /** 相談を終え、案を捨てる */
  closeFixed: { project: string };
  setProjectGuide: { project: string; text: string };
  /** idがなければ、新しく足す */
  setNote: { project: string; id: string | null; text: string };
  dropNote: { project: string; id: string };
  /** モデルの一覧をKiroから受け取る */
  loadModels: { tool: ToolId };
  /** 会話を進めるツールを選ぶ。placeがnullなら、メインセッション */
  setTool: { tool: ToolId };
  /** placeがnullなら、メインセッション */
  setPick: KiroPick & { project: string; place: string | null };
  /** フォルダの .kiro にある、エージェント、スキル、保存した指示を読む */
  kit: ByProject;
  /** 会話を進めるエージェント。placeがnullなら、メインセッション */
  setAgent: { project: string; place: string | null; agent: string };
  /** 既定。モデルがAutoの間も、エフォートは残す */
  /** toolは、どのツールの既定か */
  setStandard: KiroPick & { tool: ToolId };
  setTheme: { theme: Theme };
  setPane: { width: number };
  setTree: { open: boolean };
  setAuto: { project: string; on: boolean };
  newSession: NewSession;
  approveStart: {
    id: string;
    title: string;
    goal: string;
    done: string;
    place: PlaceInput | null;
    /** Kiroのワークフローを使う */
    flow?: boolean;
    /** できるまで繰り返す（Kiroのゴール）。繰り返しの上限 */
    rounds?: number;
  };
  dropTask: ById;
  answer: { id: string; text: string };
  /** 作業のセッションへ直接書く。実行中なら、作業を止めずに渡す。stepがあれば、その段へ */
  tell: { id: string; text: string; step?: string };
  /** 今の操作を止めて、まだ読まれていない指示をすぐに渡す */
  cut: ById;
  sendProposal: { id: string; text: string };
  dropProposal: ById;
  /** ワークフローの計画への答え。yesでなければ、ワークフローを使わずに進める */
  answerPlan: { id: string; yes: boolean };
  resume: ById;
  stop: ById;
  asDone: ById;
  recheck: ById;
  approveAgreement: ById;
  accept: ById;
  /** sureでなければ、マージが見つからない時は何も変えずに、その場所を返す */
  merged: { id: string; sure: boolean };
  undo: { id: string; files: string[]; force: boolean };
  redo: { id: string; files: string[] };
  cleanup: { id: string; sure: boolean };
  /** 利用者のターミナルを開く。placeがnullなら、プロジェクトのフォルダ。shellがnullなら、初めのシェル */
  openTerm: { project: string; place: string | null; shell: string | null };
  /** ターミナルに打った文字。どこにも残さない */
  typeTerm: { id: string; text: string };
  resizeTerm: { id: string; cols: number; rows: number };
  closeTerm: ById;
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
  /** 答えなかった時は、確認なしで動くようになる危険なコマンドの例を返す */
  permit: { done: boolean; wide: string[] };
  lookLearn: LearnLook;
  lookRange: RangeLook;
  newProject: { id: string };
  /** 削除した後はnull。changedなら、見せた後に変わったため、まだ何も消していない */
  deleteProject: { preview: DeletePreview | null; changed: boolean; left: Leftover[] };
  lookProject: ProjectLook;
  lookMove: MoveLook;
  /** 保存しなかった時は、確認なしで動くようになるコマンドの例を返す */
  saveRule: { saved: boolean; wide: string[] };
  /** 保存しなかった時は、緩くなる種類と、確認なしで動くようになるコマンドの例を返す */
  setRange: { saved: boolean; loose: OpKind[]; wide: string[] };
  findRules: { files: RuleFile[] };
  readRules: RulePreview;
  importRules: { changed: boolean };
  tryRule: RuleTrial;
  browse: Folders;
  kit: { items: KitItem[] };
  backOut: { text: string };
  lookCode: CodeLook;
  memories: { items: KiroMemory[] };
  nearby: { items: FolderItem[] };
  look: Look;
  addPlace: { id: string };
  newSession: { id: string };
  openTerm: { id: string };
  guides: Record<GuideKind, GuideView>;
  undo: UndoResult;
  redo: UndoResult;
  merged: { missing: { place: string; base: string }[] };
  mergedAll: { missing: { place: string; base: string }[] };
  /** 片付けた後はnull */
  cleanup: { preview: CleanupPreview | null };
}

export type OpResult<K extends Op> = K extends keyof OpResults ? OpResults[K] : Nothing;
