// 1つの応答で、Kiroが書いた文と、その途中にあった操作と指示。会話の記録に残す形にする。
import type { Mark, Thought, ToolView } from '../../shared/types.ts';
import { commandOf } from '../approvals/policy.ts';
import { asText } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import type { Session } from './talk.ts';
import { subTalk } from './subs.ts';
import type { Sub } from './subs.ts';

const MAX_TITLE = 200;
/** 1つの応答に残す、操作と指示の数。古いものから捨てる */
const MAX_MARKS = 300;

export interface Spoken {
  raw: string;
  marks: Mark[];
  /** 考えた内容。返事とは別に扱う */
  thought?: Thought | undefined;
}

/** subは、この操作で任せたサブエージェント */
export function toolView(id: string, tool: Json, sub?: Sub): ToolView {
  if (sub !== undefined) {
    const title = `サブエージェント「${sub.name === '' ? '名前なし' : sub.name}」`;
    const status = asText(tool['status']);
    return { id, title: title.slice(0, MAX_TITLE), status, sub: subTalk(sub, toolView) };
  }
  const command = tool['kind'] === 'execute' ? commandOf(tool) : null;
  const title = command ?? asText(tool['title']);
  return { id, title: title.slice(0, MAX_TITLE), status: asText(tool['status']) };
}

/** fromより後の分だけを取り出す */
export function spoken(session: Session, from = 0): Spoken {
  const marks = session.events.flatMap((e): Mark[] => {
    const pos = e.pos - from;
    if (pos < 0) return [];
    return [
      'note' in e
        ? { pos, note: e.note }
        : {
            pos,
            tool: toolView(e.tool, session.tools.get(e.tool) ?? {}, session.subs.get(e.tool)),
          },
    ];
  });
  const said = { raw: session.text.slice(from), marks: marks.slice(-MAX_MARKS) };
  const thought = session.thoughtFrom(from);
  return thought === undefined ? said : { ...said, thought };
}

/** 任せたサブエージェントの分だけ。会話に操作を出さない、メインセッションの返事に添える */
export const subsOnly = (marks: readonly Mark[]): Mark[] =>
  marks.filter((m) => 'tool' in m && m.tool.sub !== undefined);

/** いくつかの応答を、1つの記録につなぐ。何もなかった応答は飛ばす */
export function joined(parts: readonly Spoken[], between: string): Spoken {
  let raw = '';
  const marks: Mark[] = [];
  const thoughts = parts.flatMap((p) => p.thought ?? []);
  const [first] = thoughts;
  for (const p of parts) {
    if (p.raw.trim() === '' && p.marks.length === 0) continue;
    if (raw !== '') raw += between;
    marks.push(...p.marks.map((m) => ({ ...m, pos: m.pos + raw.length })));
    raw += p.raw;
  }
  const said = { raw, marks: marks.slice(-MAX_MARKS) };
  if (first === undefined) return said;
  const text = thoughts.map((t) => t.text).join('\n\n');
  return { ...said, thought: { id: first.id, text, cut: thoughts.some((t) => t.cut) } };
}

/** 長い返事の、終わりのほうだけを残す。行の途中では切らない */
export function clipped({ raw, marks }: Spoken, max: number): Spoken {
  if (raw.length <= max) return { raw, marks };
  const line = raw.indexOf('\n', raw.length - max);
  const from = line === -1 ? raw.length - max : line + 1;
  return {
    raw: raw.slice(from),
    marks: marks.filter((m) => m.pos >= from).map((m) => ({ ...m, pos: m.pos - from })),
  };
}
