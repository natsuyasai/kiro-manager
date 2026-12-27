// 会話に並べるものの順番。同じ記録からは、いつ開いても同じ順になる。
import type { Message, Turn } from './types.ts';

export type Item =
  | { kind: 'message'; id: string; message: Message }
  /** 利用者が答えるカード */
  | { kind: 'card'; id: string; turn: Turn };

/**
 * 会話と、確認が必要なカードを、起きた順に並べる。
 * カードで答えた記録は、答えた時刻ではなく、カードのあった所に置く。カードが1行に縮んだように見える。
 */
export function timeline(messages: readonly Message[], turns: readonly Turn[]): Item[] {
  const items = [
    ...messages
      .filter((m) => m.who === 'main' || m.to === 'main')
      .map((m) => ({
        at: m.asked ?? m.at,
        item: { kind: 'message', id: m.id, message: m } as const,
      })),
    ...turns.map((t) => ({ at: t.since, item: { kind: 'card', id: t.id, turn: t } as const })),
  ];
  // 同じ時刻なら、渡された順のまま。出来事の下に、そのカードが来る
  return items.toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((x) => x.item);
}

/** 出来事の文のうち、作業の名前にあたる部分。前と後ろに分ける */
export function nameIn(text: string): { before: string; name: string; after: string } | null {
  const from = text.indexOf('「');
  if (from === -1) return null;
  // 名前の中に「」があっても、いちばん外の組を取る
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '「') depth++;
    else if (text[i] === '」') depth--;
    if (depth === 0) {
      return {
        before: text.slice(0, from + 1),
        name: text.slice(from + 1, i),
        after: text.slice(i),
      };
    }
  }
  return null;
}
