import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/確認のカードからのルールの画面' };

export const コマンドの書き方を直して_次から確認しない = scenario(
  '確認のカードからのルールの画面',
  'コマンドの書き方を直して、次から確認しない',
);

export const 書き方がコマンドに合わない間は_保存できない = scenario(
  '確認のカードからのルールの画面',
  '書き方がコマンドに合わない間は、保存できない',
);

export const 広すぎる書き方では_危険なコマンドの例を読んでから保存する = scenario(
  '確認のカードからのルールの画面',
  '広すぎる書き方では、危険なコマンドの例を読んでから保存する',
);
