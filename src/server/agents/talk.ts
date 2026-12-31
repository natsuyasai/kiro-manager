// ツールとの会話1つ分。どのツールの知らせも、同じ形（ACPの session/update）に直してから、ここに集める。
// `_meta.kiro` は、ACPにない分（使用量、応答の始まりと終わり、サブエージェントなど）を足す所。初めに対応したKiroの名前が付いている。
import { randomBytes } from 'node:crypto';
import type {
  CodeLook,
  ContextPart,
  CutShort,
  SandboxState,
  Thinking,
  Thought,
} from '../../shared/types.ts';
import { Fail } from '../common/errors.ts';
import { asList, asText, dig, isJson } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { Backs, jobIn } from './backs.ts';
import type { Agents, Offer, OptionId } from './offer.ts';
import { isLone, Subs } from './subs.ts';

/** 会話が、相手のツールに頼むこと。ツールごとのつなぎ（Link）が受け持つ */
export interface Host {
  prompt: (session: string, text: string) => Promise<unknown>;
  cancel: (session: string) => void;
  steer: (session: string, text: string) => Promise<unknown>;
  choose: (session: Session, id: OptionId, value: string) => Promise<void>;
  become: (session: string, modeId: string) => Promise<void>;
  compact: (session: string) => Promise<boolean>;
  sandboxOf: (session: string) => SandboxState | null;
  lookCode: (session: string) => Promise<CodeLook>;
  backOutput: (session: string, job: string) => Promise<string>;
  stopBack: (session: string, job: string) => Promise<boolean>;
  moveBack: (session: string, tool: string) => Promise<boolean>;
  cutShort: (why: CutShort) => void;
  woke: (text: string) => void;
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
  readonly #host: Host;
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
  /** このセッションの、API料金での目安（米ドル）。知らせないツールではnull */
  cost: number | null = null;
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

  constructor(host: Host, id: string, onUpdate: (when: 'live' | 'late') => void, side = false) {
    this.side = side;
    this.#host = host;
    this.id = id;
    this.#onUpdate = onUpdate;
  }

  get sandbox(): SandboxState | null {
    return this.#host.sandboxOf(this.id);
  }

  /** 裏で動くコマンドの知らせ */
  background(params: Json): void {
    this.backs.take(params, this.tools);
    this.#onUpdate(this.turn ? 'live' : 'late');
  }
  async lookCode(): Promise<CodeLook> {
    return await this.#host.lookCode(this.id);
  }
  async backOutput(id: string): Promise<string> {
    return await this.#host.backOutput(this.id, id);
  }
  async stopBack(id: string): Promise<boolean> {
    return await this.#host.stopBack(this.id, id);
  }
  async moveBack(toolCallId: string): Promise<boolean> {
    return await this.#host.moveBack(this.id, toolCallId);
  }

  /** 会話を今まとめる */
  async compact(): Promise<boolean> {
    return await this.#host.compact(this.id);
  }

  async become(modeId: string): Promise<void> {
    await this.#host.become(this.id, modeId);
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
      const r = await this.#host.steer(this.id, text);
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
        this.#host.woke(this.text.slice(this.#woke));
      this.#woke = null;
    }
    if (mark === 'cost') {
      const usd = dig(u, '_meta', 'kiro', 'usd');
      if (typeof usd === 'number' && Number.isFinite(usd) && usd >= 0) this.cost = usd;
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
      const r = await this.#host.prompt(this.id, text);
      const open = this.allTools().filter(
        (t) =>
          (t['status'] === 'in_progress' || t['status'] === 'pending') &&
          !isLone(asText(t['toolCallId'])),
      );
      const stop = dig(r, 'stopReason');
      if (isCutShort(stop) && !this.side) this.#host.cutShort(stop);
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
    await this.#host.choose(this, id, value);
  }

  cancel(): void {
    this.#host.cancel(this.id);
  }
}
