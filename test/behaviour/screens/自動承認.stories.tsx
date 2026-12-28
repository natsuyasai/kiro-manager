import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/自動承認' };

export const 初めてオンにする時は_何が確認されなくなるかを読んでから決める = scenario(
  '自動承認',
  '初めてオンにする時は、何が確認されなくなるかを読んでから決める',
);
export const オンの間は_どのページからでも1回でオフにできる = scenario(
  '自動承認',
  'オンの間は、どのページからでも1回でオフにできる',
);
export const Gitのないワークスペースが増えたら_もう一度説明する = scenario(
  '自動承認',
  'Gitのないワークスペースが増えたら、もう一度説明する',
);
export const 途中でオフにしても_待っている確認は残る = scenario(
  '自動承認',
  '途中でオフにしても、待っている確認は残る',
);
export const 残す設定は_危険を読んでからオンにする = scenario(
  '自動承認',
  '残す設定は、危険を読んでからオンにする',
);
