import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/Kiroへの指示' };

export const 今の指示と_変更できない部分を読む = scenario(
  'Kiroへの指示',
  '今の指示と、変更できない部分を読む',
);
export const 追加の指示を書いて保存する = scenario('Kiroへの指示', '追加の指示を書いて保存する');
export const 作業のセッションの指示に切り替える = scenario(
  'Kiroへの指示',
  '作業のセッションの指示に切り替える',
);
export const 書き換えた基本の指示を_初めの内容に戻す = scenario(
  'Kiroへの指示',
  '書き換えた基本の指示を、初めの内容に戻す',
);
export const 初めの内容が新しくなったことに気づき_自分の内容のまま使う = scenario(
  'Kiroへの指示',
  '初めの内容が新しくなったことに気づき、自分の内容のまま使う',
);
export const 書きかけの指示は_ほかのページを開いても残る = scenario(
  'Kiroへの指示',
  '書きかけの指示は、ほかのページを開いても残る',
);
export const 長すぎる時は_欄のそばで理由が分かる = scenario(
  'Kiroへの指示',
  '長すぎる時は、欄のそばで理由が分かる',
);
export const 作業の種類ごとに_送信する全文を確かめる = scenario(
  'Kiroへの指示',
  '作業の種類ごとに、送信する全文を確かめる',
);
