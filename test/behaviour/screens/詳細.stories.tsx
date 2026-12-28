import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/詳細' };

export const 何も選んでいなければ_依頼と作業が出て_構成はたたんである = scenario(
  '詳細',
  '何も選んでいなければ、依頼と作業が出て、構成はたたんである',
);
export const 左のツリーから_セッションの詳細を開く = scenario(
  '詳細',
  '左のツリーから、セッションの詳細を開く',
);
export const カードから_差分ごと詳細を開く = scenario('詳細', 'カードから、差分ごと詳細を開く');
export const 会話の中の作業名から_詳細を開く = scenario('詳細', '会話の中の作業名から、詳細を開く');
export const Kiroとのやり取りと_許可の履歴を読む = scenario(
  '詳細',
  'Kiroとのやり取りと、許可の履歴を読む',
);
export const 選んだセッションに_直接送信する = scenario('詳細', '選んだセッションに、直接送信する');
export const 確認が必要な時は_詳細から会話のカードへ移れる = scenario(
  '詳細',
  '確認が必要な時は、詳細から会話のカードへ移れる',
);
export const 実行中の作業を停止する = scenario('詳細', '実行中の作業を停止する');
export const Kiroから応答がない時は_その長さと_できることが分かる = scenario(
  '詳細',
  'Kiroから応答がない時は、その長さと、できることが分かる',
);
export const 作業を中止する前に_変更がどうなるかを読む = scenario(
  '詳細',
  '作業を中止する前に、変更がどうなるかを読む',
);
export const 調査の結果を_後から読む = scenario('詳細', '調査の結果を、後から読む');
export const 詳細を閉じて_会話を広く使う = scenario('詳細', '詳細を閉じて、会話を広く使う');
export const 詳細の幅を変えると_次からもその幅で開く = scenario(
  '詳細',
  '詳細の幅を変えると、次からもその幅で開く',
);
export const 狭い画面では_詳細が会話の上に重なり_閉じると会話に戻る = scenario(
  '詳細',
  '狭い画面では、詳細が会話の上に重なり、閉じると会話に戻る',
);
