// 発言への返信の決まり。何に返信でき、どの依頼のことになるかを、画面とこのアプリで同じに決める。
import type { Message, ReplyTo, Task, Turn } from './types.ts';

/** 返信先と、その依頼。依頼が1つに決まらなければundefined */
export interface Target {
  to: ReplyTo;
  job: string | undefined;
}

const MAX_EXCERPT = 80;
/** 行の初めの、見出し、箇条書き、引用、番号の印。表とコードの枠は、行ごと飛ばす */
const MARKS = /^(?:\s*(?:#{1,6}\s|[-*+>]\s|\d+[.)]\s))+/;
const FRAME = /^\s*(?:```|~~~|\|?[\s:|-]+\|[\s:|-]*$|[-*_]{3,}\s*$)/;

/** 元の文の初めの1行。Markdownの印は外す */
export function excerpt(text: string): string {
  const lines = text.split('\n');
  const first = lines.find((l) => l.trim() !== '' && !FRAME.test(l)) ?? text;
  const plain = first
    .replace(MARKS, '')
    .replaceAll(/\*\*|`/g, '')
    .trim();
  const chars = Array.from(plain === '' ? first.trim() : plain);
  return chars.length > MAX_EXCERPT
    ? `${chars.slice(0, MAX_EXCERPT - 1).join('')}…`
    : chars.join('');
}

const whoOf = (m: Pick<Message, 'who'>): ReplyTo['who'] =>
  m.who === 'user' || m.who === 'main' ? m.who : 'manager';

/** 作業の出来事は、依頼の記録がない前の版のものでも、作業から依頼が分かる */
export const jobOf = (
  m: Pick<Message, 'job' | 'task'>,
  tasks: readonly Pick<Task, 'id' | 'job'>[],
): string | undefined => m.job ?? tasks.find((t) => t.id === m.task)?.job;

export const targetOf = (m: Message, job: string | undefined): Target => ({
  to: { id: m.id, at: m.at, who: whoOf(m), text: excerpt(m.text) },
  job,
});
export const messageTarget = (m: Message, tasks: readonly Pick<Task, 'id' | 'job'>[]): Target =>
  targetOf(m, jobOf(m, tasks));

/** 止まったメインセッションのカードには、返信する相手がいない。再開のボタンだけで答える */
export const canReply = (t: Pick<Turn, 'kind'>): boolean => t.kind !== 'main';

export const turnTarget = (t: Pick<Turn, 'id' | 'label' | 'title' | 'since' | 'job'>): Target => ({
  to: { id: t.id, at: t.since, who: 'card', text: excerpt(`${t.label}: ${t.title}`) },
  job: t.job,
});

/** 会話の中の、返信先が今ある所 */
export type Spot = { turn: string } | { message: string };

/** 返信先を探す。答え終わったカードは、その記録の1行になっている */
export function spotOf(
  to: ReplyTo,
  messages: readonly Message[],
  turns: readonly Turn[],
): Spot | null {
  if (to.who !== 'card') return messages.some((m) => m.id === to.id) ? { message: to.id } : null;
  if (turns.some((t) => t.id === to.id)) return { turn: to.id };
  const record = messages.find((m) => m.asked === to.at);
  return record === undefined ? null : { message: record.id };
}

/** 書きかけの文と同じ所に覚えておく形。元の文は1行なので、最後に置けば混ざらない */
export const packTarget = ({ to, job }: Target): string =>
  [to.id, to.at, to.who, job ?? '', to.text].join('\n');

const isWho = (s: string): s is ReplyTo['who'] =>
  s === 'user' || s === 'main' || s === 'manager' || s === 'card';

export function unpackTarget(packed: string): Target | null {
  const [id = '', at = '', who = '', job = '', text = ''] = packed.split('\n');
  if (id === '' || !isWho(who)) return null;
  return { to: { id, at, who, text }, job: job === '' ? undefined : job };
}
