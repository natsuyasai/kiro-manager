import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/検索' };

export const 前の会話の文を見つけて_そこへ移る = scenario(
  '検索',
  '前の会話の文を見つけて、そこへ移る',
);
export const 画面に届いていない古い会話でも_見つけた文まで読み込んで移る = scenario(
  '検索',
  '画面に届いていない古い会話でも、見つけた文まで読み込んで移る',
);
export const 作業を見つけて_右の詳細で開く = scenario('検索', '作業を見つけて、右の詳細で開く');
export const 狭い画面で記憶を選ぶと_左の欄を閉じて_記憶のページを開く = scenario(
  '検索',
  '狭い画面で記憶を選ぶと、左の欄を閉じて、記憶のページを開く',
);
export const 矢印キーで選び_Escで閉じると_元の入力欄に戻る = scenario(
  '検索',
  '矢印キーで選び、Escで閉じると、元の入力欄に戻る',
);
export const 見つからない時は_そう伝える = scenario('検索', '見つからない時は、そう伝える');
export const 使えるキーは_アプリ設定で分かる = scenario('検索', '使えるキーは、アプリ設定で分かる');
export const 選んだ発言が会話に見つからない時は_そう伝える = scenario(
  '検索',
  '選んだ発言が会話に見つからない時は、そう伝える',
);
export const 閉じるのボタンでも_検索の窓を閉じられる = scenario(
  '検索',
  '「閉じる」のボタンでも、検索の窓を閉じられる',
);
export const 見せきれない時は_ほかにもあることが分かる = scenario(
  '検索',
  '見せきれない時は、ほかにもあることが分かる',
);
