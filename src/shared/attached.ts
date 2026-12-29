// 利用者が渡すファイルの決まり。画面とこのアプリで同じものを使う。

/** Kiroが受け取れる画像の大きさに合わせる */
export const FILE_MAX = 10 * 1024 * 1024;
/** 1つの文に付けられる数。Kiroが一度に受け取れる画像の数に合わせる */
export const FILES_MAX = 10;

export const tooBig = (name: string): string =>
  `「${name}」は大きすぎます。1つ${FILE_MAX / 1024 / 1024}MBまでです。`;
export const TOO_MANY = `添付できるのは、1つの文に${FILES_MAX}件までです。`;

/** 人が読む大きさ */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)}KB`;
  return `${(kb / 1024).toFixed(1)}MB`;
}
