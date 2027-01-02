// Kiro CLIとの会話（ACP）。MCPサーバーは渡さず、起動を見つけたらすぐ止める。
import { Fail, troubleIn } from '../../common/errors.ts';
import { asJson, asList, asText, dig, isJson, parseJson } from '../../common/json.ts';
import type { Json } from '../../common/json.ts';
import { OUT_LINES, outputIn } from '../backs.ts';
import { BOOT_MS, Link } from '../link.ts';
import type { OnUpdate, OpenWith } from '../link.ts';
import { readAgents, readOffer } from '../offer.ts';
import type { OptionId } from '../offer.ts';
import { Session } from '../talk.ts';
import { runningMcp } from './mcp.ts';
import type { CodeLook, KiroMemory, SandboxState } from '../../../shared/types.ts';

/** ワークフローを止める求めと、様子を聞く求めの答えを待つ長さ */
const FLOW_CALL_MS = 10_000;
/** 途中の指示を受け取ったという答えを待つ長さ */
const STEER_MS = 10_000;
/** 会話を短くまとめ終わるのを待つ長さ */
const PACK_MS = 180_000;
/** 裏で動くコマンドの出力を聞くか、止める時に待つ長さ */
const BACK_MS = 20_000;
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

/** Kiroが返したエラーを、画面に出す理由に直す */
export function failureOf(error: unknown): Fail {
  const message = asText(dig(error, 'message'));
  const all = `${message} ${JSON.stringify(dig(error, 'data') ?? '')}`;
  const detail = message.slice(0, 300);
  const trouble = troubleIn(all);
  if (trouble === 'limit') return new Fail('Kiroの利用上限に達した', detail);
  if (trouble === 'signin') return new Fail('Kiro CLIへのサインインが必要', detail);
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

const isSandbox = (v: unknown): v is SandboxState =>
  v === 'active' || v === 'disabled' || v === 'unavailable';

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

export class KiroLink extends Link {
  /** ワークフローの段の会話。Kiroが自分で始めるので、知らせが届いた時に覚える */
  readonly #steps = new Map<string, Session>();
  /** 会話を始めた返事と同時に届き、まだ渡す相手のいない、設定の知らせ */
  readonly #early = new Map<string, unknown>();
  /** 会話ごとの、コマンドの隔離の様子。会話を始めた返事より先に届くことがある */
  readonly #sandboxes = new Map<string, SandboxState>();
  /** ワークフローを有効にした会話の、様子が変わった時に呼ぶもの */
  #onStep: (() => void) | null = null;
  #next = 1;
  /** Kiroが、画像を受け取れると答えた */
  #pictures = false;
  override get steps(): Session[] {
    return [...this.#steps.values()];
  }

  async boot(): Promise<void> {
    const hooks = { hooks: { enabled: true, v2: true } };
    const r = await this.#call(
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
              ...(this.o.hooks ? hooks : {}),
            },
          },
        },
      },
      BOOT_MS,
    );
    this.#pictures = dig(r, 'agentCapabilities', 'promptCapabilities', 'image') === true;
  }

  /** 文と、受け取れるKiroには画像も */
  #blocks(text: string): Json[] {
    const pictures = this.#pictures ? (this.o.picturesIn?.(text) ?? []) : [];
    return [{ type: 'text', text }, ...pictures.map((p) => ({ type: 'image', ...p }))];
  }

  /** 裏で動くコマンド。autoMoveToBackgroundがオフの間は、利用者が裏に回したものだけになる */
  #extras(): Json {
    const autoMoveToBackground = this.o.backs === true;
    return {
      universalBackgroundTool: { enabled: true, autoMoveToBackground },
      codeIntelligence: { enabled: this.o.code === true },
    };
  }

  /** 会話を始める。ワークフローは、使うことを選んだ作業だけで有効にする */
  async open(
    cwd: string,
    onUpdate: OnUpdate,
    { flows = false, goals = false }: OpenWith = {},
  ): Promise<Session> {
    const settings = {
      workflows: { enabled: flows },
      goal: { enabled: goals },
      ...this.#extras(),
    };
    const meta = { kiro: { settings } };
    const r = await this.#call('session/new', { cwd, mcpServers: [], _meta: meta }, BOOT_MS);
    if (flows) this.#onStep = () => onUpdate('late');
    const session = new Session(this, asText(dig(r, 'sessionId')), onUpdate);
    this.sessions.set(session.id, session);
    // 知らせのほうが後に届いている
    session.agents = readAgents(dig(r, 'modes'));
    this.#setOptions(session, dig(r, 'configOptions'));
    this.#setOptions(session, this.#early.get(session.id));
    this.#early.clear();
    return session;
  }

  /** messageIdがあれば、そこまでの会話を写す。今までの会話を写した、別の会話を作る */
  override async fork(
    sessionId: string,
    cwd: string,
    onUpdate: OnUpdate,
    messageId = '',
  ): Promise<Session> {
    const kiro = messageId === '' ? {} : { messageId };
    const params = { sessionId, cwd, mcpServers: [], _meta: { kiro } };
    const r = await this.#call('session/fork', params, BOOT_MS);
    const id = asText(dig(r, 'sessionId'));
    if (id === '' || id === sessionId) throw new Fail('Kiroが、会話をコピーできませんでした');
    const session = new Session(this, id, onUpdate, true);
    this.sessions.set(id, session);
    this.#setOptions(session, dig(r, 'configOptions'));
    return session;
  }

  /** Kiroが知らせた設定を、会話に覚えさせる */
  #setOptions(session: Session, options: unknown): void {
    const offer = readOffer(options);
    if (offer === null) return;
    session.offer = offer;
    this.o.onOffer(offer);
  }

  /** 会話を進めるエージェントを切り替える。Kiroは、ない番号にも成功と答えるので、先に一覧で確かめる */
  override async become(sessionId: string, modeId: string): Promise<void> {
    await this.#call('session/set_mode', { sessionId, modeId }, BOOT_MS);
  }

  async choose(session: Session, configId: OptionId, value: string): Promise<void> {
    const params = { sessionId: session.id, configId, value };
    const r = await this.#call('session/set_config_option', params, BOOT_MS);
    this.#setOptions(session, dig(r, 'configOptions'));
  }

  async #call(method: string, params: Json, ms?: number): Promise<unknown> {
    const id = this.#next++;
    return await this.ask(
      id,
      { jsonrpc: '2.0', id, method, params },
      CALL_NAME[method] ?? method,
      ms,
    );
  }

  async prompt(sessionId: string, text: string): Promise<unknown> {
    return await this.#call('session/prompt', { sessionId, prompt: this.#blocks(text) });
  }
  cancel(sessionId: string): void {
    this.write({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
  }

  override async cancelFlow(workflowId: string): Promise<void> {
    await this.#call('_kiro/workflow/cancel', { workflowId }, FLOW_CALL_MS);
  }
  override async resumeFlow(workflowId: string): Promise<void> {
    await this.#call('_kiro/workflow/resume', { workflowId }, FLOW_CALL_MS);
  }
  override async inspectFlow(workflowId: string): Promise<unknown> {
    return await this.#call('_kiro/workflow/inspect', { workflowId }, FLOW_CALL_MS);
  }
  override sandboxOf(session: string): SandboxState | null {
    return this.#sandboxes.get(session) ?? null;
  }
  override async lookCode(sessionId: string): Promise<CodeLook> {
    const params = { sessionId, subcommand: 'status' };
    return codeIn(await this.#call('_kiro/codeIntelligence', params, BACK_MS));
  }
  override async memories(): Promise<KiroMemory[]> {
    return memoriesIn(await this.#call('_kiro/memory/list', {}, BACK_MS));
  }
  override async backOutput(sessionId: string, jobId: string): Promise<string> {
    const params = { sessionId, jobId, lines: OUT_LINES };
    return outputIn(await this.#call('_kiro/job/output', params, BACK_MS));
  }
  /** 止まったと確かめられたか */
  override async stopBack(sessionId: string, jobId: string): Promise<boolean> {
    const r = await this.#call('_kiro/job/cancel', { sessionId, jobId }, BACK_MS);
    const [one] = [...asList(dig(r, 'jobs')), ...asList(dig(r, 'results'))];
    return dig(one, 'confirmed') === true || dig(one, 'wasRunning') === false;
  }
  override async moveBack(sessionId: string, toolCallId: string): Promise<boolean> {
    const params = { sessionId, toolCallId };
    const r = await this.#call('_kiro/job/moveToBackground', params, BACK_MS);
    return asText(dig(r, 'jobId')) !== '';
  }
  /** 会話を今まとめる。まとめ終わるまで待つ */
  async compact(sessionId: string): Promise<boolean> {
    const r = await this.#call('_kiro/session/compact', { sessionId }, PACK_MS);
    return dig(r, 'success') === true;
  }
  /** 応答の途中の会話に、文を渡す。Kiroの公式の移行ガイドにある求め。対応の一覧には出てこないので、送って確かめる */
  async steer(sessionId: string, message: string): Promise<unknown> {
    return await this.#call('_session/steer', { sessionId, message }, STEER_MS);
  }
  /** 質問して止まっている段の会話に、返事を送る */
  override async replyStep(sessionId: string, text: string): Promise<void> {
    await this.#call('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
  }

  /** 作業の会話か、段の会話 */
  override sessionOf(id: string): Session | undefined {
    return this.sessions.get(id) ?? this.#steps.get(id);
  }

  #sessionOf(id: string): Session | undefined {
    const known = this.sessions.get(id) ?? this.#steps.get(id);
    const onStep = this.#onStep;
    if (known !== undefined || id === '' || onStep === null) return known;
    const step = new Session(this, id, onStep);
    this.#steps.set(id, step);
    return step;
  }

  protected receive(line: string): void {
    const m = parseJson(line);
    if (!isJson(m)) {
      this.o.trace.note(`← 読めない行 ${Buffer.byteLength(line)}B`);
      return;
    }
    this.o.trace.got(m, Buffer.byteLength(line));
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
      if (method === '')
        this.settle(
          m['id'],
          isJson(m['error']) ? { fail: failureOf(m['error']) } : { result: m['result'] },
        );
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
      this.o.onFlow(method.split('/').at(-1) ?? '', asJson(m['params']));
    }
    if (/(^|\/)session\/update$/.test(method)) {
      const id = asText(dig(m, 'params', 'sessionId'));
      const session = this.#sessionOf(id);
      const u = asJson(dig(m, 'params', 'update'));
      if (u['sessionUpdate'] === 'config_option_update') {
        if (session === undefined) this.#early.set(id, u['configOptions']);
        else this.#setOptions(session, u['configOptions']);
      }
      const old = session?.tool(asText(u['toolCallId']))?.['status'];
      const done = session?.update(u) ?? null;
      if (done === null) return;
      this.o.onDone(done);
      if (old !== 'completed' && session?.asked.has(asText(done['toolCallId'])) === false)
        this.o.onPassed(done);
    }
  }

  /** 番号のない誤り。Kiroは、求めを読めなかった時に、どれのことかを書けない。1つだけ待っていれば、それのこと */
  #lost(error: Json): void {
    const [only, ...others] = this.waiting.keys();
    if (only !== undefined && others.length === 0) this.settle(only, { fail: failureOf(error) });
  }

  async #request(id: unknown, method: string, params: Json): Promise<void> {
    if (method !== 'session/request_permission') {
      this.write({ jsonrpc: '2.0', id, error: { code: -32_601, message: 'Method not found' } });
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
        (await this.o.onAsk({ ...known, ...call }, from, asText(dig(by, 'agentName'))));
    } catch {
      // 判断の途中で失敗したら、許可しない
    } finally {
      session?.unpause(sub);
    }
    const outcome = chooseOption(params['options'], yes);
    this.write({ jsonrpc: '2.0', id, result: { outcome } });
  }
}
