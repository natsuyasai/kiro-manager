import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/会話での確認' };

export const コマンドの許可に_会話の中で答える = scenario(
  '会話での確認',
  'コマンドの許可に、会話の中で答える',
);
export const コマンドを拒否する = scenario('会話での確認', 'コマンドを拒否する');
export const 続けて押しても_次の許可まで通らない = scenario(
  '会話での確認',
  '続けて押しても、次の許可まで通らない',
);
export const 提案された作業を開始する = scenario('会話での確認', '提案された作業を開始する');
export const 初めてのフォルダは_確認せずに動くコマンドを読んでから許可する = scenario(
  '会話での確認',
  '初めてのフォルダは、確認せずに動くコマンドを読んでから許可する',
);
export const 質問に_選択肢を選んで回答する = scenario(
  '会話での確認',
  '質問に、選択肢を選んで回答する',
);
export const 質問に_自分の言葉で回答する = scenario('会話での確認', '質問に、自分の言葉で回答する');
export const 結果を見て承認する = scenario('会話での確認', '結果を見て承認する');
export const 結果の修正を依頼する = scenario('会話での確認', '結果の修正を依頼する');
export const 共通仕様を承認する = scenario('会話での確認', '共通仕様を承認する');
export const 停止した作業を再開する = scenario('会話での確認', '停止した作業を再開する');
export const メインセッションの質問に回答する = scenario(
  '会話での確認',
  'メインセッションの質問に回答する',
);
export const 依頼の完了を確認する = scenario('会話での確認', '依頼の完了を確認する');
export const いくつも待っている時は_起きた順に並び_数と_いちばん古いものへの移動がある = scenario(
  '会話での確認',
  'いくつも待っている時は、起きた順に並び、数と、いちばん古いものへの移動がある',
);
export const 入力している間に確認が届いても_入力は途切れない = scenario(
  '会話での確認',
  '入力している間に確認が届いても、入力は途切れない',
);
export const 前の会話を読んでいる間に確認が届いても_画面は動かない = scenario(
  '会話での確認',
  '前の会話を読んでいる間に確認が届いても、画面は動かない',
);
export const 送信のキーで_カードのボタンは押されない = scenario(
  '会話での確認',
  '送信のキーで、カードのボタンは押されない',
);
export const キーボードだけで許可できる = scenario('会話での確認', 'キーボードだけで許可できる');
