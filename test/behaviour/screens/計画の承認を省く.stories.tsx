import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/計画の承認を省く' };

export const オンにする時は_何が起きるかを読んでから決める = scenario(
  '計画の承認を省く',
  'オンにする時は、何が起きるかを読んでから決める',
);
export const オンの間は_入力欄のそばに出て_1回でオフにできる = scenario(
  '計画の承認を省く',
  'オンの間は、入力欄のそばに出て、1回でオフにできる',
);
