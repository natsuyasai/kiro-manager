import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/ファイルを渡す' };

export const 選んだファイルが入力欄に並び_文と一緒に送信される = scenario(
  'ファイルを渡す',
  '選んだファイルが入力欄に並び、文と一緒に送信される',
);
export const 画像を貼り付けると_小さく見え_送信した後の会話でも見える = scenario(
  'ファイルを渡す',
  '画像を貼り付けると、小さく見え、送信した後の会話でも見える',
);
export const 表計算から貼り付けた時は_文だけを入れる = scenario(
  'ファイルを渡す',
  '表計算から貼り付けた時は、文だけを入れる',
);
export const 会話の上に放しても添付できる = scenario(
  'ファイルを渡す',
  '会話の上に放しても添付できる',
);
export const 添付を外す = scenario('ファイルを渡す', '添付を外す');
export const 渡せないファイルは_理由が出て_ほかの添付と文は残る = scenario(
  'ファイルを渡す',
  '渡せないファイルは、理由が出て、ほかの添付と文は残る',
);
