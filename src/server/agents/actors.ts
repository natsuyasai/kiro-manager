// Kiroの起動と停止、1回ごとのやり取り。
import fs from 'node:fs';
import path from 'node:path';
import * as Git from '../changes/git.ts';
import type { Core } from '../common/core.ts';
import { Bad, Fail, found, must, reasonOf, unable } from '../common/errors.ts';
import type { Json } from '../common/json.ts';
import { WIN } from '../common/proc.ts';
import type { ProcRecord } from '../common/store.ts';
import type { KiroMemory, CodeLook, CutShort, KiroStage, KiroUse } from '../../shared/types.ts';
import { isMain, random } from '../common/values.ts';
import { hooksOn, TOOLS } from '../../shared/tools.ts';
import type { Abilities, ToolId } from '../../shared/tools.ts';
import { VERSION } from '../../shared/version.ts';
import type { Parts } from '../parts.ts';
import type { Link, OnAsk } from './link.ts';
import type { Session } from './talk.ts';
import type { ChatNow } from '../../shared/usage.ts';
import { again, readReport } from './blocks.ts';
import type { ReadReport, Unread } from './blocks.ts';
import { Flows } from './kiro/flows.ts';
import type { FlowsOptions } from './kiro/flows.ts';
import { LISTER } from './models.ts';
import { MAKERS } from './tools.ts';
import { joined, spoken } from './spoken.ts';
import type { Spoken } from './spoken.ts';
import { Caster, Tuner, nowUsing } from './offer.ts';
import type { Choice } from './offer.ts';
import { Trace } from './trace.ts';

const plainVersion = (v: string): string => /^[\d.]+$/.exec(v)?.[0] ?? '（模擬か不明）';

const LATE_MS = Number(process.env['KM_LATE_MS'] ?? 4000);

/** 手が空いていても起動したままにするKiroの数。メインセッションと作業のそれぞれ */
const WARM = 3;
/** 起動してから初めの文を渡すまでは、手が空いているとは数えない。渡さないまま残った時のための、待つ長さ */
const FRESH_MS = 10 * 60_000;

/** 返答の最後に付ける枠の書き方 */
export interface Rule {
  full: (key: string) => string;
  /** 全文を渡した後の会話で使う、短い文。なければ、毎回全文を渡す */
  brief?: (key: string) => string;
  /** 書き方の種類。変わったら、全文を渡し直す */
  kind?: string;
}

/** 長い会話で初めの文が薄れても守れるよう、この回数ごとに全文を渡し直す */
const TEACH_EVERY = 12;

/** 自動承認の範囲を相談するKiroの名前の初め */
export const ADVISER = 'advice-';
/** 指示の書き換えを相談するツールの名前の初め */
export const FIXED_ADVISER = `${ADVISER}fixed-`;
/** 作業でもメインセッションでもない、短く使うKiro */
const isAside = (id: string): boolean => id.startsWith(LISTER) || id.startsWith(ADVISER);

/** 許可のカードに出す、だれからの求めか */
export const askedBy = (label: string, sub: string): string =>
  sub === '' ? label : `${label}、サブエージェント「${sub}」`;

export interface Actor {
  id: string;
  tool: ToolId;
  agent: Link;
  session: Session | null;
  /** 応答の前に、選んだモデルとエフォートに合わせる */
  tune: () => Promise<void>;
  /** 使ったモデルを記録に残す */
  onUse: (use: KiroUse) => void;
  /** 前に記録したセッションの様子。同じなら、もう書かない */
  noted: Map<string, string>;
  onChat: (chat: ChatNow, step: string) => void;
  busy: boolean;
  /** 起動してから、まだ一度も文を渡していない */
  fresh: boolean;
  /** 今、Kiroの何を待っているか。待っていなければnull */
  stage: KiroStage | null;
  /** その段階を始めた時刻 */
  staged: number;
  key: string;
  /** この会話で全文を渡した書き方と、その後に短い文で済ませた回数 */
  taught: { session: Session; kind: string; since: number } | null;
  live: string;
  flows: Flows;
  note: string;
  procs: ProcRecord[];
  /** 最後に使った時刻 */
  used: number;
  /** 応答の中で読み終えた長さ */
  seen: number;
  lateTimer: NodeJS.Timeout | undefined;
  onLate: ((r: ReadReport) => void) | null;
  /** 応答が始まった直後 */
  onTurn: (() => void) | null;
  /** 指示を渡すために、今の応答を止めている */
  cut: boolean;
  /** 途中の指示を受け取れるか。まだ試していなければnull */
  steers: boolean | null;
  /** 利用者の求めで、会話をまとめている途中。次の文は、終わるまで待つ */
  packing: Promise<boolean> | null;
  /** 写した会話での相談が、応答の途中 */
  aside: boolean;
  /** この会話に指定したエージェント。標準なら空。まだ文を渡していなければnull */
  cast: string | null;
  /** 始める時にしか決められない設定。起動した時のもの */
  setup: Setup;
}

/** ツールを起動する時にしか決められない、アプリ設定の値 */
interface Setup {
  hooks: boolean;
  backs: boolean;
  code: boolean;
}
const SETUP_NAME: readonly (readonly [keyof Setup, string])[] = [
  ['hooks', 'hooks'],
  ['backs', '時間のかかるコマンド'],
  ['code', 'コードの索引'],
];

/** 初めは全文、次からは短い文 */
function ruleFor(actor: Actor, session: Session, rule: Rule): string {
  const { taught } = actor;
  const { full, brief, kind = '' } = rule;
  const known = taught?.session === session && taught.kind === kind && taught.since < TEACH_EVERY;
  if (brief === undefined || !known) {
    actor.taught = { session, kind, since: 0 };
    return full(actor.key);
  }
  taught.since += 1;
  return brief(actor.key);
}

type Turn<T> = Spoken & { read: T | Unread; open: number };

/** 会話の始め方 */
export interface ActorOptions {
  tool: ToolId;
  onAsk: OnAsk;
  onDone?: (tool: Json) => void;
  onPassed?: (tool: Json) => void;
  /** 許可した操作が、ツールのhooksに変えられて実行された時 */
  onSwapped?: (tool: Json) => void;
  /** ワークフローを使う作業だけ。なければ有効にせず、それでも始まったら止める */
  flow?: Pick<FlowsOptions, 'admit' | 'onChange'>;
  /** 今選んでいるモデルとエフォート。応答のたびに見る */
  /** できるまで繰り返す進め方（ゴール）を使う作業だけ */
  goals?: boolean;
  pick: () => Choice;
  /** 会話を進めるエージェント。空なら、Kiroの標準 */
  agentName?: () => string;
  onUse?: (use: KiroUse) => void;
  /** セッションが始まったか、使用量かクレジットが変わった時。stepは、ワークフローの段の番号。段でなければ空 */
  onChat?: (chat: ChatNow, step: string) => void;
  /** 応答が、Kiroの都合で途中で終わった時 */
  onCutShort?: (why: CutShort) => void;
  /** 応答の後に、Kiroが自分から話し終えた時 */
  onWake?: (text: string) => void;
  /** falseなら、アプリ設定にかかわらずhooksを使わない */
  hooks?: boolean;
  /** 足して渡す環境変数 */
  env?: Record<string, string>;
}

/** 起動の途中か、これから初めの文を渡すところ。止めると、始めたばかりの作業が停止になる */
const starting = (a: Actor): boolean =>
  a.stage === 'boot' || (a.fresh && Date.now() - a.staged < FRESH_MS);

export function enter(actor: Actor, stage: KiroStage | null): void {
  actor.stage = stage;
  actor.staged = Date.now();
}

/** 今使っているモデルとエフォートを、記録に残す */
export function noteUse(actor: Actor): void {
  const use = nowUsing(actor.session?.offer ?? null);
  if (use !== null) actor.onUse(use);
}

/** 小数の細かい揺れで、何度も書かない */
const rounded = (filled: number | null): number | null =>
  filled === null ? null : Math.floor(filled * 10) / 10;

/** セッションの番号と使用量が変わっていれば、記録に残す。段の番号が分からない間は、次の知らせまで待つ */
function noteChats(actor: Actor): void {
  const { session, agent, flows } = actor;
  if (session === null) return;
  // 同じ段を繰り返した時は、新しいほうを残す
  const steps = agent.steps.map((s) => [flows.idOf(s.id), s] as const).filter(([id]) => id !== '');
  for (const [step, s] of new Map([['', session], ...steps])) {
    const { id, credits, lately, compacted, parts, sandbox } = s;
    const { cost } = s;
    const { tool } = actor;
    const filled = rounded(s.filled);
    const chat = { tool, id, filled, credits, lately, cost, compacted, parts, sandbox };
    const mark = JSON.stringify(chat);
    if (actor.noted.get(step) === mark) continue;
    actor.noted.set(step, mark);
    actor.onChat(chat, step);
  }
}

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

export class Actors {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly running = new Map<string, Actor>();
  readonly trace: Trace;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
    this.trace = new Trace(path.join(parts.core.options.data, 'kiro-log'));
  }

  async startActor(
    id: string,
    cwd: string,
    {
      tool,
      onAsk,
      onDone = () => undefined,
      onPassed = () => undefined,
      onSwapped = () => undefined,
      flow,
      goals = false,
      pick,
      agentName = () => '',
      onUse = () => undefined,
      onChat = () => undefined,
      onCutShort = () => undefined,
      onWake = () => undefined,
      hooks = true,
      env = {},
    }: ActorOptions,
  ): Promise<Actor> {
    if (!isAside(id)) await this.#coolDown(id);
    const { practice, data, tools } = this.#core.options;
    const { name, can } = TOOLS[tool];
    const maker = MAKERS[tool];
    const program = tools[tool];
    if (program === undefined)
      throw new Fail(
        `${name}がこのPCに見つからない`,
        'インストールしてから、このアプリを起動し直してください',
      );
    const bad = maker.refuse(cwd, practice);
    if (bad !== null) throw bad;
    const agents = path.join(cwd, maker.rewrites);
    const before = maker.rewrites === '' ? '' : fingerprint(agents);
    // oxlint-disable-next-line prefer-const -- 下のonFlowが、作り終わる前の自分を見る
    let actor: Actor;
    const kind = id.startsWith(LISTER)
      ? 'モデルの一覧'
      : id.startsWith(FIXED_ADVISER)
        ? '指示の書き換えの相談'
        : isAside(id)
          ? '自動承認の相談'
          : isMain(id)
            ? 'メインセッション'
            : '作業';
    const trace = this.trace.open(kind);
    trace.note(`起動 ${name} ${plainVersion(program.version)} アプリ ${VERSION}`);
    const setup = { ...this.#setupOf(tool), ...(hooks ? {} : { hooks: false }) };
    const agent = maker.start({
      program,
      data,
      practice,
      cwd,
      trace,
      ...setup,
      own: env,
      onAsk,
      onDone,
      onPassed,
      onSwapped,
      onCutShort,
      onWake,
      picturesIn: (text) => (isMain(id) ? this.#parts.attached.picturesIn(text) : []),
      onOffer: (offer) => this.#parts.models.note(tool, offer),
      onFlow: (kind, params) => {
        actor.flows.take(kind, params, actor.session?.id ?? '');
        noteChats(actor);
        this.#core.touch();
      },
      onDead: () => {
        for (const a of this.#parts.permits.asks.values()) if (a.view.actor === id) a.answer(false);
        this.#core.touch();
      },
    });
    actor = {
      id,
      tool,
      agent,
      session: null,
      tune: async () => await Promise.resolve(),
      onUse,
      noted: new Map(),
      onChat,
      busy: false,
      fresh: true,
      stage: 'boot',
      staged: Date.now(),
      key: '',
      taught: null,
      live: '',
      flows: new Flows({
        admit: flow?.admit ?? (() => null),
        onChange: flow?.onChange ?? (() => undefined),
        onAsked: () => this.#core.touch(),
        refuse: (run) => {
          agent.cancelFlow(run).catch(() => {
            const why = `承認していないワークフローを停止できないため、${name}を停止した`;
            agent.abort(new Fail(why));
          });
        },
      }),
      note: '',
      procs: [],
      used: Date.now(),
      seen: 0,
      lateTimer: undefined,
      onLate: null,
      onTurn: null,
      cut: false,
      steers: null,
      packing: null,
      aside: false,
      cast: null,
      setup,
    };
    this.running.set(id, actor);
    try {
      await agent.boot();
      const onUpdate = (when: 'live' | 'late'): void => {
        // 応答の後に届いた知らせで、済んだ返答をもう一度「途中」として見せない
        if (when === 'late') this.#late(actor);
        else actor.live = actor.session?.text ?? '';
        noteChats(actor);
        this.#core.touch();
      };
      const session = await agent.open(cwd, onUpdate, {
        flows: flow !== undefined && can.flows,
        goals: goals && can.goals,
      });
      const tuner = new Tuner(session);
      const caster = new Caster(session);
      actor.session = session;
      noteChats(actor);
      // エージェントを変えるとモデルも変わることがあるので、先に決める
      actor.tune = async () => {
        const cast = can.agents ? agentName() : '';
        await caster.apply(cast);
        actor.cast = cast;
        await tuner.apply(pick());
      };
      enter(actor, null);
      // Windowsでは数秒かかることがある。片付けのための記録なので、文を渡すのを待たせない
      const noted = this.#remember(actor);
      // Linuxでは、すぐに分かるので、残してから話し始める。始めた直後にアプリが落ちても、次に起動した時に片付けられる
      if (!WIN) await noted;
    } catch (e) {
      // 起動を待つ間に、同じ名前の別の会話が始まっていることがある。止めるのは、自分が始めたものだけ
      if (this.running.get(id) === actor) await this.stopActor(id);
      else await agent.stop();
      throw e;
    }
    if (maker.rewrites !== '' && fingerprint(agents) !== before) {
      actor.note = `${name}が起動した時に ${maker.rewrites.replaceAll('\\', '/')} の形式を書き換えました。コミットに含まれていないか確認してください。`;
    }
    return actor;
  }

  /**
   * 選んだエージェントが、この会話に指定したものと違い、会話の途中では変えられないツールか。
   * その時は、記録を引き継いだ新しい会話で進める
   */
  outgrown(actor: Actor, agent: string): boolean {
    const { agentOnce, can } = TOOLS[actor.tool];
    return agentOnce && can.agents && actor.cast !== null && actor.cast !== agent;
  }

  /** 今の設定で始めたら、どうなるか。このツールにできないことは、設定にかかわらずfalse */
  #setupOf(tool: ToolId): Setup {
    const { can } = TOOLS[tool];
    const s = this.#core.settings();
    return { hooks: hooksOn(tool, s), backs: can.backs && s.backs, code: can.code && s.code };
  }

  /**
   * hooks、裏で続けること、コードの索引のうち、この会話を始めた時と設定が違うものの名前。なければ空。
   * どれも、始める時にしか決められない。違えば、記録を引き継いだ新しい会話で進める。
   * オフにしたのに動き続けることがないようにする
   */
  reset(actor: Actor): string {
    const now = this.#setupOf(actor.tool);
    return SETUP_NAME.filter(([key]) => now[key] !== actor.setup[key])
      .map(([, name]) => name)
      .join('と');
  }

  /** 裏で動いているコマンド。会話を始め直すと、一緒に止まる */
  behind(actor: Actor | undefined): string[] {
    const all = actor?.session?.backs.views ?? [];
    return all.filter((b) => b.state === 'running').map((b) => b.title);
  }

  /** 後で片付けられるように、起動したプロセスを残す */
  async #remember(actor: Actor): Promise<void> {
    const all = await actor.agent.tree();
    if (this.running.get(actor.id) !== actor || actor.agent.dead) return;
    actor.procs = all.map((p) => this.#core.store.put('proc', { id: `${p.pid}-${p.start}`, ...p }));
  }

  async stopActor(id: string): Promise<void> {
    const actor = this.running.get(id);
    if (actor === undefined) return;
    clearTimeout(actor.lateTimer);
    const { agent, flows } = actor;
    // 先にワークフローを止める。Kiroを先に終えると、段の中のコマンドが取り残されることがある
    if (flows.run !== null && flows.active && !agent.dead) {
      const { id: run } = flows.run;
      await agent.cancelFlow(run).catch(() => undefined);
    }
    await agent.stop();
    flows.close();
    for (const p of actor.procs) this.#core.store.del('proc', p.id);
    if (this.running.get(id) === actor) this.running.delete(id);
    this.#core.touch();
  }

  /** 手の空いたKiroが多すぎたら、長く使っていない順に止める。次は記録から始め直す */
  async #coolDown(next: string): Promise<void> {
    const idle = [...this.running.values()]
      .filter(
        (a) =>
          !a.busy &&
          a.packing === null &&
          !a.aside &&
          // 裏で動くコマンドを、黙って止めない
          a.session?.backs.going !== true &&
          !starting(a) &&
          !a.flows.active &&
          a.id !== next &&
          !isAside(a.id) &&
          isMain(a.id) === isMain(next),
      )
      .toSorted((a, b) => a.used - b.used);
    const extra = idle.slice(0, Math.max(0, idle.length - WARM + 1));
    await Promise.all(extra.map(async (a) => await this.stopActor(a.id)));
  }

  /** 会話を今まとめる。応答の途中では、していることを忘れさせかねないので、断る */
  async pack(id: string): Promise<void> {
    const actor = this.running.get(id);
    const session = found(actor?.session, 'このセッションは、今は動いていません。');
    if (actor === undefined || actor.agent.dead)
      throw new Bad('このセッションは、今は動いていません。');
    must(!actor.busy && !actor.flows.active, '応答が終わってから、もう一度押してください。');
    must(actor.packing === null, 'もう、まとめています。');
    // まとめる時にも、hooksは動く。設定と違う形で始めた会話では、まとめない
    const changed = this.reset(actor);
    must(
      changed === '',
      `${changed}の設定を変えたため、今のセッションでは会話をまとめられません。次の応答から、記録を引き継いだ新しいセッションで進めます。`,
    );
    actor.packing = session.compact();
    this.#core.touch();
    try {
      must(await actor.packing, `${TOOLS[actor.tool].name}が、会話をまとめられませんでした。`);
    } catch (e) {
      throw e instanceof Fail ? new Bad(`${reasonOf(e)}。`) : e;
    } finally {
      actor.packing = null;
      actor.used = Date.now();
      noteChats(actor);
      this.#core.touch();
    }
  }

  /**
   * まとめている途中なら、終わるまで待つ。会話を続けるか、始め直すかは、この後で決める。
   * 待つ間にエージェントかhooksの設定を変えても、古い設定のまま同じ会話に渡さないようにする
   */
  async packed(id: string): Promise<void> {
    await this.running.get(id)?.packing?.catch(() => false);
  }

  #talking(id: string): Session {
    const actor = this.running.get(id);
    if (actor === undefined || actor.agent.dead)
      throw new Bad('このセッションは、今は動いていません。');
    return found(actor.session, 'このセッションは、今は動いていません。');
  }

  /** そのツールにない操作は、ツールに頼む前に断る。動いている会話と、ツールの名前を返す */
  #able(id: string, what: keyof Abilities): { session: Session; name: string } {
    const session = this.#talking(id);
    const { name, can } = TOOLS[found(this.running.get(id), '').tool];
    must(can[what], `${unable(name)}。`);
    return { session, name };
  }

  /** 裏で動くコマンドへの求め。Kiroの都合でできない時も、このアプリの言葉で伝える */
  async #background<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (e) {
      throw e instanceof Fail ? new Bad(`${reasonOf(e)}。`) : e;
    } finally {
      this.#core.touch();
    }
  }

  async backOut(id: string, job: string): Promise<{ text: string }> {
    const { session } = this.#able(id, 'backs');
    found(session.backs.get(job), 'このコマンドは、もうありません。');
    return { text: await this.#background(session.backOutput(job)) };
  }

  async lookCode(id: string): Promise<CodeLook> {
    return await this.#background(this.#able(id, 'code').session.lookCode());
  }

  async memories(id: string): Promise<{ items: KiroMemory[] }> {
    this.#able(id, 'memory');
    const { agent } = found(this.running.get(id), 'このセッションは、今は動いていません。');
    return { items: await this.#background(agent.memories()) };
  }

  /** メインセッションの会話を写す。写しからは、何も変えられない */
  async forkMain(actor: Actor, cwd: string, onUpdate: () => void, from: string): Promise<Session> {
    const session = found(actor.session, '会話が始まっていません。');
    return await this.#background(actor.agent.fork(session.id, cwd, onUpdate, from));
  }

  async stopBack(id: string, job: string): Promise<void> {
    const { session, name } = this.#able(id, 'backs');
    const back = found(session.backs.get(job), 'このコマンドは、もうありません。');
    if (back.state !== 'running') return;
    const done = await this.#background(session.stopBack(job));
    must(done, `${name}が、コマンドを止めたと確かめられませんでした。`);
  }

  async moveBack(id: string, tool: string): Promise<void> {
    const { session, name } = this.#able(id, 'backs');
    must(
      session.turn && session.tools.get(tool)?.['status'] === 'in_progress',
      'このコマンドは、もう終わっています。',
    );
    const done = await this.#background(session.moveBack(tool));
    must(done, `${name}が、このコマンドを裏に回せませんでした。`);
  }

  /** 1回の応答。枠を読めなければ、1回だけ理由を示して聞き直す */
  async converse<T extends { ok: true }>(
    actor: Actor,
    text: string,
    rule: Rule,
    read: (text: string, key: string) => T | Unread,
  ): Promise<Turn<T>> {
    const session = found(actor.session, '会話が始まっていません。');
    actor.busy = true;
    actor.fresh = false;
    actor.live = '';
    const used = (): void => noteUse(actor);
    /** 途中の指示を読んだ後の報告だけを、報告として扱う */
    const once = async (question: string): Promise<Turn<T>> => {
      const going = session.prompt(question);
      actor.onTurn?.();
      const r = await going;
      if (r.cancelled && !actor.cut) throw new Fail('応答が取り消された');
      const all = read(r.text, actor.key);
      const late = session.readAt === 0 ? all : read(r.text.slice(session.readAt), actor.key);
      return { read: all.ok && !late.ok ? late : all, open: r.open, ...spoken(session) };
    };
    try {
      await actor.packing?.catch(() => false);
      enter(actor, 'model');
      await actor.tune();
      used();
      enter(actor, 'reply');
      actor.key = random();
      const first = await once(text + ruleFor(actor, session, rule));
      // 止めて渡す指示があれば、報告は、それを渡した後に聞く
      if (first.read.ok || actor.cut) return first;
      actor.key = random();
      const second = await once(again(first.read, rule.full(actor.key)));
      actor.taught = { session, kind: rule.kind ?? '', since: 0 };
      return {
        read: second.read,
        ...joined([first, second], '\n\n――― 聞き直し ―――\n\n'),
        open: first.open + second.open,
      };
    } finally {
      actor.busy = false;
      enter(actor, null);
      actor.used = Date.now();
      actor.live = '';
      used();
      this.#core.touch();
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
      // 報告の途中までなら、残りが届いた時に、初めから読み直す
      if (!r.ok) return;
      actor.seen = session.text.length;
      onLate(r);
    }, LATE_MS);
  }
}
