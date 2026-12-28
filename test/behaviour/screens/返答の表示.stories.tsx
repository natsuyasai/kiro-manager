import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/返答の表示' };

export const 見出し_太字_箇条書きを_記号ではなく形で読む = scenario(
  '返答の表示',
  '見出し、太字、箇条書きを、記号ではなく形で読む',
);
export const 表を_行と列で読む = scenario('返答の表示', '表を、行と列で読む');
export const コードをコピーする = scenario('返答の表示', 'コードをコピーする');
export const コピーできない時は_代わりの方法が分かる = scenario(
  '返答の表示',
  'コピーできない時は、代わりの方法が分かる',
);
export const 改行と_日本語に続く記号を_書いたとおりに読む = scenario(
  '返答の表示',
  '改行と、日本語に続く記号を、書いたとおりに読む',
);
export const Windowsのパスは_記号が消えずに出る = scenario(
  '返答の表示',
  'Windowsのパスは、記号が消えずに出る',
);
export const 詳細でも_セッションの返答を同じ形で読む = scenario(
  '返答の表示',
  '詳細でも、セッションの返答を同じ形で読む',
);
export const 調査の結果も_同じ形で読む = scenario('返答の表示', '調査の結果も、同じ形で読む');
export const 書きかけのコードは_届いた所までをコードとして読む = scenario(
  '返答の表示',
  '書きかけのコードは、届いた所までをコードとして読む',
);
export const 報告の枠は_書きかけでも出さない = scenario(
  '返答の表示',
  '報告の枠は、書きかけでも出さない',
);
export const 返答の中のHTMLは_動かさずに文字で出す = scenario(
  '返答の表示',
  '返答の中のHTMLは、動かさずに文字で出す',
);
export const 画像は読み込まず_行き先だけを出す = scenario(
  '返答の表示',
  '画像は読み込まず、行き先だけを出す',
);
export const リンクは_行き先のサイトが見え_別のタブで開く = scenario(
  '返答の表示',
  'リンクは、行き先のサイトが見え、別のタブで開く',
);
export const 別のサイトに見せかけたリンクは_本当の行き先が見える = scenario(
  '返答の表示',
  '別のサイトに見せかけたリンクは、本当の行き先が見える',
);
export const 安全と分からないリンクは_押せない文にする = scenario(
  '返答の表示',
  '安全と分からないリンクは、押せない文にする',
);
export const 自分の文は_書いたとおりに出る = scenario(
  '返答の表示',
  '自分の文は、書いたとおりに出る',
);
export const 幅の広い表とコードは_枠の中だけで横に動く = scenario(
  '返答の表示',
  '幅の広い表とコードは、枠の中だけで横に動く',
);
