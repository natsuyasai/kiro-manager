// 自動承認の範囲を広げている時に、Kiroに渡す文。
import { KINDS, kindsWith, rangeName } from '../../shared/range.ts';
import type { AutoRange } from '../../shared/types.ts';

/** 会話の初めに渡す。何が拒否されるかを先に知らせて、無駄な試しを減らす */
export function rangeNote(range: AutoRange): string {
  if (rangeName(range) === 'known') return '';
  const denied = kindsWith(range, 'deny').map(
    (k) => `- ${KINDS[k].name}（例: ${KINDS[k].sample}）`,
  );
  if (denied.length === 0) return '';
  return `利用者が禁止している操作:
${denied.join('\n')}
これらは確認なしで拒否されます。初めから使わない方法を選んでください。拒否された時は、前の決まりにかかわらず、そこで終わらせず、その操作を使わない方法で続けてください。同じ操作を、書き方やスクリプトを変えて試すことはしないでください。その操作なしでは進められない部分だけを残してほかを終わらせ、残したことと理由を報告に書いてください。`;
}

/** 拒否した直後に、応答の途中で渡す */
export const refusedNote = (why: string): string =>
  `操作を拒否した理由です。利用者の答えは待たず、この操作を使わない方法で続けてください。同じことを、書き方を変えてもう一度しようとしないでください。返答の最後に付ける枠の決まりは、変わりません。
${why}`;

/** 範囲を広げていない時に拒否した直後に、応答の途中で渡す。初めの決まりどおり、別の方法では続けさせない */
export const stoppedNote = (why: string): string =>
  `操作を拒否した理由です。別の方法で同じことをしようとせず、続行できないと報告してください。返答の最後に付ける枠の決まりは、変わりません。
${why}`;
