import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/ワークスペースの追加' };

export const プロジェクトを作ると_続けてフロントとバックのフォルダを追加できる = scenario(
  'ワークスペースの追加',
  'プロジェクトを作ると、続けてフロントとバックのフォルダを追加できる',
);
export const フォルダは_後で追加してもよい = scenario(
  'ワークスペースの追加',
  'フォルダは、後で追加してもよい',
);
export const 離れた所にあるフォルダは_一覧から選ぶ = scenario(
  'ワークスペースの追加',
  '離れた所にあるフォルダは、一覧から選ぶ',
);
export const 許可する前は_何も追加しない = scenario(
  'ワークスペースの追加',
  '許可する前は、何も追加しない',
);
export const 新しいセッションでも_フォルダを一覧から選べる = scenario(
  'ワークスペースの追加',
  '新しいセッションでも、フォルダを一覧から選べる',
);
