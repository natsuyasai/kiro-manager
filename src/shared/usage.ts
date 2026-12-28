// コンテキスト使用量の見せ方と、メインセッションを新しくする決まり。
import type { KiroChat } from './types.ts';

/** メインセッションの使用量がここまで来たら、次の文は新しいセッションに渡す。Kiroは80%で、古い部分を短くまとめ始める */
export const FULL = 70;

/** 使用量の文。0より大きい時は、0%と書かない */
export function filledText(filled: number | null): string {
  if (filled === null) return 'まだ届いていません';
  if (filled > 0 && filled < 1) return '1%未満';
  // 70%で切り替わるので、69.6%を70%と書かない
  return `${Math.floor(filled)}%`;
}

export type ChatState = 'live' | 'open' | 'over';

/** 使用量とIDの下に添える説明。要らなければ空 */
export function chatNote({ filled }: KiroChat, state: ChatState, main: boolean): string {
  if (state === 'over') return '終了したセッションです。';
  if (state === 'open')
    return main
      ? '終了したセッションです。次の応答は、記録を引き継いだ新しいセッションで始めます。'
      : '終了したセッションです。続ける時は、記録を引き継いだ新しいセッションで始めます。';
  if (!main) return '';
  return (filled ?? 0) >= FULL
    ? `${FULL}%を超えたので、次の応答から、記録を引き継いだ新しいセッションに切り替わります。`
    : `${FULL}%になると、記録を引き継いだ新しいセッションに切り替わります。`;
}
