import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/ワークフローの画面' };

export const 開始の提案で_ワークフローを使うことを選ぶ = scenario(
  'ワークフローの画面',
  '開始の提案で、ワークフローを使うことを選ぶ',
);
export const 選ばなければ_ワークフローは使わない = scenario(
  'ワークフローの画面',
  '選ばなければ、ワークフローは使わない',
);
export const 計画を読んでから承認する = scenario('ワークフローの画面', '計画を読んでから承認する');
export const 計画の変更を伝える = scenario('ワークフローの画面', '計画の変更を伝える');
export const ワークフローを使わずに進める = scenario(
  'ワークフローの画面',
  'ワークフローを使わずに進める',
);
export const アプリ設定の確認と許可の進め方に_使わない機能は並べない = scenario(
  'ワークフローの画面',
  'アプリ設定の確認と許可の進め方に、使わない機能は並べない',
);
