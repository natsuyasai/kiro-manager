import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/任せ方' };

export const 任せ方を_3つから選ぶ = scenario('任せ方', '任せ方を、3つから選ぶ');
export const 前の版の設定が両方あれば_確認が多いほうになる = scenario(
  '任せ方',
  '前の版で、1つずつの確認と、計画の承認を省く設定が両方あれば、確認が多いほうになる',
);
export const 計画も任せる時は_何が起きるかを読んでから決める = scenario(
  '任せ方',
  '計画も任せる時は、何が起きるかを読んでから決める',
);
export const 計画も任せる間は_入力欄のそばに出て_1回で戻せる = scenario(
  '任せ方',
  '計画も任せる間は、入力欄のそばに出て、1回で戻せる',
);
