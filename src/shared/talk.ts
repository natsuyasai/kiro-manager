// 詳細に出す、作業のセッションとの会話。返事、操作、送った指示を、起きた順の1本にする。
import { withoutBlocks, withoutHalf } from './replies.ts';
import { isSub } from './subs.ts';
import type { SubTool } from './subs.ts';
import type { Mark, Message, Part, TaskView, Thinking, ToolView } from './types.ts';

export type Entry =
  /** Kiroの返事。操作や指示があれば、そこで分ける */
  | { kind: 'text'; id: string; text: string; at?: string }
  /** 考えた内容。sizeがあれば、まだ考えている途中 */
  | { kind: 'thought'; id: string; thought: Pick<Thinking, 'id'> & Partial<Thinking> }
  /** 続けて行った操作 */
  | { kind: 'tools'; id: string; tools: ToolView[] }
  /** 続けて任せたサブエージェント */
  | { kind: 'subs'; id: string; tools: SubTool[] }
  /** 利用者か、メインセッションが書いた指示 */
  | { kind: 'order'; id: string; message: Message }
  /** このアプリが渡した文。決まり書きが長い */
  | { kind: 'sent'; id: string; message: Message };

/** 記録に残した後は、終わっていない操作も、もう動いていない */
const settled = (t: ToolView): ToolView => {
  const { sub } = t;
  const inner =
    sub === undefined
      ? {}
      : { sub: { ...sub, marks: sub.marks.map((m) => ({ ...m, tool: settled(m.tool) })) } };
  const over = t.status === 'completed' || t.status === 'failed';
  return { ...t, ...inner, ...(over ? {} : { status: 'left' }) };
};
/** 記録に残した、任せたサブエージェント */
export const pastSubs = (marks: readonly Mark[] = []): SubTool[] =>
  marks.flatMap((m) => ('tool' in m ? [settled(m.tool)] : [])).filter(isSub);

/** 1つの応答を、操作と指示のあった所で分ける */
export function entriesIn(
  id: string,
  { text, marks }: { text: string; marks: readonly Mark[] },
  orderOf: (note: string) => Message | undefined,
): Entry[] {
  const out: Entry[] = [];
  let from = 0;
  const write = (to: number): void => {
    const part = withoutBlocks(text.slice(from, to));
    if (part !== '') out.push({ kind: 'text', id: `${id}-${from}`, text: part });
    from = Math.max(from, to);
  };
  for (const [i, m] of marks.entries()) {
    write(m.pos);
    const last = out.at(-1);
    if ('tool' in m && isSub(m.tool)) {
      if (last?.kind === 'subs') last.tools.push(m.tool);
      else out.push({ kind: 'subs', id: `${id}-t${i}`, tools: [m.tool] });
      continue;
    }
    if ('tool' in m) {
      if (last?.kind === 'tools') last.tools.push(m.tool);
      else out.push({ kind: 'tools', id: `${id}-t${i}`, tools: [m.tool] });
      continue;
    }
    const message = orderOf(m.note);
    if (message !== undefined) out.push({ kind: 'order', id: message.id, message });
  }
  write(text.length);
  return out;
}

const notesIn = (marks: readonly Mark[] = []): string[] =>
  marks.flatMap((m) => ('note' in m ? [m.note] : []));

/**
 * 作業の会話。stepがあれば、その段の会話。
 * 応答の途中に送った指示は、送った所に置く。どの応答にも入っていない指示も、落とさずに並べる。
 */
export function entriesOf(
  all: readonly Message[],
  task: Pick<TaskView, 'id' | 'talk'>,
  step?: string,
): Entry[] {
  const who = step === undefined ? task.id : `${task.id}:${step}`;
  const mine = all.filter(
    (m) => m.who === who || (m.to === task.id && (step === undefined || m.step === step)),
  );
  const { talk } = task;
  const live = step === undefined ? talk : talk?.steps.find((s) => s.id === step);
  const orders = new Map(mine.filter((m) => m.who !== who).map((m) => [m.id, m]));
  const placed = new Set([...mine.flatMap((m) => notesIn(m.marks)), ...notesIn(live?.marks)]);
  const orderOf = (id: string): Message | undefined => orders.get(id);
  const past = mine.flatMap((m): Entry[] => {
    if (m.who === who) {
      const marks = (m.marks ?? []).map((k) => ('tool' in k ? { ...k, tool: settled(k.tool) } : k));
      const entries = entriesIn(m.id, { text: m.text, marks }, orderOf);
      if (m.thought !== undefined)
        entries.unshift({ kind: 'thought', id: m.thought, thought: { id: m.thought } });
      const last = entries.findLast((e) => e.kind === 'text');
      if (last !== undefined) last.at = m.at;
      return entries;
    }
    if (m.who === 'manager') return [{ kind: 'sent', id: m.id, message: m }];
    return placed.has(m.id) ? [] : [{ kind: 'order', id: m.id, message: m }];
  });
  if (live === null || live === undefined) return past;
  const { thought } = live;
  // 記録に入ったすぐ後は、両方に同じものがある
  const thinking = thought !== undefined && mine.every((m) => m.thought !== thought.id);
  return [
    ...past,
    ...(thinking ? [{ kind: 'thought', id: thought.id, thought } as const] : []),
    ...entriesIn('live', { ...live, text: withoutHalf(live.text) }, orderOf),
  ];
}

/** 会話のうち、メインセッションとのやり取り */
export const inTalk = (m: Message): boolean => m.who === 'main' || m.to === 'main';

/** その作業、依頼、渡したファイルの発言か */
export function inPart(m: Message, part: Part): boolean {
  if ('task' in part)
    return m.who === part.task || m.who.startsWith(`${part.task}:`) || m.to === part.task;
  if ('job' in part) return inTalk(m) && m.job === part.job;
  return (m.files ?? []).length > 0;
}

/** 送った指示が、今どうなっているか。nameは、読むツールの名前 */
export function wayText(m: Message, live: boolean, name = 'ツール'): string {
  const { way } = m;
  if (way === undefined) return '';
  switch (way) {
    case 'wait':
    case 'sent':
      if (!live) return 'まだ渡していません。再開すると渡します';
      return way === 'sent'
        ? `今の操作が終わると、${name}が読みます`
        : '今の応答が終わったら渡します';
    case 'steer':
      return '応答の途中で届きました';
    case 'after':
      return '応答が終わった後に渡しました';
    case 'cut':
      return '操作を止めて渡しました';
  }
}

/** まだ読まれていない */
export const isUnread = (m: Message): boolean => m.way === 'wait' || m.way === 'sent';
