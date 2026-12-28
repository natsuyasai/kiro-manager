// プロジェクトの表示名とフォルダ名の決まり。フォルダ名だけ、Windowsで使えるものに限る。
/** 練習とサンプルで初めに用意するプロジェクトの、表示名とフォルダ名。2.5までは本番でも作っていた */
export const FIRST_PROJECT = { name: 'マイプロジェクト', folder: 'my-project' };
/** 2.1までの、初めのプロジェクトの表示名とフォルダ名 */
export const OLD_FIRST_NAME = '既定';
export const MAX_NAME = 60;

const FORBIDDEN = /[<>:"/\\|?*]/;
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i;

/** 見分けのつかない名前を同じものとして比べるための形 */
export const foldName = (name: string): string => name.normalize('NFC').toLowerCase();

const isControl = (c: string): boolean => c < ' ' || c === '\u007F';
const hasControl = (name: string): boolean => name.split('').some(isControl);
const taken = (name: string, others: readonly string[]): boolean =>
  others.some((o) => foldName(o) === foldName(name));
/** Windowsが特別に使う名前なら、その部分 */
const deviceIn = (name: string): string | null => {
  const [stem = ''] = name.split('.');
  return DEVICE.test(stem.trimEnd()) ? stem.trimEnd() : null;
};

/** 表示名とフォルダ名の、どちらにも当てはまる決まり */
function commonProblem(name: string): string | null {
  if (name.trim() === '') return '名前を入力してください。';
  if (name.length > MAX_NAME) return `名前は${MAX_NAME}文字までにしてください。`;
  if (hasControl(name)) return '使えない文字（制御文字）が入っています。入力し直してください。';
  return name === name.trim() ? null : '先頭と末尾の空白を消してください。';
}

/** 表示名に使えない理由。使えるならnull */
export function labelProblem(name: string, others: readonly string[]): string | null {
  return (
    commonProblem(name) ??
    (taken(name, others) ? '同じ名前のプロジェクトがあります。別の名前にしてください。' : null)
  );
}

/** フォルダ名に使えない理由。使えるならnull */
export function folderProblem(name: string, others: readonly string[]): string | null {
  const bad = FORBIDDEN.exec(name);
  if (bad !== null) return `「${bad[0]}」はフォルダ名に使えません。`;
  const common = commonProblem(name);
  if (common !== null) return common;
  if (/^\.|\.$/.test(name)) return '先頭と末尾に「.」は使えません。';
  const device = deviceIn(name);
  if (device !== null)
    return `「${device}」は、Windowsの予約名のため使えません。別の名前にしてください。`;
  return taken(name, others)
    ? 'このフォルダは、ほかのプロジェクトが使っています。別の名前にしてください。'
    : null;
}

const trimEnds = (s: string): string => s.replaceAll(/^[\s.]+|[\s.]+$/g, '');

/** 1文字の途中で切らずに、決めた長さまでにする */
function cut(name: string, max: number): string {
  let out = '';
  for (const c of name) {
    if (out.length + c.length > max) break;
    out += c;
  }
  return trimEnds(out);
}

/** 表示名から、そのまま使えるフォルダ名の案を作る */
export function suggestFolder(name: string, others: readonly string[]): string {
  const safe = Array.from(name, (c) => (isControl(c) || FORBIDDEN.test(c) ? '-' : c)).join('');
  const base = cut(trimEnds(safe), MAX_NAME) || 'project';
  const free = deviceIn(base) === null ? base : `project-${base}`;
  for (let n = 1; ; n++) {
    const tail = n === 1 ? '' : `-${n}`;
    const made = `${cut(free, MAX_NAME - tail.length)}${tail}`;
    if (!taken(made, others)) return made;
  }
}

/** フォルダの場所から、フォルダ名だけを取り出す */
export const folderOf = (dir: string): string => dir.split(/[\\/]/).at(-1) ?? '';

/** 1つ上のフォルダ */
export const parentOf = (dir: string): string => dir.replace(/[\\/][^\\/]*$/, '');
/** rootのすぐ下にあるフォルダの名前 */
export const foldersIn = (root: string, dirs: readonly string[]): string[] =>
  dirs.filter((d) => foldName(parentOf(d)) === foldName(root.replace(/[\\/]+$/, ''))).map(folderOf);
/** 同じ親の下に並ぶフォルダの名前 */
export const foldersBeside = (dir: string, dirs: readonly string[]): string[] =>
  foldersIn(parentOf(dir), dirs);

/** dirがtopの中にある。画面では、区切りの前までを比べるだけでよい */
export const isUnder = (top: string, dir: string): boolean =>
  foldName(dir).startsWith(foldName(top.replace(/[\\/]+$/, ''))) &&
  /^$|^[\\/]/.test(dir.slice(top.replace(/[\\/]+$/, '').length));

const MAX_JOB = 40;
/** 文の中の、フォルダの場所の初めから最後の区切りまで */
const PARENTS =
  /(?:[A-Za-z]:[\\/]|(?<![^\s「『（(])\/)(?:[^\s\\/「」『』、。]+[\\/])*(?=[^\s\\/「」『』、。])/g;
/** 利用者の文の初めの一文を、依頼の題名にする。長い場所は、最後の名前だけにする */
export function jobTitle(text: string): string {
  const [first = ''] = text
    .trim()
    .replaceAll(PARENTS, '')
    .split(/[。\n！？!?]/);
  const title = cut(first.trim() || text.trim().replaceAll(/\s+/g, ' '), MAX_JOB + 1);
  return title.length > MAX_JOB ? `${cut(title, MAX_JOB - 1)}…` : title;
}
