import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/裏で動くコマンドの画面' };

export const 裏で動くコマンドの出力を見て_止める = scenario(
  '裏で動くコマンドの画面',
  '裏で動くコマンドの出力を見て、止める',
);
export const 出力を更新し_見終えたら閉じる = scenario(
  '裏で動くコマンドの画面',
  '出力を更新し、見終えたら閉じる',
);
export const 応答を待たせているコマンドを_裏で続ける = scenario(
  '裏で動くコマンドの画面',
  '応答を待たせているコマンドを、裏で続ける',
);
export const 終わったコマンドは_結果だけが残る = scenario(
  '裏で動くコマンドの画面',
  '終わったコマンドは、結果だけが残る',
);
export const ツールの判断で裏で続けてよいことにする = scenario(
  '裏で動くコマンドの画面',
  'ツールの判断で裏で続けてよいことにする',
);
