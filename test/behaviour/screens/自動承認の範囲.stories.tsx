import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/自動承認の範囲' };

export const 用意した範囲から選ぶ時は_確認しなくなるものを読んでから決める = scenario(
  '自動承認の範囲',
  '用意した範囲から選ぶ時は、確認しなくなるものを読んでから決める',
);
export const ClaudeCodeを選んであっても_範囲を広げる時に_計画にない作業の追加が出る = scenario(
  '自動承認の範囲',
  'Claude Codeを選んであっても、範囲を広げる時に「計画にない作業の追加」が出る',
);
export const 操作の種類ごとに_許可_確認_拒否を変える = scenario(
  '自動承認の範囲',
  '操作の種類ごとに、許可、確認、拒否を変える',
);
export const 設定と記録を使う操作は_許可を選べない = scenario(
  '自動承認の範囲',
  '設定と記録を使う操作は、許可を選べない',
);
export const オンの間の帯で_どこまで任せているかが分かる = scenario(
  '自動承認の範囲',
  'オンの間の帯で、どこまで任せているかが分かる',
);
