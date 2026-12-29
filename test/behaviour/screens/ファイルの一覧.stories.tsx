import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/ファイルの一覧' };

export const 作ったファイルと_渡したファイルが_新しい順に並ぶ = scenario(
  'ファイルの一覧',
  '作ったファイルと、渡したファイルが、新しい順に並ぶ',
);
export const 同じファイルを何度も変えていれば_新しい1件だけを出す = scenario(
  'ファイルの一覧',
  '同じファイルを何度も変えていれば、新しい1件だけを出す',
);
export const ファイルを選ぶと_中身を読め_そこから変更した作業を開ける = scenario(
  'ファイルの一覧',
  'ファイルを選ぶと、中身を読め、そこから変更した作業を開ける',
);
export const まだ何もない時は_ここに何が並ぶかを伝える = scenario(
  'ファイルの一覧',
  'まだ何もない時は、ここに何が並ぶかを伝える',
);
