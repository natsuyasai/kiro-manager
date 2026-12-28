// Kiroの返答（Markdown）を画面に出す前の、文としての扱い。返答には、ファイルやWebの文が混ざりうる。

/** 囲みコードの始まりか終わりの行。引用や箇条書きの中にもある */
const FENCE = /^[\s>]*(`{3,}|~{3,})(.*)$/;

/** その行の後も続く、囲みコードの始まりの行。続いていなければnull */
function fenceAfter(line: string, now: string | null): string | null {
  const [, mark = '', rest = ''] = FENCE.exec(line) ?? [];
  if (mark === '') return now;
  if (now === null) return mark.startsWith('`') && rest.includes('`') ? null : line.trim();
  const [, opened = ''] = FENCE.exec(now) ?? [];
  return mark.startsWith(opened) && rest.trim() === '' ? null : now;
}

/**
 * 長い文の、終わりのほうだけを残す。
 * コードの途中から始まる時は囲みを補う。そうしないと、終わりの印が始まりと読まれ、残りが全部コードになる。
 */
export function tailOf(text: string, max: number): string {
  if (text.length <= max) return text;
  const from = text.length - max;
  let fence: string | null = null;
  let first: number | null = null;
  for (let at = 0; at < text.length;) {
    const end = text.indexOf('\n', at);
    const next = end === -1 ? text.length : end + 1;
    const line = text.slice(at, end === -1 ? undefined : end);
    if (at >= from) {
      if (fence !== null) return `${fence}\n${text.slice(at)}`;
      first ??= at;
      // 表や箇条書きの途中を避け、空の行から始める
      if (line.trim() === '') return text.slice(next);
    }
    // 半分より多くは捨てない
    if (first !== null && at - from > max / 2) break;
    fence = fenceAfter(line, fence);
    at = next;
  }
  return text.slice(first ?? from);
}

/** 書きかけの枠は見せない */
export const withoutBlock = (live: string): string =>
  live.replace(/```(manager|report)[\s\S]*$/, '').trim();

/** アプリが読む枠と、応答をつないだ印だけを取り除く。枠の後に続く返事は残す */
export const withoutBlocks = (text: string): string =>
  text
    .replaceAll(/```(?:manager|report)[ \t]*\r?\n[\s\S]*?(?:\r?\n[ \t]*```|$)/g, '')
    .replaceAll(/^―――(?: 聞き直し )?―――$/gm, '')
    .trim();

const BLOCKS = ['manager', 'report'];

/** 書きかけの返答の最後にある、まだ何の囲みか分からない印。アプリが読む枠の始まりかもしれないので、出さない */
export const withoutHalf = (live: string): string =>
  live.replace(/(?:^|\n)[ \t]*`{1,3}([a-z]*)$/, (all, word: string) =>
    BLOCKS.some((b) => b.startsWith(word)) ? '' : all,
  );

/** \ の入った、ひと続きの文 */
const TOKEN = /[^\s「」『』、。（）]*\\[^\s「」『』、。（）]*/g;
/** Windowsのパス。C:\、\\server、.\ があるか、\ のすぐ後に文字がある。「snake\_case」は違う */
const isPath = (s: string): boolean => /[A-Za-z]:\\|^\\\\|^\.{1,2}\\|\\[A-Za-z0-9]/.test(s);
const unescaped = (s: string): string => s.replaceAll(/\\([!-/:-@[-`{-~])/g, '$1');

/**
 * Markdownでは「\.」や「\_」の \ が消えるので、パス「C:\work\.kiro」が別の場所に見える。
 * もとの文にあるパスを、消えた後の文の同じ所に戻す。
 */
export function keepPaths(raw: string, shown: string): string {
  let done = '';
  let rest = shown;
  for (const [path] of raw.matchAll(TOKEN)) {
    const lost = unescaped(path);
    const at = rest.indexOf(lost);
    if (!isPath(path) || lost === path || at === -1) continue;
    done += rest.slice(0, at) + path;
    rest = rest.slice(at + lost.length);
  }
  return done + rest;
}

export interface Destination {
  href: string;
  /** 行き先のサイト。リンクの文とは別に、必ず見せる */
  host: string;
}

/** 押してよいリンクの行き先。httpとhttps以外、省略のある書き方、読めないものはnull */
export function destinationOf(url: string): Destination | null {
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return null;
  const { href, host } = new URL(url);
  return { href, host };
}

/** 文がそのまま行き先を表しているか。違えば、サイトの名前を添える */
export const tellsHost = (text: string, { href, host }: Destination): boolean => {
  const said = text.trim();
  return [href, href.replace(/\/$/, '')].some(
    (h) => said === h && said.replace(/^https?:\/\//, '').startsWith(host),
  );
};

/** 囲まずに書いたURLに続く日本語は、URLに含めない。「https://kiro.dev/docsを参照」 */
export function splitUrl(url: string): { url: string; rest: string } {
  const at = url.search(/[^\u0021-\u007E]/);
  return at === -1 ? { url, rest: '' } : { url: url.slice(0, at), rest: url.slice(at) };
}

const MAX_REPLY = 60_000;
const MAX_MARKS = 5000;

/** 形にすると画面が止まるほど時間がかかる返答か。長すぎるか、1つの段落に強調や引用の記号が多すぎる */
export const isHeavy = (text: string): boolean =>
  text.length > MAX_REPLY ||
  text
    .split(/\n[ \t]*\n/)
    .some(
      (block) => block.length > MAX_MARKS && block.replaceAll(/[^*_~>]/g, '').length > MAX_MARKS,
    );
