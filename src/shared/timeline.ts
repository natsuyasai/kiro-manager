// 会話に並べるものの順番。同じ記録からは、いつ開いても同じ順になる。
import type { Message, Turn } from './types.ts';

export type Item =
  /** 利用者が何もしなくてよい、進行の記録と、許可したコマンド。続いた分を1つにまとめる */
  | { kind: 'quiet'; id: string; messages: Message[] }
  | { kind: 'message'; id: string; message: Message }
  /** 利用者が答えるカード */
  | { kind: 'card'; id: string; turn: Turn };

/** 中身のない進行の記録。見せるものがない */
const isBlank = (m: Message): boolean => m.quiet === true && m.text === '（本文なし）';

/**
 * 会話と、確認が必要なカードを、起きた順に並べる。
 * カードで答えた記録は、答えた時刻ではなく、カードのあった所に置く。カードが1行に縮んだように見える。
 */
export function timeline(messages: readonly Message[], turns: readonly Turn[]): Item[] {
  const items = [
    ...messages
      .filter((m) => (m.who === 'main' || m.to === 'main') && !isBlank(m))
      .map((m) => ({
        at: m.asked ?? m.at,
        item: { kind: 'message', id: m.id, message: m } as const,
      })),
    ...turns.map((t) => ({ at: t.since, item: { kind: 'card', id: t.id, turn: t } as const })),
  ];
  // 同じ時刻なら、渡された順のまま。出来事の下に、そのカードが来る
  return gathered(
    items.toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((x) => x.item),
  );
}

/** そのカードより上にあるカード */
const above = (all: readonly string[], id: string): string =>
  all.slice(0, all.indexOf(id)).join('\n');

/**
 * 残ったカードの位置が、動いたか。カードの番号を、上から順に渡す。
 * 上にあったカードが消えるか、上にカードが入るか、順番が変わると、残ったカードが押す直前に動く
 */
export function shifted(old: readonly string[], now: readonly string[]): boolean {
  return now.some((id) => old.includes(id) && above(old, id) !== above(now, id));
}

const PERMITTED = /の(?:コマンド|操作)を許可しました(?:（[^）]*）)?: /;

/** 読み返さなくてよい記録か。拒否したものと、計画や結果への答えは、1行ずつ残す */
const isRoutine = (m: Message): boolean =>
  m.quiet === true || (m.asked !== undefined && m.who === 'manager' && PERMITTED.test(m.text));

/** 続いた進行の記録を、1つにまとめる。間に会話やカードがあれば、そこで分ける */
function gathered(items: readonly Item[]): Item[] {
  const out: Item[] = [];
  for (const i of items) {
    const before = out.at(-1);
    if (i.kind !== 'message' || !isRoutine(i.message)) out.push(i);
    else if (before?.kind === 'quiet') before.messages.push(i.message);
    else out.push({ kind: 'quiet', id: i.id, messages: [i.message] });
  }
  return out;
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
