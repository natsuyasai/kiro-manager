import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/使うツールの画面' };

export const メインセッションのツールを選ぶ = scenario(
  '使うツールの画面',
  'メインセッションのツールを選ぶ',
);
export const ワークスペースのツールを選ぶ = scenario(
  '使うツールの画面',
  'ワークスペースのツールを選ぶ',
);
export const ツールが1つだけなら_選ぶ欄を出さない = scenario(
  '使うツールの画面',
  'ツールが1つだけなら、選ぶ欄を出さない',
);
export const ClaudeCodeで使えないことが_選んだ所で分かる = scenario(
  '使うツールの画面',
  'Claude Codeで使えないことが、選んだ所で分かる',
);
export const 選んだツールがPCになければ_止まることを先に伝える = scenario(
  '使うツールの画面',
  '選んだツールがPCになければ、止まることを先に伝える',
);
