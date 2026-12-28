import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/permissions.yamlの取り込み' };

export const 中身と使えない項目を見てから取り込む = scenario(
  'permissions.yamlの取り込み',
  '中身と使えない項目を見てから取り込む',
);
export const 読めないファイルには_取り込むボタンがない = scenario(
  'permissions.yamlの取り込み',
  '読めないファイルには、取り込むボタンがない',
);
export const プッシュを止められない時は_Kiroの設定に足す文を見せる = scenario(
  'permissions.yamlの取り込み',
  'プッシュを止められない時は、Kiroの設定に足す文を見せる',
);
