import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/会話から分けた相談' };

export const 前の返事のメニューから_そこまでの会話を選ぶ = scenario(
  '会話から分けた相談',
  '前の返事のメニューから、そこまでの会話を選ぶ',
);
export const 入力欄の横から相談し_返事を入力欄に入れる = scenario(
  '会話から分けた相談',
  '入力欄の横から相談し、返事を入力欄に入れる',
);
