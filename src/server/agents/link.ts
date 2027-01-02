// ツール1つとのつなぎの、共通の部分。プロセスの起動と終了、求めと答えの組み合わせ、会話の一覧を受け持つ。
// ツールごとの話し方は、これを継いだもの（kiro/acp.ts、claude/link.ts）が受け持つ。
import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import type { CodeLook, CutShort, KiroMemory, SandboxState } from '../../shared/types.ts';
import { Fail, fell, messageOf, silent, unable } from '../common/errors.ts';
import type { Json } from '../common/json.ts';
import { descendants, killTree, procs, same } from '../common/proc.ts';
import type { Proc } from '../common/proc.ts';
import { LineReader } from '../common/text.ts';
import type { Picture } from '../sessions/attached.ts';
import type { Offer, OptionId } from './offer.ts';
import type { Host, Session } from './talk.ts';
import type { Line } from './trace.ts';

export const BOOT_MS = Number(process.env['KM_BOOT_MS'] ?? 90_000);
const GRACE_MS = Number(process.env['KM_GRACE_MS'] ?? 5000);
/** 入力を閉じたツールが、自分で終わるのを待つ長さ */
const DEAF_MS = 1000;

const STOPPED = '停止した';

type Child = ChildProcessByStdio<Writable, Readable, Readable>;

/**
 * 許可の求め。sessionは、求めているセッションの番号。ワークフローの段は、自分の番号で求める。
 * subは、求めているサブエージェントの名前。親が求めた時は空
 */
export type OnAsk = (tool: Json, session: string, sub: string) => Promise<boolean>;

export interface LinkOptions {
  /** 画面に出す、ツールの短い名前 */
  name: string;
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  hooks: boolean;
  onAsk: OnAsk;
  /** 選べるモデルの一覧が届いた時 */
  onOffer: (offer: Offer) => void;
  /** 時間のかかるコマンドを、ツールの判断で裏で続けてよい */
  backs?: boolean;
  /** コードの索引を使う */
  code?: boolean;
  /** 応答の後に、ツールが自分から話し終えた時の、その文 */
  onWake?: (text: string) => void;
  /** 文に場所が書いてある画像。渡さなければ、文だけを送る */
  picturesIn?: (text: string) => Picture[];
  /** ワークフローの知らせ。段からの伝言は、kindがnotify */
  onFlow: (kind: string, params: Json) => void;
  /** 道具の実行が終わった時 */
  onDone: (tool: Json) => void;
  /** 許可を求めないまま、道具の実行が終わった時 */
  onPassed: (tool: Json) => void;
  /**
   * 許可した操作が、ツールのhooksに別の内容へ変えられて、実行された時。toolは、実行された内容。
   * unseenがtrueなら、実行の後の知らせが届く前に応答が終わり、変えられたかを比べられなかった時。toolは、許可した内容
   */
  onSwapped?: (tool: Json) => void;
  onDead: (reason: Fail) => void;
  /** 応答が、ツールの都合で途中で終わった時 */
  onCutShort: (why: CutShort) => void;
  /** やり取りの種類と時刻の記録 */
  trace: Line;
}

export type OnUpdate = (when: 'live' | 'late') => void;

export interface OpenWith {
  flows?: boolean;
  goals?: boolean;
}

interface Waiter {
  resolve: (result: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout | undefined;
}

export abstract class Link implements Host {
  protected readonly o: LinkOptions;
  readonly #child: Child;
  protected readonly waiting = new Map<unknown, Waiter>();
  protected readonly sessions = new Map<string, Session>();
  /** 最後に、会話の知らせか答えが届いた時刻 */
  heard = 0;
  /** ツールが、利用の制限を知らせた。応答が進んだら消す */
  limited = false;
  #dead: Fail | null = null;
  #stopping: Promise<void> | null = null;

  constructor(o: LinkOptions) {
    this.o = o;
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
    child.on('error', (e) => this.#die(new Fail(`${o.name}を起動できない`, messageOf(e))));
    child.on('exit', (code) => {
      o.trace.note(`終了 code=${code}`);
      // こちらから終わらせた時は、途中で終了したことにしない。自動で再開させてしまう
      const fallen = new Fail(fell(o.name), `終了コード ${code}`);
      this.#die(this.#stopping === null ? fallen : new Fail(STOPPED));
    });
    const reader = new LineReader();
    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of reader.push(chunk)) this.receive(line);
    });
  }

  /** ツールから届いた1行 */
  protected abstract receive(line: string): void;
  abstract boot(): Promise<void>;
  /** 会話を始める */
  abstract open(cwd: string, onUpdate: OnUpdate, use?: OpenWith): Promise<Session>;
  abstract prompt(session: string, text: string): Promise<unknown>;
  abstract cancel(session: string): void;
  abstract steer(session: string, text: string): Promise<unknown>;
  abstract choose(session: Session, id: OptionId, value: string): Promise<void>;
  abstract compact(session: string): Promise<boolean>;

  // ここから下は、できないツールもある。画面は、できることの一覧（shared/tools.ts）を見て、できない操作を出さない

  protected cannot(): Fail {
    return new Fail(unable(this.o.name));
  }
  async fork(_session: string, _cwd: string, _onUpdate: OnUpdate, _at = ''): Promise<Session> {
    return await Promise.reject(this.cannot());
  }
  async become(_session: string, _modeId: string): Promise<void> {
    await Promise.reject(this.cannot());
  }
  async cancelFlow(_run: string): Promise<void> {
    await Promise.reject(this.cannot());
  }
  async resumeFlow(_run: string): Promise<void> {
    await Promise.reject(this.cannot());
  }
  async inspectFlow(_run: string): Promise<unknown> {
    return await Promise.reject(this.cannot());
  }
  /** 質問して止まっている段の会話に、返事を送る */
  async replyStep(_session: string, _text: string): Promise<void> {
    await Promise.reject(this.cannot());
  }
  async lookCode(_session: string): Promise<CodeLook> {
    return await Promise.reject(this.cannot());
  }
  async memories(): Promise<KiroMemory[]> {
    return await Promise.reject(this.cannot());
  }
  async backOutput(_session: string, _job: string): Promise<string> {
    return await Promise.reject(this.cannot());
  }
  async stopBack(_session: string, _job: string): Promise<boolean> {
    return await Promise.reject(this.cannot());
  }
  async moveBack(_session: string, _tool: string): Promise<boolean> {
    return await Promise.reject(this.cannot());
  }
  sandboxOf(_session: string): SandboxState | null {
    return null;
  }
  /** ワークフローの段の会話 */
  get steps(): Session[] {
    return [];
  }

  sessionOf(id: string): Session | undefined {
    return this.sessions.get(id);
  }
  cutShort(why: CutShort): void {
    this.o.onCutShort(why);
  }
  woke(text: string): void {
    this.o.onWake?.(text);
  }

  /** もう話しかけられない。終わったか、終わらせている途中 */
  get leaving(): boolean {
    return this.#dead !== null || this.#stopping !== null;
  }
  get dead(): boolean {
    return this.#dead !== null;
  }
  /** 終わった理由 */
  get reason(): Fail | null {
    return this.#dead;
  }

  protected write(message: Json): void {
    const line = `${JSON.stringify(message)}\n`;
    this.o.trace.sent(message, Buffer.byteLength(line));
    if (this.#child.stdin.writable) this.#child.stdin.write(line);
    else this.#deaf();
  }

  /** 動いているのに、文を受け取らない。待っても答えは来ないので、終わったものとして扱う */
  #deaf(): void {
    if (this.#dead !== null || this.#stopping !== null) return;
    this.o.trace.note(`${this.o.name}が文を受け取らない`);
    setTimeout(() => {
      if (this.#dead !== null || this.#stopping !== null) return;
      this.abort(new Fail(fell(this.o.name), '文を受け取らなくなりました'));
    }, DEAF_MS);
  }

  /** 求めを送り、同じ番号の答えを待つ。whatは、答えがなかった時に画面に出す名前 */
  protected async ask(id: unknown, message: Json, what: string, ms?: number): Promise<unknown> {
    if (this.#dead !== null) throw this.#dead;
    return await new Promise((resolve, reject) => {
      const giveUp = (): void => {
        this.waiting.delete(id);
        this.o.trace.note(`待つのをやめた #${String(id)}`);
        const waited = `${what}で、${Math.round((ms ?? 0) / 1000)}秒待ちました`;
        reject(new Fail(silent(this.o.name), waited));
      };
      const timer = ms === undefined ? undefined : setTimeout(giveUp, ms);
      this.waiting.set(id, { resolve, reject, timer });
      this.write(message);
    });
  }

  /** 届いた答えを、待っている求めに渡す */
  protected settle(id: unknown, answer: { result: unknown } | { fail: Fail }): void {
    const w = this.waiting.get(id);
    if (w === undefined) return;
    this.waiting.delete(id);
    clearTimeout(w.timer);
    if ('fail' in answer) w.reject(answer.fail);
    else w.resolve(answer.result);
  }

  /** 続けられない時に、理由を付けて、生まれたものごとすぐに止める */
  abort(reason: Fail): void {
    this.#die(reason);
    killTree(this.#child.pid);
  }

  #die(reason: Fail): void {
    if (this.#dead !== null) return;
    this.#dead = reason;
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(reason);
    }
    this.waiting.clear();
    this.o.onDead(reason);
  }

  /** このツールと、そこから生まれたもの */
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
