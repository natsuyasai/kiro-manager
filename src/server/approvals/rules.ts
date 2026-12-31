// 利用者のルールを、Kiroが求めてきた操作に当てはめる。
// 迷う時に緩めないため、拒否と確認は広く、許可は狭く当てはめる。
import path from 'node:path';
import { EFFECT_LABEL } from '../../shared/rules.ts';
import type { Rule, RuleEffect, RuleTarget } from '../../shared/types.ts';
import { foldPath, WIN } from '../common/proc.ts';
import { homeDir, realAhead } from '../projects/place.ts';
import { matchPath, matchText, spread } from './patterns.ts';
import { parseCommand } from './shell.ts';
import { bare, readings, rough } from './wraps.ts';
import type { Command, Word } from './shell.ts';

/** どこで決めたルールか */
export type Placed = Rule & { of: 'app' | 'project' };

/** 1つの対象の書き方。sureはその対象だと言い切れるもの、wideは、そう読めるかもしれないものまで含む */
interface Forms {
  sure: string[];
  wide: string[];
}
/** wideなら、大文字と小文字を区別せず、合うかもしれないものまで合うとみなす */
type Matcher = (pattern: string, form: string, wide: boolean) => boolean;
const textMatcher: Matcher = (pattern, form, wide) => matchText(pattern, form, WIN || wide);

/** 履歴と確認のカードに出す、決め手になったルール */
export const RULE = 'ルール: ';
export function ruleNote({ effect, match, of }: Placed, hit = match[0] ?? 'すべて'): string {
  return `${RULE}${EFFECT_LABEL[effect]}「${hit}」（${of === 'app' ? 'アプリ全体' : 'このプロジェクト'}）`;
}

const WIDE_TARGETS: readonly RuleTarget[] = ['all', 'builtin'];
const covers = (rule: Placed, target: RuleTarget): boolean =>
  rule.capability === target ||
  WIDE_TARGETS.includes(rule.capability) ||
  (rule.capability === 'filesystem' && (target === 'fs_read' || target === 'fs_write'));

/** 合ったパターン。合わなければnull */
function hitOf(rule: Placed, target: RuleTarget, forms: Forms, match: Matcher): string | null {
  if (!covers(rule, target)) return null;
  const strict = (p: string): boolean =>
    forms.sure.length > 0 && forms.sure.every((f) => match(p, f, false));
  const loose = (p: string): boolean =>
    [...forms.sure, ...forms.wide].some((f) => match(p, f, true));
  const [takes, spares] = rule.effect === 'allow' ? [strict, loose] : [loose, strict];
  if (rule.exclude.some(spares)) return null;
  if (rule.match.length > 0) return rule.match.find(takes) ?? null;
  return rule.effect === 'allow' && forms.sure.length === 0 ? null : 'すべて';
}

export interface Decision {
  rule: Placed;
  note: string;
}
function decide(
  rules: readonly Placed[],
  effect: RuleEffect,
  target: RuleTarget,
  forms: readonly Forms[],
  match: Matcher,
): Decision | null {
  for (const rule of rules) {
    if (rule.effect !== effect) continue;
    for (const f of forms) {
      const hit = hitOf(rule, target, f, match);
      if (hit !== null) return { rule, note: ruleNote(rule, hit) };
    }
  }
  return null;
}

// ── コマンド ──
const quote = ({ text, quoted }: Word): string =>
  quoted && /\s|^$/.test(text) ? `"${text}"` : text;
const join = (words: readonly string[]): string => words.join(' ').replaceAll(/\s+/g, ' ').trim();

const formsOf = (c: Command): Forms => {
  const plain = c.words.map((w) => w.text);
  const [program = ''] = plain;
  const quoted = c.words.map(quote);
  // 「npm.cmd」は「npm」と同じ。パスを付けて書いたものは、別のプログラムかもしれない
  const short = /[\\/]/.test(program) ? program : bare(program);
  const sure =
    c.words[0]?.quoted === true || /^[A-Za-z_]\w*=/.test(program)
      ? []
      : [join([short, ...quoted.slice(1)])];
  return { sure, wide: readings(plain) };
};

/** 許可のルールに書く、そのコマンドだけに合う文。言い切れない書き方ならnull */
export const plainForm = (c: Command): string | null => formsOf(c).sure[0] ?? null;

/** 拒否か確認のルールのうち、このコマンドに合うもの。つないだコマンドは、どれか1つでも合えば当たる */
export function commandRule(
  rules: readonly Placed[],
  effect: 'deny' | 'ask',
  command: string,
): Decision | null {
  const parsed = parseCommand(command);
  const forms = parsed.ok
    ? parsed.commands.map(formsOf)
    : [{ sure: [], wide: [command.trim(), ...rough(command)] }];
  return decide(rules, effect, 'shell', forms, textMatcher);
}

/** 当てはめる時に消えることがある文字を除いて、小文字にそろえる */
const folded = (text: string): string => text.replaceAll(/["'^\\`]/g, '').toLowerCase();

/**
 * 長すぎて読めないコマンドに、当たるかもしれない拒否のルール。
 * パターンの言葉がすべて入っていれば、当たるとみなす。当たるものを、見落とさない側に倒している
 */
export function mayDeny(rules: readonly Placed[], command: string): Decision | null {
  const text = folded(command);
  const hits = (pattern: string): boolean =>
    folded(pattern)
      .split(/[\s*]+/)
      .every((word) => text.includes(word));
  for (const rule of rules) {
    if (rule.effect !== 'deny' || !covers(rule, 'shell')) continue;
    if (rule.match.length === 0) return { rule, note: ruleNote(rule) };
    const hit = rule.match.find(hits);
    if (hit !== undefined) return { rule, note: ruleNote(rule, hit) };
  }
  return null;
}

/** つないだうちの1つを許可するルール */
export const allowsOne = (rules: readonly Placed[], c: Command): Decision | null =>
  decide(rules, 'allow', 'shell', [formsOf(c)], textMatcher);

/** 読み切れないコマンドでも、全文がそのまま書いてあるルールなら許可する */
export function allowsWhole(rules: readonly Placed[], command: string): Decision | null {
  const text = command.trim();
  const rule = rules.find(
    (r) =>
      r.effect === 'allow' && covers(r, 'shell') && r.match.includes(text) && !text.includes('*'),
  );
  return rule === undefined ? null : { rule, note: ruleNote(rule, text) };
}

/** Kiro自身が、書かれたとおりに当てはめた時に、このコマンドがルールに当たるか */
export const literally = (rules: readonly Placed[], effect: RuleEffect, command: string): boolean =>
  rules.some(
    (r) =>
      r.effect === effect &&
      covers(r, 'shell') &&
      (r.match.length === 0 || r.match.some((p) => matchText(p, command, false))) &&
      !r.exclude.some((p) => matchText(p, command, false)),
  );

// ── ファイル ──
const slashes = (p: string): string => (WIN ? p.replaceAll('\\', '/') : p);
const isFull = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:\//.test(p);

/** パターンを、フォルダの中からの場所か、完全なパスにそろえる */
function anchored(pattern: string, root: string): string {
  const p = pattern.replaceAll('\\', '/').replace(/^\.\//, '');
  const home = slashes(homeDir());
  if (p === '~' || p.startsWith('~/')) return home + p.slice(1);
  if (!p.startsWith('../')) return p;
  return path.posix.normalize(`${slashes(root)}/${p}`);
}

function fileForms(root: string, file: string): Forms {
  const top = realAhead(path.resolve(root));
  const seen = path.resolve(root, file);
  const real = realAhead(seen);
  const relOf = (from: string, to: string): string | null =>
    foldPath(to).startsWith(foldPath(from + path.sep)) ? slashes(path.relative(from, to)) : null;
  const rel = relOf(top, real);
  const other = relOf(path.resolve(root), seen);
  const wide = [seen, real].map(slashes);
  return {
    sure: [slashes(real)],
    wide: [
      ...wide,
      ...wide.map((p) => p.replace(/^[a-z]:/i, '')),
      ...[rel, other].filter((p) => p !== null),
    ],
  };
}

/** relは、フォルダの中からの場所。外ならnull。完全なパスで書いていない許可は、フォルダの中だけに効く */
const filePattern =
  (root: string, rel: string | null): Matcher =>
  (pattern, form, wide) => {
    const p = anchored(pattern, root);
    const fold = WIN || wide;
    if (isFull(p)) return matchPath(p, form, fold);
    return (rel !== null && matchPath(p, rel, fold)) || (wide && matchPath(`**/${p}`, form, fold));
  };

export function fileRule(
  rules: readonly Placed[],
  effect: RuleEffect,
  target: 'fs_read' | 'fs_write',
  root: string,
  file: string,
): Decision | null {
  const forms = fileForms(root, file);
  const top = realAhead(path.resolve(root));
  const real = realAhead(path.resolve(root, file));
  const within = foldPath(real).startsWith(foldPath(top + path.sep));
  const rel = within ? slashes(path.relative(top, real)) : null;
  return decide(rules, effect, target, [forms], filePattern(root, rel));
}

/** パターンが、フォルダか、その中のどれかに合うことがあるか。迷う時は、あるとみなす */
function reaches(pattern: string, dir: string): boolean {
  const names = dir.split('/');
  return spread(pattern.replace(/(?<=.)\/+$/, '')).some((p) => {
    const parts = p.split('/');
    for (const [i, name] of names.entries()) {
      const part = parts[i];
      // パターンのほうが短い。フォルダの上を指していて、中にも合うかもしれない
      if (part === undefined || part.includes('**')) return true;
      if (!matchPath(part, name, true)) return false;
    }
    return true;
  });
}

/**
 * フォルダの中を探す操作に、当たるかもしれない、読み取りの拒否か確認のルール。
 * 探す操作は、フォルダを指して届くので、中のファイルに合うルールを、フォルダの名前だけでは見つけられない。
 * 完全なパスで書いていないパターンは、どの深さのフォルダにも合うので、いつも当たるとみなす
 */
export function searchRule(rules: readonly Placed[], root: string, dir: string): Decision | null {
  const { wide } = fileForms(root, dir);
  for (const rule of rules) {
    if (rule.effect === 'allow' || !covers(rule, 'fs_read')) continue;
    if (rule.match.length === 0) return { rule, note: ruleNote(rule) };
    const hit = rule.match.find((m) => {
      const p = anchored(m, root);
      return !isFull(p) || wide.some((form) => isFull(form) && reaches(p, form));
    });
    if (hit !== undefined) return { rule, note: ruleNote(rule, hit) };
  }
  return null;
}

// ── そのほか ──
/**
 * URLが指す、サイトの名前。ポート、利用者名、終わりの「.」を付けても、同じサイトに届く。
 * 拒否と確認が、そうした書き方を見落とさないようにする。読めなければ、何も足さない
 */
function hostsOf(text: string): string[] {
  const typed = text.trim();
  for (const url of [typed, `https://${typed}`]) {
    try {
      const { hostname } = new URL(url);
      if (hostname !== '') return [...new Set([hostname, hostname.replace(/\.+$/, '')])];
    } catch {
      // 次の読み方を試す
    }
  }
  return [];
}

export function webRule(
  rules: readonly Placed[],
  effect: RuleEffect,
  target: 'web_fetch' | 'web_search',
  text: string,
): Decision | null {
  const plain = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const wide =
    target === 'web_fetch' ? [plain, plain.split(/[/?#]/)[0] ?? '', ...hostsOf(text)] : [];
  return decide(rules, effect, target, [{ sure: text === '' ? [] : [text], wide }], textMatcher);
}

/** 何をするか分からない操作。すべてに当たるルールの、拒否と確認だけを使う */
export function otherRule(rules: readonly Placed[], effect: 'deny' | 'ask'): Decision | null {
  const rule = rules.find(
    (r) => r.effect === effect && WIDE_TARGETS.includes(r.capability) && r.match.length === 0,
  );
  return rule === undefined ? null : { rule, note: ruleNote(rule) };
}

export { afterOptions, bare, readings, rough } from './wraps.ts';
