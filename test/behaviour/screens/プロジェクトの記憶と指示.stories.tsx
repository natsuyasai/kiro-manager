import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/プロジェクトの記憶と指示' };

export const プロジェクトの指示を書いて保存する = scenario(
  'プロジェクトの記憶と指示',
  'プロジェクトの指示を書いて保存する',
);
export const 残っている記憶の_出どころが分かる = scenario(
  'プロジェクトの記憶と指示',
  '残っている記憶の、出どころが分かる',
);
export const 記憶を編集する = scenario('プロジェクトの記憶と指示', '記憶を編集する');
export const 記憶を削除する = scenario('プロジェクトの記憶と指示', '記憶を削除する');
export const 記憶を足す = scenario('プロジェクトの記憶と指示', '記憶を足す');
