import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/ルールの設定' };

export const ルールを足す = scenario('ルールの設定', 'ルールを足す');
export const 広すぎる許可は_何が起きるかを読んでから保存する = scenario(
  'ルールの設定',
  '広すぎる許可は、何が起きるかを読んでから保存する',
);
export const コマンドがどう判定されるかを試す = scenario(
  'ルールの設定',
  'コマンドがどう判定されるかを試す',
);
export const ルールを削除する = scenario('ルールの設定', 'ルールを削除する');
export const プロジェクト設定で_合わせて当てはめるアプリ設定のルールを読む = scenario(
  'ルールの設定',
  'プロジェクト設定で、合わせて当てはめるアプリ設定のルールを読む',
);
export const プロジェクトを開いていない時は_ルールを試せない理由が分かる = scenario(
  'ルールの設定',
  'プロジェクトを開いていない時は、ルールを試せない理由が分かる',
);
