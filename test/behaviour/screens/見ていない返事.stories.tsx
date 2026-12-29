import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/見ていない返事' };

export const 離れている間に届いた返事の上に_線が出る = scenario(
  '見ていない返事',
  '離れている間に届いた返事の上に、線が出る',
);
export const 見ている間に届いた返事には_線を出さない = scenario(
  '見ていない返事',
  '見ている間に届いた返事には、線を出さない',
);
export const 次の文を送信すると_線は消える = scenario(
  '見ていない返事',
  '次の文を送信すると、線は消える',
);
export const 長い返事がいくつも届いていたら_新しい返事の初めから読める = scenario(
  '見ていない返事',
  '長い返事がいくつも届いていたら、新しい返事の初めから読める',
);
export const ほかのプロジェクトに届いた返事が_左のツリーとホームで分かる = scenario(
  '見ていない返事',
  'ほかのプロジェクトに届いた返事が、左のツリーとホームで分かる',
);
