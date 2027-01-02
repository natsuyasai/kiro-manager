// 今の会話から分けた相談を、始められない時に出す文。画面とサーバーで、同じ文を使う。
import type { AsideBar } from './types.ts';

export const ASIDE_BAR: Record<AsideBar, string> = {
  none: 'メインセッションとの会話が、まだ始まっていません。先に、何か送信してください。',
  asleep:
    'メインセッションは、今は動いていません。何か送信して応答が終わると、そこから分けて相談できます。',
  busy: 'メインセッションの応答が終わってから、始めてください。',
};
