// 会話の中でKiroが任せたサブエージェント。親と同じセッションの番号で届く知らせから、中の分を分ける。
import type { SubTalk } from '../../shared/types.ts';
import { asText, dig } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { now } from '../common/values.ts';

const MAX_ASK = 1000;
/** 残す返事の長さ。長ければ、終わりのほうを残す */
const MAX_TEXT = 4000;
const MAX_ANSWER = 4000;
/** 残す操作の数。古いものから捨てる */
const MAX_TOOLS = 60;

/** 任せた相手1つ */
export interface Sub {
  /** 始まりの知らせの、操作の番号 */
  id: string;
  name: string;
  ask: string;
  text: string;
  tools: Map<string, Json>;
  /** 操作が始まった時の、返事の長さ */
  at: Map<string, number>;
  answer: string;
  /** 答えを待っている許可の数 */
  asking: number;
  started: string;
  ended: string;
  heard: string;
}

/** 知らせの相手。startなら、親の操作の1つとしても扱う */
export interface SubNews {
  sub: Sub;
  start: boolean;
  /** 始まりの知らせがないまま、中の知らせが届いた */
  lone: boolean;
}

const isTool = (u: Json): boolean =>
  u['sessionUpdate'] === 'tool_call' || u['sessionUpdate'] === 'tool_call_update';

/** 始まりの知らせが届かなかった相手の番号 */
const LONE = 'sub-';
export const isLone = (id: string): boolean => id.startsWith(LONE);

export class Subs {
  readonly #byTool = new Map<string, Sub>();
  /** 相手の番号から引く。失敗した時の知らせでは、番号が変わることがある */
  readonly #byId = new Map<string, Sub>();

  #new(id: string, name: string): Sub {
    const at = now();
    const sub: Sub = {
      id,
      name,
      ask: '',
      text: '',
      tools: new Map(),
      at: new Map(),
      answer: '',
      asking: 0,
      started: at,
      ended: '',
      heard: at,
    };
    this.#byTool.set(id, sub);
    return sub;
  }

  /** サブエージェントの知らせなら、その相手。親の知らせならnull */
  whose(u: Json): SubNews | null {
    const kiro = dig(u, '_meta', 'kiro');
    const id = asText(dig(kiro, 'agentSubtaskId'));
    const tool = isTool(u) ? asText(u['toolCallId']) : '';
    const known = this.#byTool.get(tool);
    if (known !== undefined || (tool !== '' && dig(kiro, 'kind') === 'agent-subtask')) {
      const sub = known ?? this.#new(tool, '');
      if (id !== '' && !this.#byId.has(id)) this.#byId.set(id, sub);
      this.#begin(sub, u);
      return { sub, start: true, lone: false };
    }
    if (id === '') return null;
    const old = this.#byId.get(id);
    const sub = old ?? this.#new(`${LONE}${id}`, '');
    this.#byId.set(id, sub);
    return { sub, start: false, lone: old === undefined };
  }

  #begin(sub: Sub, u: Json): void {
    const title = /^Sub-agent:\s*(.+)$/i.exec(asText(u['title']))?.[1] ?? '';
    sub.heard = now();
    sub.name = asText(dig(u, 'rawInput', 'name')) || sub.name || title;
    sub.ask = asText(dig(u, 'rawInput', 'prompt')).slice(0, MAX_ASK) || sub.ask;
    if (u['status'] !== 'completed' && u['status'] !== 'failed') return;
    sub.answer = asText(u['rawOutput']).trim() || sub.answer;
    if (sub.ended === '') sub.ended = now();
  }

  /** 中の知らせを取り込む。道具の実行が終わった知らせなら、その道具を返す */
  take(sub: Sub, u: Json): Json | null {
    sub.heard = now();
    if (u['sessionUpdate'] === 'agent_message_chunk') sub.text += asText(dig(u, 'content', 'text'));
    if (!isTool(u)) return null;
    const id = asText(u['toolCallId']);
    if (!sub.at.has(id)) sub.at.set(id, sub.text.length);
    const tool = { ...sub.tools.get(id), ...u };
    sub.tools.set(id, tool);
    return u['status'] === 'completed' ? tool : null;
  }

  get(id: string): Sub | undefined {
    return this.#byTool.get(id);
  }
  /** 相手の番号から引く */
  find(id: string): Sub | undefined {
    return this.#byId.get(id);
  }
  /** 中の操作 */
  tool(id: string): Json | undefined {
    return [...this.#byTool.values()].map((s) => s.tools.get(id)).find((t) => t !== undefined);
  }
  tools(): Json[] {
    return [...this.#byTool.values()].flatMap((s) => [...s.tools.values()]);
  }

  /** 終わった相手を忘れる。動いている相手の続きは、親の返事に混ぜないために覚えておく */
  clear(): void {
    for (const [id, s] of this.#byTool) if (s.ended !== '') this.#byTool.delete(id);
    for (const [id, s] of this.#byId) if (s.ended !== '') this.#byId.delete(id);
  }
}

/** 画面と記録に渡す形。同じ文を2回出さないように、返事の終わりにある答えは除く */
export function subTalk(
  sub: Sub,
  view: (id: string, tool: Json) => { id: string; title: string; status: string },
): SubTalk {
  const said = sub.text.trimEnd();
  const whole = sub.answer !== '' && said.endsWith(sub.answer);
  const text = whole ? said.slice(0, -sub.answer.length).trimEnd() : said;
  const from = Math.max(0, text.length - MAX_TEXT);
  const marks = [...sub.tools].slice(-MAX_TOOLS).map(([id, tool]) => ({
    pos: Math.max(0, Math.min(sub.at.get(id) ?? 0, text.length) - from),
    tool: view(id, tool),
  }));
  return {
    name: sub.name,
    ask: sub.ask,
    text: text.slice(from),
    marks,
    answer: sub.answer.slice(0, MAX_ANSWER),
    ...(from > 0 || sub.answer.length > MAX_ANSWER ? { cut: true } : {}),
    ...(sub.asking > 0 ? { asking: true } : {}),
    at: sub.started,
    ...(sub.ended === '' ? {} : { ended: sub.ended }),
  };
}
