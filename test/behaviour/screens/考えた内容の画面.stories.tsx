import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/考えた内容の画面' };

export const 普段は閉じていて_開いた時だけ読みに行く = scenario(
  '考えた内容の画面',
  '普段は閉じていて、開いた時だけ読みに行く',
);
export const 考えている途中に開くと_続きが増え_返事に替わっても開いたまま = scenario(
  '考えた内容の画面',
  '考えている途中に開くと、続きが増え、返事に替わっても開いたまま',
);
export const 閉じたままなら_続きが届いても閉じたまま = scenario(
  '考えた内容の画面',
  '閉じたままなら、続きが届いても閉じたまま',
);
export const 開いて読んでいる間は_返事の続きが届いても_会話を動かさない = scenario(
  '考えた内容の画面',
  '開いて読んでいる間は、返事の続きが届いても、会話を動かさない',
);
export const Kiroが知らせなければ_欄を出さない = scenario(
  '考えた内容の画面',
  'Kiroが知らせなければ、欄を出さない',
);
export const リンクやHTMLも_書かれたとおりの文として出す = scenario(
  '考えた内容の画面',
  'リンクやHTMLも、書かれたとおりの文として出す',
);
export const 作業のセッションでも_詳細の会話で開ける = scenario(
  '考えた内容の画面',
  '作業のセッションでも、詳細の会話で開ける',
);
export const 確認が必要なものには数えない = scenario(
  '考えた内容の画面',
  '確認が必要なものには数えない',
);
