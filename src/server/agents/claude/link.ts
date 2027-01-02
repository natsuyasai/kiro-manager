// Claude Codeとの会話（stream-json）。届いた知らせを共通の形に直して、会話（talk.ts）に渡す。
// 道具を使う前には必ずこのアプリに聞かせ、聞けない版では始めない。
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { Fail } from '../../common/errors.ts';
import { asJson, asList, asText, dig, isJson, parseJson } from '../../common/json.ts';
import type { Json } from '../../common/json.ts';
import type { ModelItem } from '../../../shared/types.ts';
import { BOOT_MS, Link } from '../link.ts';
import type { LinkOptions, OnUpdate } from '../link.ts';
import type { OptionId } from '../offer.ts';
import { Session } from '../talk.ts';
import {
  failureOf,
  guarded,
  handedBack,
  agentsIn,
  breakdownIn,
  isDelegate,
  modelsIn,
  OWN,
  resultText,
  stopOf,
  toolOf,
} from './translate.ts';

const CALL_MS = 10_000;
/** 答えるまで待つ。1日を超えたら、許可しない */
const ASK_SECONDS = 86_400;
const REFUSED = '管理アプリが、この操作を許可しませんでした。';
const CALL_NAME: Record<string, string> = {
  initialize: 'Claude Codeの起動',
  set_model: 'モデルの指定',
  apply_flag_settings: 'エフォートかエージェントの指定',
};
/** 項目の順を問わず、同じ内容か */
const plain = (x: unknown): unknown =>
  Array.isArray(x)
    ? x.map(plain)
    : isJson(x)
      ? Object.fromEntries(
          Object.keys(x)
            .toSorted()
            .map((k) => [k, plain(x[k])]),
        )
      : x;
const same = (a: Json, b: Json): boolean => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

// 止まった会話は終えてある。選び直さなくても、再開すれば、選んだエージェントで始まる
const ONCE =
  'そのまま再開してください。選んだエージェントで、記録を引き継いだ新しいセッションを始めます。Claude Codeでは、会話の途中でエージェントを変えられません';

/** 許可の求め1回分。同じ操作について、2度聞かれることがある */
interface Asked {
  answer: Promise<boolean>;
  /** 判断した時の内容 */
  input: Json;
}

export class ClaudeLink extends Link {
  readonly #id: string;
  #session: Session | null = null;
  #models: (ModelItem & { real: string })[] = [];
  /** 会話を進めるエージェントにできるもの。Claude Codeが、フォルダと利用者の設定から読んだ名前 */
  #agents: string[] = [];
  /** 文を1度でも渡した。その後は、エージェントを変えても、初めの指示が残る */
  #begun = false;
  /** 指定したもの。指定していなければ、利用者の設定 */
  #model = OWN;
  #effort = '';
  /** 利用者の設定で、実際に使っているモデル */
  #real = '';
  /** 今の応答の番号 */
  #turn = '';
  /** 渡した途中の指示のうち、まだ読まれていないもの */
  readonly #unread = new Set<string>();
  /** 読まれる前に取り下げた指示と、その時の応答。行き違いで、応答の後に読み始めることがある */
  readonly #dropped = new Map<string, string>();
  /** 取り下げたのに、応答の後で読み始めた指示の応答。だれも待っていないので、終わるまで受け取らない */
  #stray = false;
  /** 今の応答を止めるよう求めた。終わるまで、途中の指示は受け取らない */
  #cutting = false;
  /** 途中の文を、もう受け取っている返事の番号 */
  readonly #streamed = new Set<string>();
  readonly #asked = new Map<string, Asked>();
  /** 許可した操作の、道具の名前と、許可した時の内容。実行の後の知らせが届いたら、消す */
  readonly #allowed = new Map<string, { name: string; input: Json }>();
  /** 任せた相手の番号から、任せた操作の番号を引く */
  readonly #subs = new Map<string, string>();
  /** 操作ごとの、任せた相手。親の操作なら空 */
  readonly #owners = new Map<string, string>();
  #cwd: string;
  #trouble = '';
  #calls = 0;

  constructor(o: LinkOptions, id: string) {
    super(o);
    this.#id = id;
    this.#cwd = o.cwd;
  }

  async boot(): Promise<void> {
    const hook = {
      matcher: null,
      hookCallbackIds: ['pre'],
      timeout: ASK_SECONDS,
      onFailure: 'block',
    };
    // 実行の後にも受け取る。hooksが、許可した後で内容を変えていないかを見る
    const after = [{ matcher: null, hookCallbackIds: ['post'] }];
    const hooks = { PreToolUse: [hook], PostToolUse: after, PostToolUseFailure: after };
    const r = await this.#call(
      { subtype: 'initialize', hooks, forwardSubagentText: true },
      BOOT_MS,
    );
    if (!guarded(r))
      throw new Fail(
        'このClaude Codeでは、操作の前の確認ができない',
        'Claude Codeを新しい版に更新してから、再開してください',
      );
    this.#models = modelsIn(dig(r, 'models'));
    this.#agents = agentsIn(dig(r, 'agents'));
  }

  async open(_cwd: string, onUpdate: OnUpdate): Promise<Session> {
    const session = new Session(this, this.#id, onUpdate);
    this.#session = session;
    this.sessions.set(session.id, session);
    // 標準は、何も指定しないこと
    session.agents = { first: '', ids: this.#agents };
    this.#offer();
    // ほかのツールと同じ形にそろえる
    return await Promise.resolve(session);
  }

  /** 今のモデルと、選べるものを、会話に覚えさせる */
  #offer(): void {
    const items = this.#models.map(({ id, name, rate, levels, standard }): ModelItem => ({
      id,
      name,
      rate,
      levels,
      standard,
    }));
    const now = this.#models.find((m) => m.id === this.#model);
    if (this.#session !== null)
      this.#session.offer = {
        model: this.#model,
        items: items.map((m) => (m.id === OWN ? { ...m, name: this.#ownName() } : m)),
        effort: this.#effort,
        // 空は、指定をやめること
        levels: ['', ...(now?.levels ?? [])],
      };
    const chosen = items.filter((m) => m.id !== OWN);
    if (chosen.length > 0)
      this.o.onOffer({ model: this.#model, items: chosen, effort: this.#effort, levels: [] });
  }

  #ownName(): string {
    const real = this.#real || (this.#models.find((m) => m.id === OWN)?.real ?? '');
    return this.#models.find((m) => m.id !== OWN && m.real === real)?.name ?? (real || OWN);
  }

  async #call(request: Json, ms = CALL_MS): Promise<unknown> {
    const id = `r${++this.#calls}`;
    const what = CALL_NAME[asText(request['subtype'])] ?? asText(request['subtype']);
    return await this.ask(id, { type: 'control_request', request_id: id, request }, what, ms);
  }

  #user(uuid: string, content: unknown): Json {
    const message = { role: 'user', content };
    return { type: 'user', message, parent_tool_use_id: null, session_id: '', uuid };
  }

  async prompt(_session: string, text: string): Promise<unknown> {
    // 初めが「/」の文は、Claude Codeのコマンドとして動いてしまう
    const plain = text.startsWith('/') ? ` ${text}` : text;
    const pictures = this.o.picturesIn?.(text) ?? [];
    const content = [
      { type: 'text', text: plain },
      ...pictures.map(({ mimeType, data }) => ({
        type: 'image',
        source: { type: 'base64', media_type: mimeType, data },
      })),
    ];
    const r = await this.#turnOf(content);
    void this.#look();
    return r;
  }

  /**
   * 会話を進めるエージェントを決める。初めの文を渡す前だけ。
   * 後から変えると、モデルだけが変わり、初めのエージェントの指示が残る（本物で確かめた）
   */
  override async become(_session: string, agent: string): Promise<void> {
    if (this.#begun) throw new Fail('エージェントを、会話の途中で変えようとした', ONCE);
    await this.#call(
      { subtype: 'apply_flag_settings', settings: { agent: agent === '' ? null : agent } },
      BOOT_MS,
    );
  }

  async #turnOf(content: unknown): Promise<unknown> {
    this.#begun = true;
    const id = randomUUID();
    this.#turn = id;
    this.#trouble = '';
    try {
      return await this.ask(id, this.#user(id, content), '応答');
    } finally {
      this.#turn = '';
      this.#cutting = false;
      this.#asked.clear();
      this.#unseen();
      this.#streamed.clear();
    }
  }

  cancel(): void {
    // まだ読まれていない指示は、このアプリが渡し直す。残すと、止めた後に続けて動き出す
    for (const uuid of this.#unread) {
      this.#dropped.set(uuid, this.#turn);
      this.#call({ subtype: 'cancel_async_message', message_uuid: uuid }).catch(() => undefined);
    }
    this.#unread.clear();
    this.#cutting = true;
    this.#call({ subtype: 'interrupt' }).catch(() => undefined);
  }

  async steer(_session: string, text: string): Promise<unknown> {
    // 止める求めの後に送った指示は、Claude Codeが止まった後に届き、だれも待っていない応答として動き出す
    if (this.#turn === '' || this.#cutting) return await Promise.resolve({ queued: false });
    const uuid = randomUUID();
    this.#unread.add(uuid);
    this.write(this.#user(uuid, text));
    return { queued: true, messageId: uuid };
  }

  async choose(_session: Session, id: OptionId, value: string): Promise<void> {
    if (id === 'model') {
      await this.#call({ subtype: 'set_model', model: value }, BOOT_MS);
      this.#model = value;
    } else {
      const effortLevel = value === '' ? null : value;
      await this.#call({ subtype: 'apply_flag_settings', settings: { effortLevel } }, BOOT_MS);
      this.#effort = value;
    }
    this.#offer();
  }

  /** 会話を今まとめる。まとめた知らせが届いたか */
  async compact(): Promise<boolean> {
    const before = this.#session?.compacted ?? 0;
    await this.#turnOf('/compact');
    void this.#look();
    return (this.#session?.compacted ?? 0) > before;
  }

  /** 応答の後に、コンテキスト使用量を聞く。分からなくても、作業は続ける */
  async #look(): Promise<void> {
    const r = await this.#call({ subtype: 'get_context_usage' }).catch(() => null);
    const usagePercentage = dig(r, 'percentage');
    if (typeof usagePercentage === 'number')
      this.#info({ kind: 'context_usage', usagePercentage, breakdown: breakdownIn(r) });
  }

  #info(kiro: Json): void {
    this.#give({ sessionUpdate: 'session_info_update' }, '', kiro);
  }

  /** 会話に渡す。ownerは、任せた相手の操作の番号 */
  #give(u: Json, owner = '', kiro: Json = {}): void {
    const by = owner === '' ? {} : { agentSubtaskId: owner };
    const meta = { ...asJson(dig(u, '_meta', 'kiro')), ...by, ...kiro };
    const done = this.#session?.update({ ...u, _meta: { kiro: meta } }) ?? null;
    if (done !== null) this.o.onDone(done);
  }

  #say(kind: 'agent_message_chunk' | 'agent_thought_chunk', text: string, owner: string): void {
    if (text !== '') this.#give({ sessionUpdate: kind, content: { type: 'text', text } }, owner);
  }

  /** 前の文と、次の文の間を空ける */
  #gap(owner: string): void {
    const text =
      owner === '' ? (this.#session?.text ?? '') : (this.#session?.subs.get(owner)?.text ?? '');
    if (text !== '' && !text.endsWith('\n')) this.#say('agent_message_chunk', '\n\n', owner);
  }

  protected receive(line: string): void {
    const m = parseJson(line);
    if (!isJson(m)) {
      this.o.trace.note(`← 読めない行 ${Buffer.byteLength(line)}B`);
      return;
    }
    const type = asText(m['type']);
    const inner = type === 'control_request' ? asText(dig(m, 'request', 'subtype')) : '';
    this.o.trace.took(
      [type, asText(m['subtype']), asText(dig(m, 'event', 'type')), inner],
      Buffer.byteLength(line),
    );
    this.heard = Date.now();
    if (type === 'control_response') this.#answered(asJson(m['response']));
    if (type === 'control_request')
      void this.#requested(asText(m['request_id']), asJson(m['request']));
    if (type === 'command_lifecycle' && m['state'] === 'started')
      this.#read(asText(m['command_uuid']));
    if (this.#stray && ['stream_event', 'assistant', 'user', 'result'].includes(type)) {
      if (type === 'result') this.#stray = false;
      return;
    }
    if (type === 'stream_event') this.#streams(asJson(m['event']), asText(m['parent_tool_use_id']));
    if (type === 'assistant') this.#assistant(m);
    if (type === 'user') this.#results(m);
    if (type === 'system') this.#system(m);
    if (type === 'rate_limit_event')
      this.limited = dig(m, 'rate_limit_info', 'status') === 'rejected';
    if (type === 'result') this.#over(m);
  }

  #answered(r: Json): void {
    const id = r['request_id'];
    if (r['subtype'] === 'success') this.settle(id, { result: r['response'] });
    else this.settle(id, { fail: failureOf('', asText(r['error'])) });
  }

  #read(uuid: string): void {
    if (this.#unread.delete(uuid)) this.#info({ kind: 'steering_injected', messageId: uuid });
    const turn = this.#dropped.get(uuid);
    this.#dropped.delete(uuid);
    // その応答の途中で読んだのなら、行き違いではない
    if (turn !== undefined && turn !== this.#turn) this.#stray = true;
  }

  #system(m: Json): void {
    const kind = m['subtype'];
    if (kind === 'init') {
      this.#real = asText(m['model']);
      this.#offer();
      const up = asList(m['mcp_servers']).map((s) => asText(dig(s, 'name')));
      if (up.length > 0) {
        const what = `このアプリはMCPを使いません。次の登録を無効にしてから、再開してください: ${up.join('、')}`;
        this.abort(new Fail('MCPサーバーが起動したため、Claude Codeを停止した', what));
      }
    }
    if (kind === 'task_started') this.#subs.set(asText(m['task_id']), asText(m['tool_use_id']));
    if (kind === 'compact_boundary')
      this.#give({
        sessionUpdate: 'compaction_update',
        status: 'completed',
        compactionId: asText(m['uuid']),
      });
  }

  /** 親の返事は、書きかけのうちから届く */
  #streams(e: Json, owner: string): void {
    const type = e['type'];
    if (type === 'message_start') this.#streamed.add(asText(dig(e, 'message', 'id')));
    if (type === 'content_block_start' && dig(e, 'content_block', 'type') === 'text')
      this.#gap(owner);
    if (type !== 'content_block_delta') return;
    this.limited = false;
    this.#say('agent_message_chunk', asText(dig(e, 'delta', 'text')), owner);
    this.#say('agent_thought_chunk', asText(dig(e, 'delta', 'thinking')), owner);
  }

  #assistant(m: Json): void {
    const owner = asText(m['parent_tool_use_id']);
    const trouble = asText(m['error']);
    if (trouble !== '') this.#trouble = trouble;
    const seen = this.#streamed.has(asText(dig(m, 'message', 'id')));
    for (const c of asList(dig(m, 'message', 'content')).map(asJson)) {
      if (c['type'] === 'tool_use')
        this.#begin(asText(c['id']), asText(c['name']), asJson(c['input']), owner);
      if (seen) continue;
      if (c['type'] === 'text') {
        this.#gap(owner);
        this.#say('agent_message_chunk', asText(c['text']), owner);
      }
      if (c['type'] === 'thinking') this.#say('agent_thought_chunk', asText(c['thinking']), owner);
    }
  }

  /** 操作の始まり。返事と許可の求めの、先に届いたほうで始める */
  #begin(id: string, name: string, input: Json, owner: string): void {
    if (this.#owners.has(id) || id === '') return;
    this.#owners.set(id, owner);
    const start = { sessionUpdate: 'tool_call', toolCallId: id, status: 'pending' };
    if (isDelegate(name)) {
      const type = asText(input['subagent_type']);
      const who = asText(input['description']) || type;
      const rawInput = { name: who, prompt: asText(input['prompt']) };
      this.#give({ ...start, title: `Sub-agent: ${who}`, kind: 'other', rawInput }, '', {
        kind: 'agent-subtask',
        agentSubtaskId: id,
      });
      return;
    }
    const where = { root: this.o.cwd, cwd: this.#cwd, exists: fs.existsSync };
    this.#give({ ...start, ...toolOf(name, input, where) }, owner);
  }

  #results(m: Json): void {
    for (const c of asList(dig(m, 'message', 'content')).map(asJson)) {
      if (c['type'] !== 'tool_result') continue;
      const id = asText(c['tool_use_id']);
      const owner = this.#owners.get(id);
      if (owner === undefined) continue;
      this.#owners.delete(id);
      const status = c['is_error'] === true ? 'failed' : 'completed';
      const end = { sessionUpdate: 'tool_call_update', toolCallId: id, status };
      if (this.#session?.subs.get(id) !== undefined)
        this.#give({ ...end, rawOutput: handedBack(m, c['content']) }, '', {
          kind: 'agent-subtask',
          agentSubtaskId: id,
        });
      else this.#give({ ...end, rawOutput: resultText(c['content']) }, owner);
    }
  }

  async #requested(id: string, r: Json): Promise<void> {
    const kind = r['subtype'];
    const reply = (response: Json): void =>
      this.write({ type: 'control_response', response: { request_id: id, ...response } });
    if (kind === 'hook_callback' && r['callback_id'] === 'post') {
      this.#ran(asJson(r['input']));
      reply({ subtype: 'success', response: {} });
      return;
    }
    if (kind === 'hook_callback') {
      const input = asJson(r['input']);
      const yes = await this.#may(
        asText(input['tool_use_id']) || asText(r['tool_use_id']),
        asText(input['tool_name']),
        asJson(input['tool_input']),
        asText(input['agent_id']),
        asText(input['cwd']),
      );
      const hookSpecificOutput = {
        hookEventName: 'PreToolUse',
        permissionDecision: yes ? 'allow' : 'deny',
        permissionDecisionReason: yes ? '' : REFUSED,
      };
      reply({ subtype: 'success', response: { hookSpecificOutput } });
      return;
    }
    if (kind === 'can_use_tool') {
      const input = asJson(r['input']);
      const yes = await this.#may(
        asText(r['tool_use_id']),
        asText(r['tool_name']),
        input,
        asText(r['agent_id']),
        '',
      );
      const response = yes
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: REFUSED };
      reply({ subtype: 'success', response });
      return;
    }
    reply({ subtype: 'error', error: 'unsupported' });
  }

  /** この操作を通してよいか。同じ操作は、1度だけ聞く */
  async #may(id: string, name: string, input: Json, agent: string, cwd: string): Promise<boolean> {
    // どの操作のことか分からない求めと、応答の外の求めは、通さない
    if (id === '' || name === '' || this.#turn === '' || this.#stray) return false;
    const old = this.#asked.get(id);
    // 2度目が、hooksに変えられた別の内容なら、初めの答えは使わない。その内容で判断し直す
    if (old !== undefined && same(old.input, input)) return await old.answer;
    if (cwd !== '') this.#cwd = cwd;
    const answer = this.#decide(id, name, input, agent);
    this.#asked.set(id, { answer, input });
    return await answer;
  }

  /**
   * 応答が終わっても、実行の後の知らせが届いていない操作。止めた時や、Claude Codeが終了した時。
   * hooksが内容を変えたかは、その知らせでしか分からない。hooksを使う会話では、比べられなかったと知らせる
   */
  #unseen(): void {
    const where = { root: this.o.cwd, cwd: this.#cwd, exists: fs.existsSync };
    if (this.o.hooks)
      for (const [id, { name, input }] of this.#allowed)
        this.o.onSwapped?.({ toolCallId: id, ...toolOf(name, input, where), unseen: true });
    this.#allowed.clear();
  }

  /** 実行された内容が、許可した内容と違えば、知らせる */
  #ran(input: Json): void {
    const id = asText(input['tool_use_id']);
    const allowed = this.#allowed.get(id)?.input;
    this.#allowed.delete(id);
    const real = asJson(input['tool_input']);
    if (allowed === undefined || same(allowed, real)) return;
    const where = { root: this.o.cwd, cwd: this.#cwd, exists: fs.existsSync };
    this.o.onSwapped?.({ toolCallId: id, ...toolOf(asText(input['tool_name']), real, where) });
  }

  async #decide(id: string, name: string, input: Json, agent: string): Promise<boolean> {
    const session = this.#session;
    if (session === null) return false;
    const owner = agent === '' ? '' : (this.#subs.get(agent) ?? agent);
    this.#begin(id, name, input, owner);
    session.asked.add(id);
    // 任せるだけでは何も変わらない。任せた相手の操作は、1つずつここに届く
    let yes = isDelegate(name);
    if (!yes) {
      session.pause(owner);
      try {
        const where = { root: this.o.cwd, cwd: this.#cwd, exists: fs.existsSync };
        const tool = { toolCallId: id, ...toolOf(name, input, where) };
        yes = await this.o.onAsk(tool, session.id, session.subs.find(owner)?.name ?? '');
      } catch {
        // 判断の途中で失敗したら、許可しない
      } finally {
        session.unpause(owner);
      }
    }
    if (yes && !isDelegate(name)) this.#allowed.set(id, { name, input });
    // 変えられた内容で聞き直されて、断った。初めに許可した内容も、実行されない
    if (!yes) this.#allowed.delete(id);
    if (yes && this.#owners.has(id)) {
      const u = { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'in_progress' };
      if (isDelegate(name)) this.#give(u, '', { kind: 'agent-subtask', agentSubtaskId: id });
      else this.#give(u, owner);
    }
    return yes;
  }

  #over(m: Json): void {
    const usd = m['total_cost_usd'];
    if (typeof usd === 'number') this.#info({ kind: 'cost', usd });
    const cancelled = stopOf(m) === 'cancelled';
    // 読まれないまま残った指示は、Claude Codeが続けて読む。その応答が終わるまでを、1つの応答とする
    if (this.#unread.size > 0 && !cancelled && m['is_error'] !== true) return;
    this.#unread.clear();
    const turn = this.#turn;
    // 続けて届いた知らせを、終わった応答のものにしない
    this.#turn = '';
    if (m['is_error'] === true && !cancelled) {
      const why = asText(m['result']) || asList(m['errors']).map(asText).join(' ');
      this.settle(turn, { fail: failureOf(this.#trouble, why) });
      return;
    }
    this.settle(turn, { result: { stopReason: stopOf(m) } });
  }
}
