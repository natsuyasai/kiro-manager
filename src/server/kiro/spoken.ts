// 1つの応答で、Kiroが書いた文と、その途中にあった操作と指示。会話の記録に残す形にする。
import type { Mark, ToolView } from '../../shared/types.ts';
import { commandOf } from '../approvals/policy.ts';
import { asText } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import type { Session } from './acp.ts';

const MAX_TITLE = 200;
/** 1つの応答に残す、操作と指示の数。古いものから捨てる */
const MAX_MARKS = 300;

export interface Spoken {
  raw: string;
  marks: Mark[];
}

export function toolView(id: string, tool: Json): ToolView {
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
        : { pos, tool: toolView(e.tool, session.tools.get(e.tool) ?? {}) },
    ];
  });
  return { raw: session.text.slice(from), marks: marks.slice(-MAX_MARKS) };
}

/** いくつかの応答を、1つの記録につなぐ。何もなかった応答は飛ばす */
export function joined(parts: readonly Spoken[], between: string): Spoken {
  let raw = '';
  const marks: Mark[] = [];
  for (const p of parts) {
    if (p.raw.trim() === '' && p.marks.length === 0) continue;
    if (raw !== '') raw += between;
    marks.push(...p.marks.map((m) => ({ ...m, pos: m.pos + raw.length })));
    raw += p.raw;
  }
  return { raw, marks: marks.slice(-MAX_MARKS) };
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
