// 後でやることの決まり。画面とこのアプリで同じものを使う。

export const LATER_MAX = 100;
const TEXT_MAX = 2000;

/** 書き留められない理由。書き留められればnull */
export function laterProblem(text: string): string | null {
  if (text.trim() === '') return '内容を入力してください。';
  return text.length > TEXT_MAX ? `${TEXT_MAX}文字までにしてください。` : null;
}
