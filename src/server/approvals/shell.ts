// コマンドの文を、確かに分かる範囲だけ単語に分ける。
// PowerShell、cmd、shのどれで動いても同じ意味になる書き方だけを読み、少しでも違いうるものは「読めない」にする。

export interface Word {
  text: string;
  quoted: boolean;
}

/** 前のコマンドとのつなぎ方 */
export type Link = '' | '&&' | '||' | ';' | '|';

export interface Command {
  link: Link;
  words: Word[];
  /** 出力を書き込む先 */
  writes: Word[];
}

export type Parsed = { ok: true; commands: Command[] } | { ok: false; why: string };

/** これより長いコマンドは、読まない */
export const MAX_LENGTH = 4000;
const no = (why: string): Parsed => ({ ok: false, why });

/** 文字化けを防ぐための決まった前置き。このアプリがKiroに付けるよう頼んでいる */
const ENCODING =
  /^\s*(?:\$OutputEncoding\s*=\s*)?(?:\[(?:System\.)?Console\]::(?:Output|Input)Encoding\s*=\s*)+\[(?:System\.)?Text\.Encoding\]::UTF-?8\s*;\s*/i;

/** 何も残さない出力先 */
const NOWHERE = /^(?:\$null|nul|\/dev\/null)(?=[\s;|&]|$)/i;

// 引用符の外にあれば、シェルによって意味が変わるか、中身を先に決められない文字
const LOOSE = new Set('$`%^(){}[]@!#~<');
// 引用符の中でも、どれかのシェルでは特別な文字
const IN_DOUBLE = new Set('$`%^!');
const IN_SINGLE = new Set('%^"&|<>');
// PowerShellが引用符やハイフンとして扱う、よく似た文字
const LOOKALIKE = /[\u2018-\u201F\u2013-\u2015]/;
const BLANK = new Set([' ', '\t']);

const isEnd = (c: string | undefined): boolean =>
  c === undefined || BLANK.has(c) || c === '\n' || c === ';' || c === '|' || c === '&' || c === '>';

/** 引用符で囲んだ部分を読む。読めなければ理由の文 */
function quotedAt(text: string, from: number): { body: string; next: number } | string {
  const quote = text[from] ?? '';
  const end = text.indexOf(quote, from + 1);
  if (end === -1) return '引用符が閉じていません';
  const body = text.slice(from + 1, end);
  const special = quote === '"' ? IN_DOUBLE : IN_SINGLE;
  if (body.split('').some((c) => special.has(c) || c === '\n') || LOOKALIKE.test(body)) {
    return '引用符の中に、特別な意味を持つ文字があります';
  }
  if (body.endsWith('\\') || !isEnd(text[end + 1])) {
    return '引用符の使い方が複雑です';
  }
  return { body, next: end + 1 };
}

/** 1つの単語を読む。空ならnull */
function wordAt(text: string, from: number): { word: Word; next: number } | string | null {
  let at = from;
  let made = '';
  while (!isEnd(text[at])) {
    const c = text[at] ?? '';
    if (c === '"' || c === "'") {
      if (made !== '' && !made.endsWith('=')) return '引用符の使い方が複雑です';
      const q = quotedAt(text, at);
      if (typeof q === 'string') return q;
      return { word: { text: made + q.body, quoted: true }, next: q.next };
    }
    if (LOOSE.has(c)) return `「${c}」を使っていて、実行するまで中身が決まりません`;
    if (LOOKALIKE.test(c) || /[^\S \t\n]/.test(c)) return '紛らわしい文字が入っています';
    made += c;
    at++;
  }
  return made === '' ? null : { word: { text: made, quoted: false }, next: at };
}

export function parseCommand(source: string): Parsed {
  if (source.length > MAX_LENGTH) return no('コマンドが長すぎます');
  let text = source.replaceAll('\r\n', '\n');
  for (let m = ENCODING.exec(text); m !== null; m = ENCODING.exec(text)) {
    text = text.slice(m[0].length);
  }
  text = text.trim();
  if (text.split('').some((c) => (c < ' ' && c !== '\n' && c !== '\t') || c === '\u007F')) {
    return no('制御文字が入っています');
  }
  const commands: Command[] = [];
  let now: Command = { link: '', words: [], writes: [] };
  let at = 0;
  const cutAt = (link: Link): boolean => {
    if (now.words.length === 0) return false;
    commands.push(now);
    now = { link, words: [], writes: [] };
    return true;
  };
  while (at < text.length) {
    const c = text[at] ?? '';
    const pair = text.slice(at, at + 2);
    if (BLANK.has(c)) at++;
    else if (pair === '&&' || pair === '||') {
      if (!cutAt(pair)) return no('コマンドのつなぎ方が分かりません');
      at += 2;
    } else if (c === ';' || c === '|') {
      if (!cutAt(c)) return no('コマンドのつなぎ方が分かりません');
      at++;
    } else if (c === '\n') {
      // 空の行と、つなぎの直後の改行は読み飛ばす
      cutAt(';');
      at++;
    } else if (c === '&') return no('「&」を使っていて、何が動くか決められません');
    else {
      const into = /^[012]?>>?/.exec(text.slice(at));
      if (into !== null) {
        at += into[0].length;
        if (text.startsWith('&1', at) && isEnd(text[at + 2])) {
          at += 2;
          continue;
        }
        while (BLANK.has(text[at] ?? '')) at++;
        const nowhere = NOWHERE.exec(text.slice(at));
        if (nowhere !== null) {
          at += nowhere[0].length;
          continue;
        }
        const target = wordAt(text, at);
        if (target === null) return no('出力先が分かりません');
        if (typeof target === 'string') return no(target);
        now.writes.push(target.word);
        at = target.next;
        continue;
      }
      const w = wordAt(text, at);
      if (typeof w === 'string') return no(w);
      if (w === null) return no('読み取れない文字があります');
      now.words.push(w.word);
      at = w.next;
    }
  }
  if (now.words.length > 0) commands.push(now);
  else if (now.link === '&&' || now.link === '||' || now.link === '|' || now.writes.length > 0) {
    return no('コマンドが途中で終わっています');
  }
  return commands.length === 0 ? no('コマンドがありません') : { ok: true, commands };
}
