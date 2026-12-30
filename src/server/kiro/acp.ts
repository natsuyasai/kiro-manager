// Kiro CLIとの会話（ACP）。MCPサーバーは渡さず、起動を見つけたらすぐ止める。
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { Fail, messageOf } from '../common/errors.ts';
import { asJson, asList, asText, dig, isJson, parseJson } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { runningMcp } from './mcp.ts';
import { descendants, killTree, procs, same } from '../common/proc.ts';
import type { Proc } from '../common/proc.ts';
import { LineReader } from '../common/text.ts';
import type { Picture } from '../sessions/attached.ts';
import { readAgents, readOffer } from './offer.ts';
import type { Line } from './trace.ts';
import type { Agents, Offer, OptionId } from './offer.ts';
import { Backs, jobIn, OUT_LINES, outputIn } from './backs.ts';
import { isLone, Subs } from './subs.ts';
import type {
  KiroMemory,
  CodeLook,
  ContextPart,
  CutShort,
  SandboxState,
  Thinking,
  Thought,
} from '../../shared/types.ts';

const BOOT_MS = Number(process.env['KM_BOOT_MS'] ?? 90_000);
const GRACE_MS = Number(process.env['KM_GRACE_MS'] ?? 5000);
/** ワークフローを止める求めと、様子を聞く求めの答えを待つ長さ */
const FLOW_CALL_MS = 10_000;
/** 途中の指示を受け取ったという答えを待つ長さ */
const STEER_MS = 10_000;
/** 会話を短くまとめ終わるのを待つ長さ */
const PACK_MS = 180_000;
/** 裏で動くコマンドの出力を聞くか、止める時に待つ長さ */
const BACK_MS = 20_000;
/** 入力を閉じたKiroが、自分で終わるのを待つ長さ */
const DEAF_MS = 1000;

/** 答えがなかった時に、画面に出す名前 */
const CALL_NAME: Record<string, string> = {
  initialize: 'Kiroの起動',
  'session/new': '会話の開始',
  'session/set_config_option': 'モデルの指定',
  'session/set_mode': 'エージェントの切り替え',
  'session/fork': '会話のコピー',
  '_kiro/memory/list': '記憶の一覧',
  '_kiro/session/compact': '会話のまとめ',
};

type Child = ChildProcessByStdio<Writable, Readable, Readable>;

/**
 * 許可の求め。sessionは、求めているセッションの番号。ワークフローの段は、自分の番号で求める。
 * subは、求めているサブエージェントの名前。親が求めた時は空
 */
export type OnAsk = (tool: Json, session: string, sub: string) => Promise<boolean>;

export interface AgentOptions {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  hooks: boolean;
  onAsk: OnAsk;
  /** ワークフローの知らせ。段からの伝言は、kindがnotify */
  /** 選べるモデルの一覧が届いた時 */
  onOffer: (offer: Offer) => void;
  /** 文に場所が書いてある画像。渡さなければ、文だけを送る */
  /** 時間のかかるコマンドを、Kiroの判断で裏で続けてよい */
  backs?: boolean;
  /** コードの索引を使う */
  code?: boolean;
  /** 応答の後に、Kiroが自分から話し終えた時の、その文 */
  onWake?: (text: string) => void;
  picturesIn?: (text: string) => Picture[];
  onFlow: (kind: string, params: Json) => void;
  /** 道具の実行が終わった時 */
  onDone: (tool: Json) => void;
  /** 許可を求めないまま、道具の実行が終わった時 */
  onPassed: (tool: Json) => void;
  onDead: (reason: Fail) => void;
  /** 応答が、Kiroの都合で途中で終わった時 */
  onCutShort: (why: CutShort) => void;
  /** やり取りの種類と時刻の記録 */
  trace: Line;
}

interface Waiter {
  resolve: (result: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout | undefined;
}

/** Kiroが返したエラーを、画面に出す理由に直す */
export function failureOf(error: unknown): Fail {
  const message = asText(dig(error, 'message'));
  const all = `${message} ${JSON.stringify(dig(error, 'data') ?? '')}`;
  const detail = message.slice(0, 300);
  if (/credit|limit|quota|throttl/i.test(all)) return new Fail('Kiroの利用上限に達した', detail);
  if (/log.?in|sign.?in|auth/i.test(all)) return new Fail('Kiro CLIへのサインインが必要', detail);
  if (/denied by|not allowed|policy|administrator/i.test(all)) {
    return new Fail('管理者のルールで拒否された', detail);
  }
  return new Fail('Kiroがエラーを返した', detail);
}

/** Kiroが示した選択肢のうち「今回だけ」だけを使う。「常に許可」は選ばない。なければ断る */
export function chooseOption(options: unknown, yes: boolean): Json {
  const list = asList(options).map(asJson);
  const once = list.find((o) => o['kind'] === (yes ? 'allow_once' : 'reject_once'));
  const pick = once ?? (yes ? undefined : list.find((o) => asText(o['kind']).startsWith('reject')));
  return pick === undefined
    ? { outcome: 'cancelled' }
    : { outcome: 'selected', optionId: pick['optionId'] };
}

const STOPPED = '停止した';

const textsIn = (v: unknown): string[] =>
  asList(v).filter((x): x is string => typeof x === 'string');

/** Kiroが自分で覚えていることの答えを読む */
export function memoriesIn(answer: unknown): KiroMemory[] {
  return asList(dig(answer, 'memories')).flatMap((m) => {
    const [title, summary] = [asText(dig(m, 'title')), asText(dig(m, 'summary'))];
    if (title === '' && summary === '') return [];
    const everywhere = textsIn(dig(m, 'scopes')).some((s) => s.toLowerCase() === 'global');
    return [{ id: asText(dig(m, 'id')), title, summary: summary.slice(0, 2000), everywhere }];
  });
}

/** コードの索引の答えを読む */
export function codeIn(answer: unknown): CodeLook {
  const status = dig(answer, 'status');
  const servers = asList(dig(status, 'lspServers'))
    .filter((s) => dig(s, 'isAvailable') === true)
    .map((s) => ({ name: asText(dig(s, 'name')), languages: textsIn(dig(s, 'languages')) }));
  return {
    ok: dig(answer, 'success') === true,
    why: asText(dig(answer, 'message')).slice(0, 300),
    servers: servers.filter((s) => s.name !== ''),
    started: dig(status, 'initialized') === true,
  };
}

export class Agent {
  readonly #o: AgentOptions;
  readonly #child: Child;
  readonly #waiting = new Map<unknown, Waiter>();
  readonly #sessions = new Map<string, Session>();
  /** ワークフローの段の会話。Kiroが自分で始めるので、知らせが届いた時に覚える */
  readonly #steps = new Map<string, Session>();
  /** 会話を始めた返事と同時に届き、まだ渡す相手のいない、設定の知らせ */
  readonly #early = new Map<string, unknown>();
  /** 会話ごとの、コマンドの隔離の様子。会話を始めた返事より先に届くことがある */
  readonly #sandboxes = new Map<string, SandboxState>();
  /** ワークフローを有効にした会話の、様子が変わった時に呼ぶもの */
  #onStep: (() => void) | null = null;
  #next = 1;
  /** 最後に、会話の知らせか答えが届いた時刻 */
  heard = 0;
  /** Kiroが、利用の制限を知らせた。応答が進んだら消す */
  limited = false;
  /** Kiroが、画像を受け取れると答えた */
  #pictures = false;
  #dead: Fail | null = null;
  #stopping: Promise<void> | null = null;

  constructor(o: AgentOptions) {
    this.#o = o;
    this.#child = spawn(o.cmd, o.args, {
      cwd: o.cwd,
      env: o.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
    const child = this.#child;
    // 相手が先に閉じた時の書き込みの失敗は、終了の知らせで扱う
    child.stdin.on('error', () => this.#deaf());
    child.stderr.on('data', (d: Buffer) => o.trace.note(`← 標準エラー出力 ${d.length}B`));
    child.on('error', (e) => this.#die(new Fail('Kiroを起動できない', messageOf(e))));
    child.on('exit', (code) => {
      o.trace.note(`終了 code=${code}`);
      // こちらから終わらせた時は、途中で終了したことにしない。自動で再開させてしまう
      const fallen = new Fail('Kiroが途中で終了した', `code=${code}`);
      this.#die(this.#stopping === null ? fallen : new Fail(STOPPED));
    });
    const reader = new LineReader();
    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of reader.push(chunk)) this.#receive(line);
    });
  }

  get dead(): boolean {
    return this.#dead !== null;
  }
  /** 終わった理由 */
  get reason(): Fail | null {
    return this.#dead;
  }
  get steps(): Session[] {
    return [...this.#steps.values()];
  }

  async boot(): Promise<void> {
    const hooks = { hooks: { enabled: true, v2: true } };
    const r = await this.call(
      'initialize',
      {
        protocolVersion: 1,
        clientInfo: { name: 'kiro-manager', version: '2.0.0' },
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          // 会話を短くまとめた知らせは、受け取ると伝えた時だけ届く
          _meta: {
            kiro: {
              compactionUpdates: true,
              settings: this.#extras(),
              ...(this.#o.hooks ? hooks : {}),
            },
          },
        },
      },
      BOOT_MS,
    );
    this.#pictures = dig(r, 'agentCapabilities', 'promptCapabilities', 'image') === true;
  }

  /** 文と、受け取れるKiroには画像も */
  blocks(text: string): Json[] {
    const pictures = this.#pictures ? (this.#o.picturesIn?.(text) ?? []) : [];
    return [{ type: 'text', text }, ...pictures.map((p) => ({ type: 'image', ...p }))];
  }

  /** 裏で動くコマンド。autoMoveToBackgroundがオフの間は、利用者が裏に回したものだけになる */
  #extras(): Json {
    const autoMoveToBackground = this.#o.backs === true;
    return {
      universalBackgroundTool: { enabled: true, autoMoveToBackground },
      codeIntelligence: { enabled: this.#o.code === true },
    };
  }

  /** 会話を始める。ワークフローは、使うことを選んだ作業だけで有効にする */
  async open(
    cwd: string,
    onUpdate: (when: 'live' | 'late') => void,
    { flows = false, goals = false } = {},
  ): Promise<Session> {
    const settings = {
      workflows: { enabled: flows },
      goal: { enabled: goals },
      ...this.#extras(),
    };
    const meta = { kiro: { settings } };
    const r = await this.call('session/new', { cwd, mcpServers: [], _meta: meta }, BOOT_MS);
    if (flows) this.#onStep = () => onUpdate('late');
    const session = new Session(this, asText(dig(r, 'sessionId')), onUpdate);
    this.#sessions.set(session.id, session);
    // 知らせのほうが後に届いている
    session.agents = readAgents(dig(r, 'modes'));
    this.setOptions(session, dig(r, 'configOptions'));
    this.setOptions(session, this.#early.get(session.id));
    this.#early.clear();
    return session;
  }

  /** messageIdがあれば、そこまでの会話を写す。今までの会話を写した、別の会話を作る */
  async fork(
    sessionId: string,
    cwd: string,
    onUpdate: () => void,
    messageId = '',
  ): Promise<Session> {
    const kiro = messageId === '' ? {} : { messageId };
    const params = { sessionId, cwd, mcpServers: [], _meta: { kiro } };
    const r = await this.call('session/fork', params, BOOT_MS);
    const id = asText(dig(r, 'sessionId'));
    if (id === '' || id === sessionId) throw new Fail('Kiroが、会話をコピーできませんでした');
    const session = new Session(this, id, onUpdate, true);
    this.#sessions.set(id, session);
    this.setOptions(session, dig(r, 'configOptions'));
    return session;
  }

  /** Kiroが知らせた設定を、会話に覚えさせる */
  setOptions(session: Session, options: unknown): void {
    const offer = readOffer(options);
    if (offer === null) return;
    session.offer = offer;
    this.#o.onOffer(offer);
  }

  /** 会話を進めるエージェントを切り替える。Kiroは、ない番号にも成功と答えるので、先に一覧で確かめる */
  async become(sessionId: string, modeId: string): Promise<void> {
    await this.call('session/set_mode', { sessionId, modeId }, BOOT_MS);
  }

  async choose(session: Session, configId: OptionId, value: string): Promise<void> {
    const params = { sessionId: session.id, configId, value };
    const r = await this.call('session/set_config_option', params, BOOT_MS);
    this.setOptions(session, dig(r, 'configOptions'));
  }

  send(message: Json): void {
    const line = `${JSON.stringify(message)}\n`;
    this.#o.trace.sent(message, Buffer.byteLength(line));
    if (this.#child.stdin.writable) this.#child.stdin.write(line);
    else this.#deaf();
  }

  /** 動いているのに、文を受け取らない。待っても答えは来ないので、終わったものとして扱う */
  #deaf(): void {
    if (this.#dead !== null || this.#stopping !== null) return;
    this.#o.trace.note('Kiroが文を受け取らない');
    setTimeout(() => {
      if (this.#dead !== null || this.#stopping !== null) return;
      this.abort(new Fail('Kiroが途中で終了した', '文を受け取らなくなりました'));
    }, DEAF_MS);
  }

  async call(method: string, params: Json, ms?: number): Promise<unknown> {
    if (this.#dead !== null) throw this.#dead;
    const id = this.#next++;
    return await new Promise((resolve, reject) => {
      const giveUp = (): void => {
        this.#waiting.delete(id);
        this.#o.trace.note(`待つのをやめた #${id} ${method}`);
        const what = CALL_NAME[method] ?? method;
        const waited = `${what}で、${Math.round((ms ?? 0) / 1000)}秒待ちました`;
        reject(new Fail('Kiroから応答がない', waited));
      };
      const timer = ms === undefined ? undefined : setTimeout(giveUp, ms);
      this.#waiting.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  cutShort(why: CutShort): void {
    this.#o.onCutShort(why);
  }

  async cancelFlow(workflowId: string): Promise<void> {
    await this.call('_kiro/workflow/cancel', { workflowId }, FLOW_CALL_MS);
  }
  async resumeFlow(workflowId: string): Promise<void> {
    await this.call('_kiro/workflow/resume', { workflowId }, FLOW_CALL_MS);
  }
  async inspectFlow(workflowId: string): Promise<unknown> {
    return await this.call('_kiro/workflow/inspect', { workflowId }, FLOW_CALL_MS);
  }
  sandboxOf(session: string): SandboxState | null {
    return this.#sandboxes.get(session) ?? null;
  }
  async lookCode(sessionId: string): Promise<CodeLook> {
    const params = { sessionId, subcommand: 'status' };
    return codeIn(await this.call('_kiro/codeIntelligence', params, BACK_MS));
  }
  async memories(): Promise<KiroMemory[]> {
    return memoriesIn(await this.call('_kiro/memory/list', {}, BACK_MS));
  }
  woke(text: string): void {
    this.#o.onWake?.(text);
  }
  async backOutput(sessionId: string, jobId: string): Promise<string> {
    const params = { sessionId, jobId, lines: OUT_LINES };
    return outputIn(await this.call('_kiro/job/output', params, BACK_MS));
  }
  /** 止まったと確かめられたか */
  async stopBack(sessionId: string, jobId: string): Promise<boolean> {
    const r = await this.call('_kiro/job/cancel', { sessionId, jobId }, BACK_MS);
    const [one] = [...asList(dig(r, 'jobs')), ...asList(dig(r, 'results'))];
    return dig(one, 'confirmed') === true || dig(one, 'wasRunning') === false;
  }
  async moveBack(sessionId: string, toolCallId: string): Promise<boolean> {
    const params = { sessionId, toolCallId };
    const r = await this.call('_kiro/job/moveToBackground', params, BACK_MS);
    return asText(dig(r, 'jobId')) !== '';
  }
  /** 会話を今まとめる。まとめ終わるまで待つ */
  async compact(sessionId: string): Promise<boolean> {
    const r = await this.call('_kiro/session/compact', { sessionId }, PACK_MS);
    return dig(r, 'success') === true;
  }
  /** 応答の途中の会話に、文を渡す。Kiroの公式の移行ガイドにある求め。対応の一覧には出てこないので、送って確かめる */
  async steer(sessionId: string, message: string): Promise<unknown> {
    return await this.call('_session/steer', { sessionId, message }, STEER_MS);
  }
  /** 質問して止まっている段の会話に、返事を送る */
  async replyStep(sessionId: string, text: string): Promise<void> {
    await this.call('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
  }

  /** 続けられない時に、理由を付けて、生まれたものごとすぐに止める */
  abort(reason: Fail): void {
    this.#die(reason);
    killTree(this.#child.pid);
  }

  /** 作業の会話か、段の会話 */
  sessionOf(id: string): Session | undefined {
    return this.#sessions.get(id) ?? this.#steps.get(id);
  }

  #sessionOf(id: string): Session | undefined {
    const known = this.#sessions.get(id) ?? this.#steps.get(id);
    const onStep = this.#onStep;
    if (known !== undefined || id === '' || onStep === null) return known;
    const step = new Session(this, id, onStep);
    this.#steps.set(id, step);
    return step;
  }

  #die(reason: Fail): void {
    if (this.#dead !== null) return;
    this.#dead = reason;
    for (const w of this.#waiting.values()) {
      clearTimeout(w.timer);
      w.reject(reason);
    }
    this.#waiting.clear();
    this.#o.onDead(reason);
  }

  #receive(line: string): void {
    const m = parseJson(line);
    if (!isJson(m)) {
      this.#o.trace.note(`← 読めない行 ${Buffer.byteLength(line)}B`);
      return;
    }
    this.#o.trace.got(m, Buffer.byteLength(line));
    const method = asText(m['method']);
    if (
      method === '' ||
      m['id'] !== undefined ||
      /(^|\/)session\/update$|workflow\//.test(method)
    ) {
      this.heard = Date.now();
      this.limited = false;
    }
    if (method.endsWith('/error/rate_limit')) this.limited = true;
    if (method === '' && isJson(m['error']) && (m['id'] === undefined || m['id'] === null)) {
      this.#lost(m['error']);
      return;
    }
    if (m['id'] !== undefined && m['id'] !== null) {
      if (method === '') this.#settle(m);
      else void this.#request(m['id'], method, asJson(m['params']));
      return;
    }
    const up = runningMcp(method, m['params']);
    if (up.length > 0) {
      const what = `このアプリはMCPを使いません。次の登録を無効にしてから、再開してください: ${up.join('、')}`;
      this.abort(new Fail('MCPサーバーが起動したため、Kiroを停止した', what));
      return;
    }
    if (method === '_kiro/job/update') {
      const params = asJson(m['params']);
      this.#sessionOf(asText(params['sessionId']))?.background(params);
    }
    if (method === '_kiro/sandbox/status') {
      const state = dig(m, 'params', 'status');
      if (isSandbox(state)) this.#sandboxes.set(asText(dig(m, 'params', 'sessionId')), state);
    }
    if (method.includes('_kiro/workflow/') || method === '_kiro/session/notify') {
      this.#o.onFlow(method.split('/').at(-1) ?? '', asJson(m['params']));
    }
    if (/(^|\/)session\/update$/.test(method)) {
      const id = asText(dig(m, 'params', 'sessionId'));
      const session = this.#sessionOf(id);
      const u = asJson(dig(m, 'params', 'update'));
      if (u['sessionUpdate'] === 'config_option_update') {
        if (session === undefined) this.#early.set(id, u['configOptions']);
        else this.setOptions(session, u['configOptions']);
      }
      const old = session?.tool(asText(u['toolCallId']))?.['status'];
      const done = session?.update(u) ?? null;
      if (done === null) return;
      this.#o.onDone(done);
      if (old !== 'completed' && session?.asked.has(asText(done['toolCallId'])) === false)
        this.#o.onPassed(done);
    }
  }

  /** 番号のない誤り。Kiroは、求めを読めなかった時に、どれのことかを書けない。1つだけ待っていれば、それのこと */
  #lost(error: Json): void {
    const [only, ...others] = this.#waiting.keys();
    if (only !== undefined && others.length === 0) this.#settle({ id: only, error });
  }

  #settle(m: Json): void {
    const w = this.#waiting.get(m['id']);
    if (w === undefined) return;
    this.#waiting.delete(m['id']);
    clearTimeout(w.timer);
    if (isJson(m['error'])) w.reject(failureOf(m['error']));
    else w.resolve(m['result']);
  }

  async #request(id: unknown, method: string, params: Json): Promise<void> {
    if (method !== 'session/request_permission') {
      this.send({ jsonrpc: '2.0', id, error: { code: -32_601, message: 'Method not found' } });
      return;
    }
    const from = asText(params['sessionId']);
    const session = this.#sessionOf(from);
    const call = asJson(params['toolCall']);
    const known = session?.tool(asText(call['toolCallId'])) ?? {};
    const by = dig(params, '_meta', 'kiro', 'requester', 'subagent');
    const sub = asText(dig(by, 'agentSubtaskId'));
    let yes = false;
    session?.asked.add(asText(call['toolCallId']));
    session?.pause(sub);
    try {
      // 写した会話は相談だけなので、どの操作も許可しない
      yes =
        session?.side !== true &&
        (await this.#o.onAsk({ ...known, ...call }, from, asText(dig(by, 'agentName'))));
    } catch {
      // 判断の途中で失敗したら、許可しない
    } finally {
      session?.unpause(sub);
    }
    const outcome = chooseOption(params['options'], yes);
    this.send({ jsonrpc: '2.0', id, result: { outcome } });
  }

  /** このKiroと、そこから生まれたもの */
  async tree(): Promise<Proc[]> {
    const pid = this.#child.pid;
    const all = await procs();
    if (all === null || pid === undefined) return [];
    return [...all.filter((p) => p.pid === pid), ...descendants(all, pid)];
  }

  async stop(): Promise<void> {
    this.#stopping ??= this.#stop();
    await this.#stopping;
  }

  /** 入力を閉じる→待つ→残っていれば木ごと止める→取り残された子も止める */
  async #stop(): Promise<void> {
    const child = this.#child;
    if (child.pid === undefined) return;
    const mine = await this.tree();
    const gone = (): boolean => child.exitCode !== null || child.signalCode !== null;
    child.stdin.end();
    for (let t = 0; t < GRACE_MS && !gone(); t += 100) await sleep(100);
    if (!gone()) killTree(child.pid);
    const now = (await procs()) ?? [];
    for (const p of mine) if (now.some((n) => same(p, n))) killTree(p.pid);
    this.#die(new Fail(STOPPED));
  }
}

/** 応答の途中にあったこと。toolは操作の番号、noteは送った指示の記録の番号 */
export type Event = { pos: number } & ({ tool: string } | { note: string });

/** 応答の途中に渡し、まだ読まれていない指示 */
interface Steer {
  text: string;
  /** Kiroが付けた番号。答えが届くまでは空 */
  id: string;
  onRead: () => void;
}

const isCutShort = (v: unknown): v is CutShort =>
  v === 'max_tokens' || v === 'max_turn_requests' || v === 'refusal';

const isSandbox = (v: unknown): v is SandboxState =>
  v === 'active' || v === 'disabled' || v === 'unavailable';

/** 知らせの中の名前と、画面での種類 */
const PARTS: readonly (readonly [string, ContextPart['kind']])[] = [
  ['contextFiles', 'files'],
  ['tools', 'tools'],
  ['memory', 'memory'],
  ['kiroResponses', 'replies'],
  ['yourPrompts', 'sent'],
  ['sessionFiles', 'read'],
];
/** 使用量の内訳を、多い順に並べる。使っていない種類は除く。形が違えばundefined */
export function partsIn(breakdown: unknown): ContextPart[] | undefined {
  if (!isJson(breakdown)) return undefined;
  return PARTS.flatMap(([key, kind]) => {
    const percent = dig(breakdown, key, 'percent');
    return typeof percent === 'number' && Number.isFinite(percent) && percent > 0
      ? [{ kind, percent: Math.round(percent * 10) / 10 }]
      : [];
  }).toSorted((a, b) => b.percent - a.percent);
}

/** 応答1回分のクレジット。知らせの形が違うか、クレジットがなければnull */
export function creditsIn(kiro: unknown): number | null {
  const used = asList(dig(kiro, 'promptTurnSummaries'))
    .filter((s) => dig(s, 'unit') === 'credit')
    .map((s) => dig(s, 'usage'))
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0);
  return used.length === 0 ? null : used.reduce((a, b) => a + b, 0);
}

/** 1つの応答で残す、考えた内容の長さ。超えたら、初めから捨てる */
const MAX_THOUGHT = 20_000;

/** 考えた内容の、続けて届いた分。間に返事か操作があれば分ける */
interface Musing {
  pos: number;
  after: number;
  text: string;
}

export interface Reply {
  cancelled: boolean;
  text: string;
  /** 応答が終わっても動いているコマンドの数 */
  open: number;
}

export class Session {
  readonly id: string;
  readonly tools = new Map<string, Json>();
  /** 許可を求めてきた道具の番号 */
  readonly asked = new Set<string>();
  /** この会話で任せたサブエージェント。その返事と操作は、textとtoolsに混ぜない */
  readonly subs = new Subs();
  /** 最後に終わった応答の、Kiroの番号。知らせなければ空 */
  ended = '';
  /** 裏で動くコマンド。応答が変わっても残す */
  readonly backs = new Backs();
  /** Kiroが自分から話し始めた時の、返事の長さ */
  #woke: number | null = null;
  readonly #agent: Agent;
  readonly #onUpdate: (when: 'live' | 'late') => void;
  text = '';
  /** 使っているモデルと、選べるもの。Kiroが知らせなければnull */
  offer: Offer | null = null;
  /** 選べるエージェントと、始めた時のもの。Kiroが知らせなければnull */
  agents: Agents | null = null;
  turn = false;
  /** 始めた応答の数 */
  turns = 0;
  /** Kiroが話している。応答の後に、自分から話し始めることもある */
  talking = false;
  last = 0;
  /** Kiroが知らせた、コンテキスト使用量（%）。知らせが届くまではnull */
  filled: number | null = null;
  /** 使用量の内訳。知らせが届くまではundefined */
  parts: ContextPart[] | undefined;
  /** このセッションで使ったクレジットと、そのうち前回の応答の分。知らせが届くまではnull */
  credits: number | null = null;
  lately = 0;
  /** Kiroが、古い会話を短くまとめた回数 */
  compacted = 0;
  /** 数え終わった知らせの番号。同じ応答を2回足さない */
  readonly #counted = new Set<string>();
  #asking = 0;
  /** 応答の途中にあったことを、起きた順に */
  events: Event[] = [];
  /** 考えた内容。返事には混ぜない */
  #musings: Musing[] = [];
  #thought = { id: '', size: 0, cut: false };
  /** 最後に途中の指示を読んだ時の、返事の長さ。読んでいなければ0 */
  readAt = 0;
  #steers: Steer[] = [];

  /** sideなら、相談のために写した会話 */
  readonly side: boolean;

  constructor(agent: Agent, id: string, onUpdate: (when: 'live' | 'late') => void, side = false) {
    this.side = side;
    this.#agent = agent;
    this.id = id;
    this.#onUpdate = onUpdate;
  }

  get sandbox(): SandboxState | null {
    return this.#agent.sandboxOf(this.id);
  }

  /** 裏で動くコマンドの知らせ */
  background(params: Json): void {
    this.backs.take(params, this.tools);
    this.#onUpdate(this.turn ? 'live' : 'late');
  }
  async lookCode(): Promise<CodeLook> {
    return await this.#agent.lookCode(this.id);
  }
  async backOutput(id: string): Promise<string> {
    return await this.#agent.backOutput(this.id, id);
  }
  async stopBack(id: string): Promise<boolean> {
    return await this.#agent.stopBack(this.id, id);
  }
  async moveBack(toolCallId: string): Promise<boolean> {
    return await this.#agent.moveBack(this.id, toolCallId);
  }

  /** 会話を今まとめる */
  async compact(): Promise<boolean> {
    return await this.#agent.compact(this.id);
  }

  async become(modeId: string): Promise<void> {
    await this.#agent.become(this.id, modeId);
  }

  get asking(): boolean {
    return this.#asking > 0;
  }

  /** 親か、サブエージェントの操作 */
  tool(id: string): Json | undefined {
    return this.tools.get(id) ?? this.subs.tool(id);
  }
  /** サブエージェントの分も合わせた、すべての操作 */
  allTools(): Json[] {
    return [...this.tools.values(), ...this.subs.tools()];
  }

  /** subは、求めているサブエージェントの番号 */
  pause(sub = ''): void {
    this.#asking++;
    const by = this.subs.find(sub);
    if (by !== undefined) by.asking++;
  }

  unpause(sub = ''): void {
    this.#asking--;
    const by = this.subs.find(sub);
    if (by !== undefined && by.asking > 0) by.asking--;
    this.last = Date.now();
  }

  /** 送られた指示を、返事の今の位置に置く */
  note(id: string): void {
    this.events.push({ pos: this.text.length, note: id });
  }

  /**
   * 応答を止めずに文を渡す。Kiroが受け取ればtrue。Kiroは、今の操作が終わった区切りで読み、その時にonReadを呼ぶ。
   * 受け取っても、読む前に応答が終わることがある。その時は呼ばれない。
   */
  async steer(text: string, onRead: () => void): Promise<boolean> {
    const one: Steer = { text, id: '', onRead };
    this.#steers.push(one);
    try {
      const r = await this.#agent.steer(this.id, text);
      one.id = asText(dig(r, 'messageId'));
      return dig(r, 'queued') === true;
    } catch {
      // 断られたか、答えがない。後から読んだ知らせが来れば、それは受け取る
      return false;
    }
  }

  /** 読んだ知らせは、受け取ったという答えより先に届くことがある。その時は文で見分ける */
  #read(id: string, content: string): void {
    const read = this.#steers.filter(
      (s) => (s.id !== '' && s.id === id) || content.includes(s.text),
    );
    this.#steers = this.#steers.filter((s) => !read.includes(s));
    if (read.length > 0) this.readAt = this.text.length;
    for (const s of read) s.onRead();
  }

  /** 知らせを取り込む。道具の実行が終わった知らせなら、その道具を返す */
  update(u: Json): Json | null {
    // 読み直された昔の会話は、今の返答ではない
    if (dig(u, '_meta', 'kiro', 'replay') === true) return null;
    this.last = Date.now();
    let done: Json | null = null;
    const kind = u['sessionUpdate'];
    const mark = dig(u, '_meta', 'kiro', 'kind');
    if (mark === 'turn_completion') this.#count(dig(u, '_meta', 'kiro'));
    const news = this.subs.whose(u);
    if (news !== null && !news.start) {
      const { sub, lone } = news;
      if (lone) this.#lone(sub.id);
      done = this.subs.take(sub, u);
      this.#onUpdate(this.turn ? 'live' : 'late');
      return done;
    }
    if (mark === 'turn_start') {
      this.talking = true;
      if (!this.turn) this.#woke = this.text.length;
    }
    if (mark === 'turn_end') {
      this.ended = asText(dig(u, '_meta', 'kiro', 'messageId')) || this.ended;
      this.talking = false;
      if (!this.turn && !this.side && this.#woke !== null)
        this.#agent.woke(this.text.slice(this.#woke));
      this.#woke = null;
    }
    if (mark === 'context_usage') {
      const used = dig(u, '_meta', 'kiro', 'usagePercentage');
      if (typeof used === 'number' && Number.isFinite(used) && used >= 0) this.filled = used;
      this.parts = partsIn(dig(u, '_meta', 'kiro', 'breakdown')) ?? this.parts;
    }
    if (kind === 'compaction_update' && u['status'] === 'completed') {
      const id = `compaction ${asText(u['compactionId'])}`;
      if (!this.#counted.has(id)) this.compacted++;
      this.#counted.add(id);
    }
    if (mark === 'steering_injected') {
      const kiro = dig(u, '_meta', 'kiro');
      this.#read(asText(dig(kiro, 'messageId')), asText(dig(kiro, 'content')));
    }
    if (kind === 'agent_thought_chunk') this.#muse(asText(dig(u, 'content', 'text')));
    if (kind === 'agent_message_chunk') this.text += asText(dig(u, 'content', 'text'));
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      const id = asText(u['toolCallId']);
      // 前の応答で裏に回したコマンドの終わりは、今の応答の操作ではない
      if (kind === 'tool_call_update' && !this.tools.has(id) && jobIn(u) !== '') return null;
      if (!this.tools.has(id)) this.events.push({ pos: this.text.length, tool: id });
      const tool = { ...this.tools.get(id), ...u };
      this.tools.set(id, tool);
      if (u['status'] === 'completed') done = tool;
    }
    this.#onUpdate(this.turn ? 'live' : 'late');
    return done;
  }

  /** 始まりの知らせのない相手も、返事の今の位置に置く */
  #lone(id: string): void {
    this.events.push({ pos: this.text.length, tool: id });
    this.tools.set(id, { toolCallId: id, kind: 'other', status: 'in_progress' });
  }

  #muse(text: string): void {
    if (text === '') return;
    const [pos, after] = [this.text.length, this.events.length];
    const last = this.#musings.at(-1);
    if (last?.pos === pos && last.after === after) last.text += text;
    else this.#musings.push({ pos, after, text });
    const t = this.#thought;
    if (t.id === '') t.id = `th${randomBytes(8).toString('hex')}`;
    t.size += text.length;
    let over = this.#musings.reduce((n, m) => n + m.text.length, 0) - MAX_THOUGHT;
    while (over > 0) {
      const [first] = this.#musings;
      if (first === undefined) break;
      t.cut = true;
      const drop = Math.min(over, first.text.length);
      first.text = first.text.slice(drop);
      over -= drop;
      if (first.text === '') this.#musings.shift();
    }
  }

  /** 今の応答の、考えている内容。まだなければundefined */
  get thinking(): Thinking | undefined {
    const { id, size } = this.#thought;
    return this.#musings.some((m) => m.text.trim() !== '') ? { id, size } : undefined;
  }

  /** 返事のfrom文字目より後に考えた内容 */
  thoughtFrom(from = 0): Thought | undefined {
    const { id, cut } = this.#thought;
    const text = this.#musings
      .filter((m) => m.pos >= from)
      .map((m) => m.text.trim())
      .filter((t) => t !== '')
      .join('\n\n');
    return text === '' ? undefined : { id, text, cut };
  }

  #count(kiro: unknown): void {
    const used = creditsIn(kiro);
    const id = asText(dig(kiro, 'executionId'));
    if (used === null || (id !== '' && this.#counted.has(id))) return;
    if (id !== '') this.#counted.add(id);
    this.credits = (this.credits ?? 0) + used;
    this.lately = used;
  }

  /** 記録に残した分を忘れ、次の返事を初めから集める */
  clear(): void {
    this.text = '';
    this.tools.clear();
    this.subs.clear();
    this.events = [];
    this.readAt = 0;
    this.#musings = [];
    this.#thought = { id: '', size: 0, cut: false };
  }

  async prompt(text: string): Promise<Reply> {
    if (this.turn) throw new Fail('前の応答が続いている');
    this.clear();
    this.asked.clear();
    this.#steers = [];
    this.turn = true;
    this.turns++;
    this.last = Date.now();
    try {
      const params = { sessionId: this.id, prompt: this.#agent.blocks(text) };
      const r = await this.#agent.call('session/prompt', params);
      const open = this.allTools().filter(
        (t) =>
          (t['status'] === 'in_progress' || t['status'] === 'pending') &&
          !isLone(asText(t['toolCallId'])),
      );
      const stop = dig(r, 'stopReason');
      if (isCutShort(stop) && !this.side) this.#agent.cutShort(stop);
      return {
        cancelled: stop === 'cancelled',
        text: this.text,
        open: open.length,
      };
    } finally {
      this.turn = false;
    }
  }

  async choose(id: OptionId, value: string): Promise<void> {
    await this.#agent.choose(this, id, value);
  }

  cancel(): void {
    this.#agent.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.id } });
  }
}
