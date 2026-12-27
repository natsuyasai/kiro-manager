import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/左のツリー' };

export const 新しいプロジェクトを追加する = scenario('左のツリー', '新しいプロジェクトを追加する');
export const 追加をやめると_押したボタンに戻る = scenario(
  '左のツリー',
  '追加をやめると、押したボタンに戻る',
);
export const プロジェクトに_新しいセッションを追加する = scenario(
  '左のツリー',
  'プロジェクトに、新しいセッションを追加する',
);
export const ツリーのメニューから_表示名を変える = scenario(
  '左のツリー',
  'ツリーのメニューから、表示名を変える',
);
export const ツリーのメニューから_プロジェクト設定を開く = scenario(
  '左のツリー',
  'ツリーのメニューから、プロジェクト設定を開く',
);
export const 確認が必要な作業を選ぶと_会話のカードと詳細の両方が出る = scenario(
  '左のツリー',
  '確認が必要な作業を選ぶと、会話のカードと詳細の両方が出る',
);
export const 狭い画面では_ツリーをメニューから開く = scenario(
  '左のツリー',
  '狭い画面では、ツリーをメニューから開く',
);
export const Escを続けて押しても_入力した内容は消えず_窓は何度でも開ける = scenario(
  '左のツリー',
  'Escを続けて押しても、入力した内容は消えず、窓は何度でも開ける',
);
export const 下のほうの行でも_メニューは画面に収まる = scenario(
  '左のツリー',
  '下のほうの行でも、メニューは画面に収まる',
);
