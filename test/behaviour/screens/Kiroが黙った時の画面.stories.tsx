import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/Kiroが黙った時の画面' };

export const 短い間は_知らせを出さない = scenario(
  'Kiroが黙った時の画面',
  '短い間は、知らせを出さない',
);
export const 黙っている長さ_段階_モデルが分かり_続きから再開できる = scenario(
  'Kiroが黙った時の画面',
  '黙っている長さ、段階、モデルが分かり、続きから再開できる',
);
export const モデルを変えて_続きから再開する = scenario(
  'Kiroが黙った時の画面',
  'モデルを変えて、続きから再開する',
);
export const コマンドの実行中は_長めに待つ = scenario(
  'Kiroが黙った時の画面',
  'コマンドの実行中は、長めに待つ',
);
export const 答えがなくて停止した後も_モデルを変えて再開できる = scenario(
  'Kiroが黙った時の画面',
  '答えがなくて停止した後も、モデルを変えて再開できる',
);
export const やり取りの記録の場所が_アプリ設定で分かる = scenario(
  'Kiroが黙った時の画面',
  'やり取りの記録の場所が、アプリ設定で分かる',
);
