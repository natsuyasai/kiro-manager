// コンテキスト使用量とクレジットの見せ方と、メインセッションを新しくする決まり。
import { FIRST_TOOL, TOOLS } from './tools.ts';
import type { ToolId } from './tools.ts';
import type { ContextKind, CutShort, KiroChat, SandboxState } from './types.ts';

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

/** 動いているセッションの、今の様子。クレジットは、このセッションの分だけ */
export interface ChatNow {
  tool: ToolId;
  id: string;
  filled: number | null;
  credits: number | null;
  lately: number;
  /** このセッションの、API料金での目安（米ドル）。知らせないツールではnull */
  cost: number | null;
  compacted: number;
  parts: KiroChat['parts'];
  sandbox: SandboxState | null;
}

const PART_LABEL: Record<ContextKind, string> = {
  files: '初めに読む文書',
  tools: '使える操作の説明',
  memory: '記憶',
  replies: '返事と操作',
  sent: '渡した文',
  read: '読んだファイル',
};
/** 使用量の内訳の名前。初めに読む文書は、そのツールが読むものを添える */
export const partLabel = (kind: ContextKind, tool: ToolId): string =>
  kind === 'files' ? `${PART_LABEL.files}（${TOOLS[tool].rules} など）` : PART_LABEL[kind];

export const SANDBOX_LABEL: Record<SandboxState, string> = {
  active: '有効。コマンドは、ツールの隔離の中で動きます',
  disabled: '使っていません',
  unavailable: '設定されていますが、このPCでは動かせません',
};

/** 記録に、今の様子を重ねる。セッションが替わっていれば、前のセッションまでのクレジットに足す */
export function follow(
  old: KiroChat | undefined,
  { tool, id, filled, credits, lately, cost, compacted, parts, sandbox }: ChatNow,
): KiroChat {
  const earlier = (old?.id === id ? old.earlier : old?.credits) ?? 0;
  const known = credits !== null || earlier > 0;
  const spent = (old?.id === id ? old.spent : old?.cost) ?? 0;
  return {
    ...(tool === FIRST_TOOL ? {} : { tool }),
    id,
    filled,
    ...(known ? { credits: earlier + (credits ?? 0) } : {}),
    ...(earlier > 0 ? { earlier } : {}),
    ...(credits === null ? {} : { lately }),
    ...(cost !== null || spent > 0 ? { cost: spent + (cost ?? 0) } : {}),
    ...(spent > 0 ? { spent } : {}),
    ...(compacted > 0 ? { compacted } : {}),
    ...(parts === undefined ? {} : { parts }),
    ...(sandbox === null ? {} : { sandbox }),
  };
}

/** クレジットの数。使っているのに0.00とは書かない */
export const creditText = (credits: number): string =>
  credits > 0 && credits < 0.01 ? '0.01未満' : credits.toFixed(2);

/** 金額の目安。使っているのに$0.00とは書かない */
export const costText = (usd: number): string =>
  usd > 0 && usd < 0.01 ? '$0.01未満' : `$${usd.toFixed(2)}`;
export function totalCost(chats: readonly (KiroChat | undefined)[]): number | null {
  const known = chats.flatMap((c) => c?.cost ?? []);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

/** 並んだセッションの合計。1つも届いていなければnull */
export function totalCredits(chats: readonly (KiroChat | undefined)[]): number | null {
  const known = chats.flatMap((c) => c?.credits ?? []);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

const CUT_SHORT: Record<CutShort, string> = {
  max_tokens: '返答が、長さの上限に達して、途中で終わりました。',
  max_turn_requests: '応答が、1回にできる処理の回数の上限に達して、途中で終わりました。',
  refusal: '応答が、途中で拒否されました。依頼の書き方を変えると、進むことがあります。',
};
export const cutShortText = (why: CutShort): string => CUT_SHORT[why];
