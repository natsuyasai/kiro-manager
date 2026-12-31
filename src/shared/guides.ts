// Kiroに渡す指示の組み立て。渡す文と、設定で見せる文を、同じ作り方にする。
import type { GuidePart, GuideSlot } from './types.ts';

/** 1つの欄に書ける長さ */
export const GUIDE_MAX = 4000;

export type GuideText = Record<GuideSlot, string>;

/** 渡す文の一部。slotがnullなら、アプリが入れる部分（変更は非推奨） */
export interface GuidePiece {
  slot: GuideSlot | null;
  text: string;
  /** アプリが入れる部分の見出し */
  name?: string;
}

/** 改行の形をそろえ、前後の空白を取る */
export const tidy = (text: string): string => text.replaceAll('\r\n', '\n').trim();

/** 空の欄は、見出しも含めて渡さない */
export const pieces = (parts: readonly GuidePart[], own: GuideText): GuidePiece[] =>
  parts.flatMap((p): GuidePiece[] => {
    if (!('slot' in p)) return [{ slot: null, ...p }];
    const text = own[p.slot];
    return text === '' ? [] : [{ slot: p.slot, text: `${p.head}\n${text}` }];
  });

export const compose = (parts: readonly GuidePart[], own: GuideText): string =>
  pieces(parts, own)
    .map((p) => p.text)
    .join('\n\n');

export interface LineChanges {
  added: string[];
  gone: string[];
}

const only = (from: string[] = [], other: string[] = []): string[] =>
  from.filter((l) => !other.includes(l));

/** 増えた行と、なくなった行。空の行は数えない */
export function lineChanges(before: string, after: string): LineChanges {
  const [a, b] = [before, after].map((t) => t.split('\n').filter((l) => l.trim() !== ''));
  return { added: only(b, a), gone: only(a, b) };
}
