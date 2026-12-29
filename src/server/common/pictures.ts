// 画像かどうかを、中身の初めを見て決める。

const PICTURES: readonly [string, (b: Buffer) => boolean][] = [
  ['image/png', (b) => b.subarray(0, 4).toString('latin1') === '\u0089PNG'],
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/gif', (b) => b.subarray(0, 4).toString('latin1') === 'GIF8'],
  [
    'image/webp',
    (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP',
  ],
];
/** 名前ではなく、中身の初めを見て決める。画像でなければundefined */
export const pictureType = (data: Buffer): string | undefined =>
  PICTURES.find(([, is]) => is(data))?.[0];
