// Kiro CLIとの会話（ACP）。MCPサーバーは渡さず、起動を見つけたらすぐ止める。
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

const BOOT_MS = Number(process.env['KM_BOOT_MS'] ?? 90_000);
const GRACE_MS = Number(process.env['KM_GRACE_MS'] ?? 5000);

type Child = ChildProcessByStdio<Writable, Readable, Readable>;

export interface AgentOptions {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  hooks: boolean;
  onAsk: (tool: Json) => Promise<boolean>;
  onFlow: (kind: string) => void;
  /** 道具の実行が終わった時 */
  onDone: (tool: Json) => void;
  onDead: (reason: Fail) => void;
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

export class Agent {
  readonly #o: AgentOptions;
  readonly #child: Child;
  readonly #waiting = new Map<unknown, Waiter>();
  readonly #sessions = new Map<string, Session>();
  #next = 1;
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
    child.stdin.on('error', () => undefined);
    child.stderr.resume();
    child.on('error', (e) => this.#die(new Fail('Kiroを起動できない', messageOf(e))));
    child.on('exit', (code) => this.#die(new Fail('Kiroが途中で終了した', `code=${code}`)));
    const reader = new LineReader();
    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of reader.push(chunk)) this.#receive(line);
    });
  }

  get dead(): boolean {
    return this.#dead !== null;
  }

  async boot(): Promise<void> {
    const hooks = { _meta: { kiro: { hooks: { enabled: true, v2: true } } } };
    await this.call(
      'initialize',
      {
        protocolVersion: 1,
        clientInfo: { name: 'kiro-manager', version: '2.0.0' },
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          ...(this.#o.hooks ? hooks : {}),
        },
      },
      BOOT_MS,
    );
  }

  /** 会話を始める。ワークフローは有効にしない */
  async open(cwd: string, onUpdate: (when: 'live' | 'late') => void): Promise<Session> {
    const r = await this.call('session/new', { cwd, mcpServers: [] }, BOOT_MS);
    const session = new Session(this, asText(dig(r, 'sessionId')), onUpdate);
    this.#sessions.set(session.id, session);
    return session;
  }

  send(message: Json): void {
    if (this.#child.stdin.writable) this.#child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  async call(method: string, params: Json, ms?: number): Promise<unknown> {
    if (this.#dead !== null) throw this.#dead;
    const id = this.#next++;
    return await new Promise((resolve, reject) => {
      const giveUp = (): void => {
        this.#waiting.delete(id);
        reject(new Fail('Kiroから応答がない', method));
      };
      const timer = ms === undefined ? undefined : setTimeout(giveUp, ms);
      this.#waiting.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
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
    if (!isJson(m)) return;
    const method = asText(m['method']);
    if (m['id'] !== undefined && m['id'] !== null) {
      if (method === '') this.#settle(m);
      else void this.#request(m['id'], method, asJson(m['params']));
      return;
    }
    const up = runningMcp(method, m['params']);
    if (up.length > 0) {
      this.#die(new Fail('MCPサーバーが起動したため、Kiroを停止した', up.join(', ')));
      killTree(this.#child.pid);
      return;
    }
    if (method.includes('_kiro/workflow/')) this.#o.onFlow(method.split('/').at(-1) ?? '');
    if (/(^|\/)session\/update$/.test(method)) {
      const session = this.#sessions.get(asText(dig(m, 'params', 'sessionId')));
      const done = session?.update(asJson(dig(m, 'params', 'update'))) ?? null;
      if (done !== null) this.#o.onDone(done);
    }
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
    const session = this.#sessions.get(asText(params['sessionId']));
    const call = asJson(params['toolCall']);
    const known = session?.tools.get(asText(call['toolCallId'])) ?? {};
    let yes = false;
    session?.pause();
    try {
      yes = await this.#o.onAsk({ ...known, ...call });
    } catch {
      // 判断の途中で失敗したら、許可しない
    } finally {
      session?.unpause();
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
    this.#die(new Fail('停止した'));
  }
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
  readonly #agent: Agent;
  readonly #onUpdate: (when: 'live' | 'late') => void;
  text = '';
  turn = false;
  last = 0;
  #asking = 0;

  constructor(agent: Agent, id: string, onUpdate: (when: 'live' | 'late') => void) {
    this.#agent = agent;
    this.id = id;
    this.#onUpdate = onUpdate;
  }

  get asking(): boolean {
    return this.#asking > 0;
  }

  pause(): void {
    this.#asking++;
  }

  unpause(): void {
    this.#asking--;
    this.last = Date.now();
  }

  /** 知らせを取り込む。道具の実行が終わった知らせなら、その道具を返す */
  update(u: Json): Json | null {
    // 読み直された昔の会話は、今の返答ではない
    if (dig(u, '_meta', 'kiro', 'replay') === true) return null;
    this.last = Date.now();
    let done: Json | null = null;
    const kind = u['sessionUpdate'];
    if (kind === 'agent_message_chunk') this.text += asText(dig(u, 'content', 'text'));
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      const id = asText(u['toolCallId']);
      const tool = { ...this.tools.get(id), ...u };
      this.tools.set(id, tool);
      if (u['status'] === 'completed') done = tool;
    }
    this.#onUpdate(this.turn ? 'live' : 'late');
    return done;
  }

  async prompt(text: string): Promise<Reply> {
    if (this.turn) throw new Fail('前の応答が続いている');
    this.text = '';
    this.tools.clear();
    this.turn = true;
    this.last = Date.now();
    try {
      const params = { sessionId: this.id, prompt: [{ type: 'text', text }] };
      const r = await this.#agent.call('session/prompt', params);
      const open = [...this.tools.values()].filter(
        (t) => t['status'] === 'in_progress' || t['status'] === 'pending',
      );
      return {
        cancelled: dig(r, 'stopReason') === 'cancelled',
        text: this.text,
        open: open.length,
      };
    } finally {
      this.turn = false;
    }
  }

  cancel(): void {
    this.#agent.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.id } });
  }
}
