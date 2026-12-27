// プロジェクトの名前の決まり。名前はそのままフォルダの名前になるので、Windowsで使えるものだけにする。
export const DEFAULT_PROJECT = '既定';
export const MAX_NAME = 60;

const FORBIDDEN = /[<>:"/\\|?*]/;
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i;

/** 見分けのつかない名前を同じものとして比べるための形 */
export const foldName = (name: string): string => name.normalize('NFC').toLowerCase();

const hasControl = (name: string): boolean =>
  Array.from({ length: name.length }, (_, i) => name.charCodeAt(i)).some(
    (code) => code < 32 || code === 127,
  );

/** 使えない理由。使えるならnull */
export function nameProblem(name: string, others: readonly string[] = []): string | null {
  if (name.trim() === '') return '名前を書いてください。';
  if (name.length > MAX_NAME) return `名前は${MAX_NAME}文字までにしてください。`;
  const bad = FORBIDDEN.exec(name);
  if (bad !== null) return `「${bad[0]}」は、フォルダの名前に使えません。`;
  if (hasControl(name)) return '見えない文字が入っています。書き直してください。';
  if (name !== name.trim()) return '始めと終わりの空白を消してください。';
  if (/^\.|\.$/.test(name)) return '始めと終わりに「.」は使えません。';
  const stem = (name.split('.')[0] ?? '').trimEnd();
  if (DEVICE.test(stem)) return `「${stem}」は、Windowsが特別に使う名前です。`;
  const same = foldName(name);
  return others.some((o) => foldName(o) === same) ? '同じ名前のプロジェクトがあります。' : null;
}
