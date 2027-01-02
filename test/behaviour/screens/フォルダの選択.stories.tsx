import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/フォルダの選択' };

export const 何も変えなければ_既定のフォルダの中に作る = scenario(
  'フォルダの選択',
  '何も変えなければ、既定のフォルダの中に作る',
);
export const パスを入力して_好きなフォルダを使う = scenario(
  'フォルダの選択',
  'パスを入力して、好きなフォルダを使う',
);
export const 一覧からフォルダを選ぶ = scenario('フォルダの選択', '一覧からフォルダを選ぶ');
export const 表示名が空なら_選んだフォルダの名前を入れておく = scenario(
  'フォルダの選択',
  '表示名が空なら、選んだフォルダの名前を入れておく',
);
export const フォルダを確かめる前は_プロジェクトを作成を押せない = scenario(
  'フォルダの選択',
  'フォルダを確かめる前は、「プロジェクトを作成」を押せない',
);
export const 使えないフォルダは_欄のそばで理由が分かる = scenario(
  'フォルダの選択',
  '使えないフォルダは、欄のそばで理由が分かる',
);
export const パスを直したら_もう一度確認する = scenario(
  'フォルダの選択',
  'パスを直したら、もう一度確認する',
);
export const プロジェクトを作る窓から_既定のフォルダを変える = scenario(
  'フォルダの選択',
  'プロジェクトを作る窓から、既定のフォルダを変える',
);
export const アプリ設定で_既定のフォルダを変える = scenario(
  'フォルダの選択',
  'アプリ設定で、既定のフォルダを変える',
);
export const まだ作成できない時は_足りないものが分かる = scenario(
  'フォルダの選択',
  'まだ作成できない時は、足りないものが分かる',
);
export const Linuxでは_フォルダの例も_Linuxの書き方になる = scenario(
  'フォルダの選択',
  'Linuxでは、フォルダの例も、Linuxの書き方になる',
);
