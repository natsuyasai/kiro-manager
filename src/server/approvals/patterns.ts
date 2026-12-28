// ルールのパターンを当てはめる。書き方は、Kiroのpermissions.yamlに合わせる。
// 正規表現には直さない。長いパターンでも、文とパターンの長さの積より時間がかからない。

type Token =
  | { type: 'char'; c: string }
  /** 区切り以外の1文字 */
  | { type: 'one' }
  | { type: 'set'; not: boolean; ranges: [string, string][] }
  /** 区切りを越えない、何文字でも */
  | { type: 'star' }
  /** 何文字でも */
  | { type: 'any' }
  /** 0個以上のフォルダ。「**／」 */
  | { type: 'dirs' };

/** 「{a,b}」の広げ方に、限りをつける */
const BRANCHES = 200;

/** コマンドとURLでは、「*」だけが特別な文字 */
const flatTokens = (pattern: string): Token[] =>
  Array.from(pattern.replaceAll(/\*+/g, '*'), (c) =>
    c === '*' ? { type: 'any' } : { type: 'char', c },
  );

/** 対応する閉じかっこと、その間の区切り。なければnull */
function braceAt(p: string, from: number): { end: number; parts: string[] } | null {
  let depth = 0;
  let start = from + 1;
  const parts: string[] = [];
  for (let i = from; i < p.length; i++) {
    if (p[i] === '{') depth++;
    else if (p[i] === '}') {
      depth--;
      if (depth === 0) return { end: i, parts: [...parts, p.slice(start, i)] };
    } else if (p[i] === ',' && depth === 1) {
      parts.push(p.slice(start, i));
      start = i + 1;
    }
  }
  return null;
}

/** 「src/{a,b}」を「src/a」と「src/b」に分ける。多すぎる時は、広げずに文字として読む */
export function spread(pattern: string): string[] {
  let done = [pattern];
  for (;;) {
    const next = done.flatMap((p) => {
      for (let i = p.indexOf('{'); i !== -1; i = p.indexOf('{', i + 1)) {
        const hit = braceAt(p, i);
        if (hit !== null && hit.parts.length > 1) {
          return hit.parts.map((x) => p.slice(0, i) + x + p.slice(hit.end + 1));
        }
      }
      return [p];
    });
    if (next.length > BRANCHES) return done;
    if (next.length === done.length) return next;
    done = next;
  }
}

function setAt(p: string, from: number): { token: Token; next: number } | null {
  const end = p.indexOf(']', from + 2);
  if (end === -1 || p.slice(from, end).includes('/')) return null;
  const not = p[from + 1] === '!' || p[from + 1] === '^';
  const body = Array.from(p.slice(from + (not ? 2 : 1), end));
  if (body.length === 0) return null;
  const ranges: [string, string][] = [];
  for (let i = 0; i < body.length; i++) {
    const [a = '', dash, b] = body.slice(i);
    if (dash === '-' && b !== undefined) {
      ranges.push([a, b]);
      i += 2;
    } else ranges.push([a, a]);
  }
  return { token: { type: 'set', not, ranges }, next: end + 1 };
}

/** ファイルのパスでは、「*」は区切りを越えず、「**」は越える */
function pathTokens(p: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < p.length) {
    const c = p[i] ?? '';
    if (p.startsWith('**', i)) {
      while (p[i] === '*') i++;
      const last = tokens.at(-1);
      const starts = last === undefined || (last.type === 'char' && last.c === '/');
      if (starts && p[i] === '/') {
        tokens.push({ type: 'dirs' });
        i++;
      } else tokens.push({ type: 'any' });
      continue;
    }
    const set = c === '[' ? setAt(p, i) : null;
    if (set !== null) {
      tokens.push(set.token);
      i = set.next;
      continue;
    }
    if (c === '*') tokens.push({ type: 'star' });
    else if (c === '?') tokens.push({ type: 'one' });
    else tokens.push({ type: 'char', c });
    i++;
  }
  return tokens;
}

const inSet = (c: string, t: Token & { type: 'set' }): boolean =>
  t.ranges.some(([a, b]) => c >= a && c <= b) !== t.not;

/** 終わりまで、ちょうど合うか。どこまで読めたかを、1文字ずつ進める */
function matches(tokens: readonly Token[], text: string): boolean {
  let at = Array.from({ length: text.length + 1 }, (_, i) => i === 0);
  for (const t of tokens) {
    const next = Array.from({ length: text.length + 1 }, () => false);
    let seen = false;
    for (let i = 0; i <= text.length; i++) {
      const here = at[i] === true;
      const before = i > 0 ? (text[i - 1] ?? '') : '';
      const step = i > 0 && at[i - 1] === true;
      if (t.type === 'char') next[i] = step && before === t.c;
      else if (t.type === 'one') next[i] = step && before !== '/';
      else if (t.type === 'set') next[i] = step && before !== '/' && inSet(before, t);
      else if (t.type === 'star')
        next[i] = here || (i > 0 && next[i - 1] === true && before !== '/');
      else if (t.type === 'any') next[i] = here || (i > 0 && next[i - 1] === true);
      else next[i] = here || (seen && before === '/');
      seen ||= here;
    }
    at = next;
  }
  return at[text.length] === true;
}

/** コマンドかURLに合うか。「git *」は、引数のない「git」にも合う */
export function matchText(pattern: string, text: string, fold: boolean): boolean {
  const clean = pattern.trim().replaceAll(/\s+/g, ' ');
  const [p, t] = fold ? [clean.toLowerCase(), text.toLowerCase()] : [clean, text];
  return matches(flatTokens(p), t) || (p.endsWith(' *') && matches(flatTokens(p.slice(0, -2)), t));
}

/** 「/」区切りのパスに合うか。特別な文字のないパターンは、その中のものにも合う */
export function matchPath(pattern: string, file: string, fold: boolean): boolean {
  const [whole, f] = fold ? [pattern.toLowerCase(), file.toLowerCase()] : [pattern, file];
  return spread(whole.replace(/(?<=.)\/+$/, '')).some((p) => {
    if (matches(pathTokens(p), f)) return true;
    return !/[*?[\]{}]/.test(p) && f.startsWith(p.endsWith('/') ? p : `${p}/`);
  });
}
