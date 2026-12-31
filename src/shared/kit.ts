// フォルダの、ツールの設定フォルダ（.kiro や .claude）に置かれた、エージェント、スキル、保存した指示。画面とアプリで、同じ決まりを使う。

export type KitKind = 'agent' | 'skill' | 'prompt';

export interface KitItem {
  kind: KitKind;
  name: string;
  about: string;
  /** どこにあるか。ワークスペースの番号、プロジェクトのフォルダならnull */
  place: string | null;
  /** 見せる名前。全プロジェクト共通のものは「共通」 */
  where: string;
  /** 保存した指示の本文。ほかは空 */
  text: string;
  /** 使えない理由。使えるなら空 */
  bad: string;
  /** 選ぶ前に知っておくこと。なければ空 */
  care: string;
}

/** 全プロジェクト共通のもの。利用者の、ツールの設定のフォルダにある */
export const COMMON = '共通';

export const KIT_LABEL: Record<KitKind, string> = {
  agent: 'エージェント',
  skill: 'スキル',
  prompt: '保存した指示',
};

/** 入力欄に入れる文。スキルは、名前を挙げて頼むとツールが読む */
export function textOf({ kind, name, place, where, text }: KitItem): string {
  if (kind === 'prompt') return text;
  const at = place === null ? '' : `（ワークスペース「${where}」にある）`;
  return `スキル「${name}」${at}を使って、`;
}

/** 書きかけの文を消さずに、後ろに足す */
export function added(now: string, more: string): string {
  if (now.trim() === '') return more;
  return `${now.trimEnd()}\n${more}`;
}
