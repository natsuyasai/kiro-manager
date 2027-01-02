// 許可の判断。自動で通すのは「作業フォルダの中の、ふつうのファイルを読む・書く」だけ。残りは必ず本人に聞く。
import path from 'node:path';
import {
  CHANGES,
  DELETES,
  doubtsAbout,
  HIDDEN,
  HISTORY,
  isHidden,
  NETWORK,
  weigh,
} from './auto.ts';
import type { Weighed } from './auto.ts';
import { inside, isUnder } from './inside.ts';
import { foldPath } from '../common/proc.ts';
import { asJson, asList, asText, dig, isText } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { KIND_LIST, KINDS, rangeName, rangeOf } from '../../shared/range.ts';
import type { AutoRange, OpKind } from '../../shared/types.ts';
import { gitPushes, kindsOf } from './kinds.ts';
import type { Found } from './kinds.ts';
import { strayCare, strayCommand, strayFile, strayNote, strayTell } from './namesakes.ts';
import type { Namesake } from './namesakes.ts';
import {
  allowsOne,
  allowsWhole,
  commandRule,
  fileRule,
  mayDeny,
  otherRule,
  searchRule,
  webRule,
} from './rules.ts';
import type { Decision, Placed } from './rules.ts';
import { MAX_LENGTH, parseCommand } from './shell.ts';

export type Verdict =
  | { auto: 'allow'; note: string }
  /** tellは、ツールに伝える理由。stopなら、別の方法で続けさせずに、続行できないと報告させる */
  | {
      auto: 'reject';
      note: string;
      kinds?: OpKind[];
      tell?: string;
      stop?: true;
      stray?: Namesake;
    }
  /** strayは、ワークスペースと同じ名前の別のフォルダ。許可したら、次からは聞かない */
  | { auto: null; care: string[]; stray?: Namesake };

export interface Scope {
  root: string;
  remember?: readonly string[];
  /** free: 中のファイルの編集を通す / ask: 編集は必ず聞く / read: 調べるだけなので編集は断る */
  edits?: 'free' | 'ask' | 'read';
  /** 読むだけなら聞かなくてよい、ほかのフォルダ */
  reads?: readonly string[];
  /** 何も指定しない時に、コマンドが始まる場所。なければroot */
  cwd?: string;
  /** 中のファイルを変える時に、必ず確認するフォルダ。作業に任せるワークスペース */
  fences?: readonly string[];
  /** ワークスペースと同じ名前の、別のフォルダ。ここに書いても、ワークスペースには入らない */
  namesakes?: readonly Namesake[];
  /** 今、作業がこのフォルダを変えている。同時に変えると、どちらの変更か分からなくなる */
  busy?: boolean;
  /** 変更前のバックアップがない。上書きするコマンドは、元に戻せない */
  noBackup?: boolean;
  /** 何も変えないと分かるコマンドは、聞かずに通す。そうしたコマンドも求めてくるツールで使う */
  calm?: boolean;
  /** 自動承認がオン */
  auto?: boolean;
  /** 自動承認の範囲。なければ、知っているコマンドだけ */
  range?: AutoRange;
  /** Gitの作業用コピーの中 */
  copy?: boolean;
  /** 利用者が決めたルール。アプリ全体と、このプロジェクトのもの */
  rules?: readonly Placed[];
  /** このアプリの記録のフォルダ。許可のルールがあっても、確認する */
  own?: string;
}

/** 許可の履歴に残す、自動承認の印 */
export const AUTO = '自動承認';
/** 範囲を広げたために許可か拒否をした時の、履歴の印。後ろに種類が付く */
const RANGE = '自動承認の範囲: ';

/** 今までと違う範囲が、この確認に効くか */
const widened = ({ auto, range }: Scope): AutoRange | null =>
  auto === true && range !== undefined && rangeName(range) !== 'known' ? range : null;

const named = (kinds: readonly OpKind[]): string =>
  KIND_LIST.filter((k) => kinds.includes(k))
    .map((k) => `「${KINDS[k].name}」`)
    .join('');

/** 範囲を広げていない時の拒否。初めの決まりどおり、別の方法では続けさせない */
const halt = (tell: string): { tell: string; stop: true } => ({ tell, stop: true });

const ruleTell = (wide: AutoRange | null, { note }: Decision): { tell: string; stop?: true } => {
  const tell = `利用者が決めた許可のルールで、この操作を拒否しました（${note}）。`;
  return wide === null ? halt(tell) : { tell };
};

/** プッシュの拒否を変えられる所。履歴と会話に出る */
const PUSH_SETTING = 'プロジェクト設定の「任せ方と自動承認」にある「1つずつ決める」で変えられます';

/** 範囲で拒否した。理由を伝えて、別の方法で続けさせる */
const refuse = (kinds: OpKind[], why: readonly string[]): Verdict => ({
  auto: 'reject',
  note: `${RANGE}${named(kinds)}は拒否`,
  kinds,
  tell: `${named(kinds)}に当たるため、この操作を拒否しました（${[...new Set(why)].join('。')}）。`,
});

export function commandOf(tool: Json): string | null {
  const c = dig(tool, 'rawInput', 'command') ?? dig(tool, 'rawInput', 'cmd');
  if (Array.isArray(c)) return c.join(' ');
  if (typeof c === 'string') return c;
  const title = tool['title'];
  return tool['kind'] === 'execute' && isText(title) ? title.replaceAll(/^`|`$/g, '') : null;
}

export function filesOf(tool: Json): string[] {
  const named = ['path', 'file_path', 'filePath'].map((k) => dig(tool, 'rawInput', k));
  const places = asList(tool['locations']).map((l) => dig(l, 'path'));
  const diffs = asList(tool['content'])
    .filter((c) => dig(c, 'type') === 'diff')
    .map((c) => dig(c, 'path'));
  const all = [...named, ...places, ...diffs].filter((f) => typeof f === 'string' && f !== '');
  return [...new Set(all.map(asText))];
}

// 編集機能は、操作の名前をcommandに入れて届ける
const EDIT_NAMES = /^(create|str_?replace|insert|append|write|view)$/i;

export function isCommand(tool: Json): boolean {
  if (tool['kind'] === 'execute') return true;
  const c = commandOf(tool);
  return c !== null && !(filesOf(tool).length > 0 && EDIT_NAMES.test(c));
}

// 「push」は、ファイルやブランチの名前にも、退避（git stash push）にも出てくる。
// git の後に、1つの言葉として書かれた時だけをプッシュとみなす。確かでない書き方は、断る側に倒す
const PUSH = /\bgit(\.exe)?["']?(?=\s)[^\n|;&]*?\s["']?(push|send-pack)["']?(?=$|[\s"'`;|&)>])/i;
/** 手元に退避するだけの git stash push。中に別のgitが隠れていない時だけ */
const isStash = (part: string): boolean =>
  /^git(\.exe)?\s+stash\s+push\b/i.test(part) &&
  !/[$`(]/.test(part) &&
  (part.match(/\bgit\b/gi) ?? []).length === 1;
const pushes = (text: string): boolean =>
  text.split(/[\n|;&]+/).some((part) => PUSH.test(part) && !isStash(part.trim()));

const NEVER: readonly [RegExp, string][] = [
  [/\bgh(\.exe)?\s+(pr|release|repo)\s+(create|merge|delete)/i, 'GitHubへの送信'],
];
/**
 * 注意に書き足す言葉。注意を出すかどうかは、これでは決めない。
 * 中身を読めないコマンドや、知らないコマンドに、分かる範囲で理由を足す
 */
const HINTS: readonly [RegExp, string][] = [
  [
    /\bgit(\.exe)?\b[^\n|;&]*\b(merge|rebase|reset|clean|checkout|switch|restore|stash|worktree|branch|remote|config|update-ref)\b/i,
    HISTORY,
  ],
  [
    // formatは、npm run format や --format にも出てくる。ドライブを初期化する書き方だけを見る
    /\b(rm|del|erase|rmdir|rd|remove-item|ri)\b|\bformat(\.com)?\s+[a-z]:/i,
    DELETES,
  ],
  [
    /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|npm\s+(i|install|publish)|npx|pip|winget|choco)\b/i,
    NETWORK,
  ],
  [
    /\b(iex|invoke-expression|-enc|-encodedcommand|start-process|runas|setx|reg|schtasks)\b/i,
    'PCの設定の変更や、別のプログラムの起動をすることがあります',
  ],
  [/\.(kiro|claude)\b/i, HIDDEN],
];

/** コミットメッセージの中の言葉を、コマンドと取り違えないように除く。読めないコマンドは、そのまま返す */
function withoutMessages(command: string): string {
  const parsed = parseCommand(command);
  if (!parsed.ok) return command;
  return parsed.commands
    .map(({ words, writes }) => {
      const text = [...words, ...writes].map((w) => w.text);
      if (!/^git(\.exe)?$/i.test(text[0] ?? '') || text[1] !== 'commit') return text.join(' ');
      return text.filter((_, i) => !/^(-m|-am|--message)$/.test(text[i - 1] ?? '')).join(' ');
    })
    .join('\n');
}

/** コマンドが実際に始まる場所と、いつもと違うところ */
interface Setting {
  at: string;
  /** 場所か環境変数が、作業のものと違う理由。同じならnull */
  odd: string | null;
  /** oddの種類 */
  kind: OpKind;
}

const PLACE_KEYS = ['cwd', 'working_dir', 'workingDir', 'workingDirectory', 'workdir'];

export function settingOf(tool: Json, root: string, base: string): Setting {
  const raw = asJson(tool['rawInput']);
  let at = base;
  let odd: string | null = null;
  let kind: OpKind = 'unknown';
  for (const key of PLACE_KEYS) {
    const given = raw[key];
    if (given === undefined || given === null || given === '') continue;
    if (!isText(given))
      return { at, odd: 'コマンドを実行するフォルダが分かりません', kind: 'outside' };
    at = path.resolve(base, given);
    if (foldPath(at) !== foldPath(root) && inside(root, at) === null) {
      return { at, odd: 'ワークスペースの外で始まるコマンドです', kind: 'outside' };
    }
  }
  const env = Object.keys(asJson(raw['env']));
  if (env.length > 0) odd = '環境変数を変えるコマンドです';
  // Gitの設定や、動かすプログラムの探し方を変えると、プッシュの止め方を外せる
  if (env.some((name) => /^(GIT_|PATH$|KIRO_)/i.test(name))) kind = 'guard';
  return { at, odd, kind };
}

const HIDDEN_NAME = /(^|[\s"'=:,;\\/(){}`$&|<>])\.(git|kiro|claude)(?=$|[\s"'=:,;\\/(){}`$&|<>])/i;
const NO_RULE = '許可のルールに合わないコマンドが含まれています';
const TOO_LONG = 'コマンドが長すぎて、内容を確かめられません';
/** 許可のルールがあっても、確認が残る種類 */
const KEPT: ReadonlySet<OpKind> = new Set(['guard', 'loss']);

const only = (why: string): Weighed => ({ doubts: [why], used: [], whole: false });

/** 安全と言い切れない理由と、合った許可のルール。自動承認のオンとオフで、同じ判断になる */
function weighTool(tool: Json, command: string, scope: Scope, { at, odd }: Setting): Weighed {
  const { rules = [], root, own } = scope;
  const raw = asJson(tool['rawInput']);
  // 画面に出す題名や、切れ目の分からない配列からは判断しない
  if (command === '' || (raw['command'] !== command && raw['cmd'] !== command))
    return only('コマンドの全文を受け取れませんでした');
  if (odd !== null) return only(odd);
  const reading = scope.edits === 'read';
  const parsed = parseCommand(command);
  if (!parsed.ok && rules.some((r) => r.effect === 'allow')) {
    const field = { root, cwd: at, reading, copy: scope.copy === true };
    // 設定と記録は、全文を書いたルールでも許可にならない
    const guarded =
      HIDDEN_NAME.test(command) || kindsOf(command, field).some((f) => f.kind === 'guard');
    const exact = reading || guarded ? null : allowsWhole(rules, command);
    return exact === null
      ? only(`許可のルールで判断できません。${parsed.why}`)
      : { doubts: [], used: [exact.note], whole: true };
  }
  const lossy = scope.noBackup === true;
  const ground = { root, cwd: at, reading, lossy, ...(own === undefined ? {} : { own }) };
  const weighed = weigh(command, ground, (c) => allowsOne(rules, c)?.note ?? null);
  if (weighed.used.length === 0) return weighed;
  // 設定と記録、包んだコマンドの中の元に戻せない操作は、ルールでは許可にならない
  const kept = kindsOf(
    command,
    { ...ground, copy: scope.copy === true },
    (c) => allowsOne(rules, c) !== null,
  ).filter((f) => KEPT.has(f.kind) && !f.ruled && !f.within);
  return { ...weighed, doubts: [...new Set([...weighed.doubts, ...kept.map((f) => f.why)])] };
}

/** 確認のカードに出す注意 */
function caresFor(seen: string, scope: Scope, { doubts, used, whole }: Weighed): string[] {
  const [rule] = used;
  const why = rule !== undefined && !whole ? [NO_RULE, ...doubts] : doubts;
  if (why.length === 0) return [];
  const care = [...why, ...HINTS.filter(([re]) => re.test(seen)).map(([, hint]) => hint)];
  if (scope.edits === 'read' && !care.includes(CHANGES)) {
    care.push('調査だけの作業です。何かを変更するコマンドなら拒否してください');
  }
  const [first = '', ...rest] = new Set(care);
  const lead = rule === undefined ? first : `${rule}に合いますが、確認します。${first}`;
  return [scope.auto === true ? `自動承認の対象外です。${lead}` : lead, ...rest];
}

/**
 * 長すぎるコマンド。読むのに時間がかかり、その間、ほかの確認も止まるので、読まずに決める。
 * 禁止に当たるかもしれない時は拒否し、ほかは確認する
 */
function judgeLong(command: string, scope: Scope): Verdict {
  const range = rangeOf(scope);
  const wide = widened(scope);
  const tell = { tell: `${TOO_LONG}。短いコマンドに分けてください。` };
  // 引用符などで切った書き方も、プッシュかもしれないものとして扱う
  if (range.push === 'deny' && /push|send-pack/i.test(command.replaceAll(/["'^\\`]/g, '')))
    return wide === null
      ? {
          auto: 'reject',
          note: 'プッシュかもしれない、長すぎるコマンドは拒否します',
          ...halt(`${TOO_LONG}。プッシュかもしれないため、拒否しました。`),
        }
      : { ...refuse(['push'], [TOO_LONG]), ...tell };
  const denied = mayDeny(scope.rules ?? [], command);
  if (denied !== null)
    return {
      auto: 'reject',
      note: `${TOO_LONG}。${denied.note}に当たるかもしれません`,
      ...(wide === null ? halt(tell.tell) : tell),
    };
  // 拒否にした種類に当たるかを、確かめられない
  if (wide !== null && KIND_LIST.some((k) => k !== 'push' && wide[k] === 'deny'))
    return { auto: 'reject', note: `${RANGE}長すぎるコマンドは拒否`, ...tell };
  return {
    auto: null,
    care: [scope.auto === true ? `自動承認の対象外です。${TOO_LONG}` : TOO_LONG],
  };
}

function judgeCommand(tool: Json, scope: Scope): Verdict {
  const { rules = [] } = scope;
  const command = commandOf(tool) ?? '';
  if (command.length > MAX_LENGTH) return judgeLong(command, scope);
  const seen = withoutMessages(command);
  const never =
    pushes(seen) || gitPushes(command) ? 'プッシュ' : NEVER.find(([re]) => re.test(seen))?.[1];
  const push = rangeOf(scope).push;
  const wide = widened(scope);
  if (never !== undefined && push === 'deny') {
    if (wide !== null) return refuse(['push'], [`${never}は、利用者が禁止しています`]);
    return {
      auto: 'reject',
      note: `${never}は、今の設定では拒否します。${PUSH_SETTING}`,
      ...halt(`${never}は、利用者の設定で拒否しています。`),
    };
  }
  const denied = commandRule(rules, 'deny', command);
  if (denied !== null) return { auto: 'reject', note: denied.note, ...ruleTell(wide, denied) };
  if (wide !== null) return judgeWide(tool, command, scope, wide, never !== undefined);
  const base = scope.cwd ?? scope.root;
  const setting = settingOf(tool, scope.root, base);
  const weighed = weighTool(tool, command, scope, setting);
  const care = caresFor(seen, scope, weighed);
  const asked = commandRule(rules, 'ask', command);
  if (asked !== null) return { auto: null, care: [asked.note, ...care] };
  const { doubts, used, whole } = weighed;
  // 拒否を外したプッシュも、確認なしでは通さない
  if (never !== undefined)
    return {
      auto: null,
      care: [`${never}です。変更が外へ送信されます`, ...care],
    };
  // 前に「次から確認しない」を選んだコマンドも、安全と言い切れなければ、もう一度確認する
  if (doubts.length > 0) return { auto: null, care };
  if (whole || scope.auto === true) return { auto: 'allow', note: used[0] ?? AUTO };
  // 覚えたのは、いつもの場所で動かすコマンド。別の場所では、同じ文でも別のことが起きる
  const usual = foldPath(path.resolve(setting.at)) === foldPath(path.resolve(base));
  if (usual && (scope.remember ?? []).includes(command)) {
    return { auto: 'allow', note: '「この作業では次から確認しない」を選んだコマンド' };
  }
  const { root } = scope;
  if (
    scope.calm === true &&
    doubtsAbout(command, { root, cwd: setting.at, reading: true }).length === 0
  )
    return { auto: 'allow', note: '何も変えないコマンド' };
  return { auto: null, care };
}

const strongest = (range: AutoRange, found: readonly Found[], effect: 'deny' | 'ask'): Found[] =>
  found.filter((f) => range[f.kind] === effect);

/** 広げた範囲での判断。拒否、確認のルール、許可のルール、範囲の確認、範囲の許可の順に強い */
function judgeWide(
  tool: Json,
  command: string,
  scope: Scope,
  range: AutoRange,
  push: boolean,
): Verdict {
  const { rules = [], root, own } = scope;
  const raw = asJson(tool['rawInput']);
  const setting = settingOf(tool, root, scope.cwd ?? root);
  const reading = scope.edits === 'read';
  const field = {
    root,
    cwd: setting.at,
    reading,
    lossy: scope.noBackup === true,
    copy: scope.copy === true,
    ...(own === undefined ? {} : { own }),
  };
  const known = command !== '' && (raw['command'] === command || raw['cmd'] === command);
  const used: string[] = [];
  const exact = known && !HIDDEN_NAME.test(command) ? allowsWhole(rules, command) : null;
  const found: Found[] = kindsOf(command, field, (c) => {
    const by = allowsOne(rules, c);
    if (by !== null) used.push(by.note);
    return by !== null;
  }).map((f) => (exact === null || f.kind === 'guard' ? f : { ...f, ruled: true }));
  const add = (kind: OpKind, why: string): void => {
    found.push({ kind, why, ruled: false, within: false });
  };
  if (push) add('push', '変更を外へ送信するコマンドです');
  if (!known) add('unknown', 'コマンドの全文を受け取れませんでした');
  if (setting.odd !== null) add(setting.kind, setting.odd);
  const denies = strongest(range, found, 'deny');
  if (denies.length > 0)
    return refuse(
      denies.map((f) => f.kind),
      denies.map((f) => f.why),
    );
  // 調査だけの作業では、何も変えないと言い切れないものは、任せていても通さない
  const plain = found.filter((f) => !f.within);
  if (reading && plain.some((f) => f.kind !== 'network')) {
    if (range.unknown !== 'ask')
      return {
        auto: 'reject',
        note: '調査だけの作業のため、変更するかもしれないコマンドは拒否します',
        tell: '調査だけの作業なので、何かを変えるかもしれないコマンドは拒否しました。',
      };
    return { auto: null, care: [CHANGES, ...plain.map((f) => f.why)] };
  }
  const asked = commandRule(rules, 'ask', command);
  const asks = strongest(range, plain, 'ask').filter((f) => !f.ruled);
  const why = [...new Set(asks.map((f) => `${KINDS[f.kind].name}: ${f.why}`))];
  if (asked !== null) return { auto: null, care: [asked.note, ...why] };
  if (why.length > 0) return { auto: null, care: why };
  const kinds = plain.filter((f) => !f.ruled).map((f) => f.kind);
  const [rule = exact?.note] = used;
  if (kinds.length === 0) return { auto: 'allow', note: rule ?? AUTO };
  return { auto: 'allow', note: `${RANGE}${named(kinds)}を許可` };
}

const NO_WAY_BACK = 'バックアップがなく、後で元に戻せません';
const DELETING = 'ファイルを削除しようとしています';
const MOVING = 'ファイルを移動しようとしています。元の場所からはなくなります';
const MAY_SEARCH = '読み取りを拒否か確認にしたファイルも、探すかもしれません';
/** 変更前のバックアップを作れなかった編集。1つずつ確認すると、利用者に伝えてある */
const unsaved = ({ edits, noBackup }: Scope): boolean => edits === 'ask' && noBackup === true;

/** ファイルなどの操作の種類。広げた範囲の時だけ使う */
function toolKinds(tool: Json, scope: Scope, ruledIn: boolean): Found[] {
  const kind = tool['kind'];
  const files = filesOf(tool);
  const out: Found[] = [];
  const add = (k: OpKind, why: string): void => {
    out.push({ kind: k, why, ruled: false, within: false });
  };
  if (files.some((f) => isProtected(f, scope)))
    add('guard', 'ツールかGitの設定か、このアプリの記録を使おうとしています');
  if (!ruledIn && files.some((f) => inside(scope.root, f) === null))
    add('outside', 'ワークスペースの外にあるファイルです');
  if (kind === 'delete' || kind === 'move') {
    add('delete', kind === 'move' ? MOVING : DELETING);
    if (scope.noBackup === true) add('loss', NO_WAY_BACK);
  }
  if (kind === 'edit' && unsaved(scope)) add('loss', NO_WAY_BACK);
  if (files.length === 0 || !['read', 'search', 'edit', 'delete', 'move'].includes(asText(kind)))
    add('unknown', '内容の分からない操作です');
  return out;
}

const one = (kind: OpKind, why: string): Found[] => [{ kind, why, ruled: false, within: false }];

function judgeToolWide(tool: Json, scope: Scope, range: AutoRange): Verdict {
  const flow = flowTool(tool);
  const web = webOf(tool);
  const allowed = ruled(tool, scope, 'allow');
  const found =
    flow !== null
      ? one('flow', 'ワークフローの操作です')
      : web === null
        ? toolKinds(tool, scope, allowed !== null)
        : allowed === null
          ? one('network', 'Webを使う操作です')
          : [];
  const denies = strongest(range, found, 'deny');
  if (denies.length > 0)
    return refuse(
      denies.map((f) => f.kind),
      denies.map((f) => f.why),
    );
  const asks = strongest(range, found, 'ask').map((f) => `${KINDS[f.kind].name}: ${f.why}`);
  if (asks.length > 0) return ask(...asks);
  const mixes = tool['kind'] !== 'read' && tool['kind'] !== 'search' ? mixing(tool, scope) : null;
  if (mixes !== null)
    // 任せる先があるので、止めずに、そちらへ進ませる
    return range.extra === 'allow'
      ? {
          auto: 'reject',
          note: `${RANGE}作業に任せるため拒否`,
          tell: `${mixes}。作業に任せてください。`,
        }
      : ask(mixes);
  if (allowed !== null) return { auto: 'allow', note: allowed.note };
  const kinds = found.map((f) => f.kind);
  return { auto: 'allow', note: kinds.length === 0 ? '自動' : `${RANGE}${named(kinds)}を許可` };
}

/** ほかの作業の変更と混ざる書き込みか。混ざらなければnull */
function mixing(tool: Json, scope: Scope): string | null {
  const files = filesOf(tool);
  if (
    (scope.fences ?? []).some((f) =>
      files.some((x) => inside(f, path.resolve(scope.root, x)) !== null),
    )
  )
    return 'ワークスペースの中のファイルです。そのワークスペースの作業に任せずに、直接変えようとしています';
  return scope.busy === true
    ? '作業が変更しているフォルダのファイルです。同時に変えると、変更が混ざります'
    : null;
}

/** Kiroが付けた、道具の名前 */
const namesOf = (tool: Json): string[] => {
  const meta = asJson(dig(tool, '_meta', 'kiro'));
  return [meta['toolId'], meta['toolName'], tool['title']].map((n) => asText(n).trim());
};

/** ワークフローを始める道具か、動いているものの計画を変える道具。なければnull */
export function flowTool(tool: Json): 'run' | 'update' | null {
  const hit = namesOf(tool)
    .map((n) => /^(run|update)[ _]workflow$/i.exec(n)?.[1]?.toLowerCase())
    .find((n) => n !== undefined);
  return hit === 'run' || hit === 'update' ? hit : null;
}

const ask = (...care: string[]): Verdict => ({ auto: null, care });

/** Webを使う操作の、ルールの対象と、当てはめる文 */
function webOf(tool: Json): { target: 'web_fetch' | 'web_search'; text: string } | null {
  const [url, query] = ['url', 'query'].map((k) => asText(dig(tool, 'rawInput', k)));
  // 題名は、ほかの操作にも付けられる。Kiroが付けた道具の名前だけを見る
  const names = namesOf({ ...tool, title: '' });
  if (names.some((n) => /^web[ _]?search$/i.test(n)))
    return { target: 'web_search', text: query ?? '' };
  if (tool['kind'] === 'fetch' || names.some((n) => /^web[ _]?fetch$/i.test(n)))
    return { target: 'web_fetch', text: url ?? '' };
  return null;
}

/** ファイルとWebの操作に合うルール。allowは、すべての対象が許可されている時だけ */
function ruled(tool: Json, scope: Scope, effect: 'deny' | 'ask' | 'allow'): Decision | null {
  const { rules = [], root } = scope;
  if (rules.length === 0) return null;
  const web = webOf(tool);
  if (web !== null) return webRule(rules, effect, web.target, web.text);
  const files = filesOf(tool);
  const kind = tool['kind'];
  const reading = kind === 'read' || kind === 'search';
  const writing = kind === 'edit' || kind === 'delete' || kind === 'move';
  if (files.length === 0 || !(reading || writing))
    return effect === 'allow' ? null : otherRule(rules, effect);
  const hits = files.map((f) => fileRule(rules, effect, reading ? 'fs_read' : 'fs_write', root, f));
  if (effect !== 'allow') return hits.find((h) => h !== null) ?? null;
  return hits.every((h) => h !== null) ? (hits[0] ?? null) : null;
}

/** GitかKiroの設定か、このアプリの記録か */
function isProtected(file: string, { root, own }: Scope): boolean {
  const full = path.resolve(root, file);
  const rel = inside(root, full);
  if (rel === null && own !== undefined)
    if (isUnder(own, full) || inside(own, full) !== null) return true;
  // Windowsは、名前の終わりの点と空白を無視する。「.claude.」も同じフォルダ
  return HIDDEN_NAME.test(rel ?? full) || isHidden((rel ?? full).replaceAll('\\', '/'));
}

/** 変えようとしている、ワークスペースと同じ名前の別のフォルダ */
function strayOf(tool: Json, { root, cwd = root, namesakes = [] }: Scope): Namesake | undefined {
  if (tool['kind'] === 'read' || tool['kind'] === 'search') return undefined;
  if (!isCommand(tool)) return strayFile(filesOf(tool), root, namesakes);
  const { at } = settingOf(tool, root, cwd);
  return strayCommand(commandOf(tool) ?? '', root, at, namesakes);
}

export function judge(tool: Json, scope: Scope): Verdict {
  const v = judgePlain(tool, scope);
  const stray = v.auto === 'reject' ? undefined : strayOf(tool, scope);
  if (stray === undefined) return v;
  // まだないフォルダは、名前だけを頼りに作ろうとしたもの。聞かずに断り、ワークスペースの作業に任せ直させる
  if (!stray.there)
    return { auto: 'reject', note: strayNote(stray), tell: strayTell(stray, true), stray };
  return { auto: null, care: [strayCare(stray), ...(v.auto === null ? v.care : [])], stray };
}

function judgePlain(tool: Json, scope: Scope): Verdict {
  const { root, edits = 'free', reads = [] } = scope;
  if (isCommand(tool)) return judgeCommand(tool, scope);
  const wide = widened(scope);
  const denied = ruled(tool, scope, 'deny');
  if (denied !== null) return { auto: 'reject', note: denied.note, ...ruleTell(wide, denied) };
  const flow = flowTool(tool);
  if (wide === null && flow === 'run') return ask('ワークフローを開始しようとしています');
  if (wide === null && flow === 'update')
    return ask('実行中のワークフローの計画を変えようとしています');
  const files = filesOf(tool);
  const kind = tool['kind'];
  const reading = kind === 'read' || kind === 'search';
  // 探す操作は、フォルダを指して届く。読むのを断るか確認するルールが、その中のファイルに当たるかもしれなければ、確認する
  const guarded =
    kind === 'search' && files.some((f) => searchRule(scope.rules ?? [], root, f) !== null);
  const whole = (r: string, f: string): boolean =>
    kind === 'search' && foldPath(path.resolve(root, f)) === foldPath(path.resolve(r));
  const within = (f: string): boolean =>
    [root, ...reads].some((r) => inside(r, f) !== null || whole(r, f));
  const readable = (f: string): boolean => within(f) && !guarded;
  if (edits === 'read' && (kind === 'edit' || kind === 'delete' || kind === 'move')) {
    return {
      auto: 'reject',
      note: '調査だけの作業のため、変更は自動で拒否します',
      ...halt('調査だけの作業なので、ファイルの変更は拒否しました。'),
    };
  }
  const asked = ruled(tool, scope, 'ask');
  if (asked !== null) return ask(asked.note);
  if (wide !== null) {
    const near = reading && files.length > 0 && files.every(readable);
    if (near) return { auto: 'allow', note: '自動' };
    const v = judgeToolWide(tool, scope, wide);
    return v.auto === 'allow' && guarded ? ask(MAY_SEARCH) : v;
  }
  if (webOf(tool) !== null) {
    const web = ruled(tool, scope, 'allow');
    return web === null ? ask() : { auto: 'allow', note: web.note };
  }
  if (files.length === 0) return ask();
  if (reading && files.every(readable)) {
    return { auto: 'allow', note: '自動' };
  }
  if (guarded && files.every(within)) return ask(MAY_SEARCH);
  const places = files.map((f) => inside(root, f));
  const allowed = ruled(tool, scope, 'allow');
  if (allowed !== null && files.some((f) => isProtected(f, scope)))
    return ask(
      `${allowed.note}に合いますが、ツールかGitの設定か、このアプリの記録なので確認します`,
    );
  if (reading && allowed !== null) return { auto: 'allow', note: allowed.note };
  if (places.includes(null) && allowed === null) return ask('ワークスペースの外にあるファイルです');
  if (places.some((p) => p !== null && isHidden(p))) {
    return ask('ツールの設定かGitの管理ファイルを変えようとしています');
  }
  const mixes = kind === 'read' ? null : mixing(tool, scope);
  if (mixes !== null) return ask(mixes);
  if (kind === 'delete') return ask(DELETING);
  if (kind === 'move') return ask(MOVING);
  const out = places.includes(null);
  if (kind === 'edit' && edits === 'free')
    return { auto: 'allow', note: out && allowed !== null ? allowed.note : '自動' };
  if (kind === 'edit' && unsaved(scope)) return ask(NO_WAY_BACK);
  // 自動承認でも、種類の分からない操作は確認する
  return kind === 'edit' && scope.auto === true && !out ? { auto: 'allow', note: AUTO } : ask();
}
