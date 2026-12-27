// 許可の判断。自動で通すのは「作業フォルダの中の、ふつうのファイルを読む・書く」だけ。残りは必ず本人に聞く。
import { whyAsk } from './auto.ts';
import { inside } from './inside.ts';
import { asJson, asList, asText, dig, isText } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { parseCommand } from './shell.ts';

export type Verdict =
  | { auto: 'allow'; note: string }
  | { auto: 'reject'; note: string }
  | { auto: null; care: string[]; canRemember: boolean };

export interface Scope {
  root: string;
  remember?: readonly string[];
  /** free: 中のファイルの編集を通す / ask: 編集は必ず聞く / read: 調べるだけなので編集は断る */
  edits?: 'free' | 'ask' | 'read';
  /** 読むだけなら聞かなくてよい、ほかのフォルダ */
  reads?: readonly string[];
  /** 自動承認がオンの時だけ。cwdはコマンドが始まる場所 */
  auto?: { cwd: string };
}

/** 許可の履歴に残す、自動承認の印 */
export const AUTO = '自動承認';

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

// Kiroの編集機能は、操作の名前をcommandに入れて届ける
const EDIT_NAMES = /^(create|str_?replace|insert|append|write|view)$/i;

export function isCommand(tool: Json): boolean {
  if (tool['kind'] === 'execute') return true;
  const c = commandOf(tool);
  return c !== null && !(filesOf(tool).length > 0 && EDIT_NAMES.test(c));
}

const NEVER: readonly [RegExp, string][] = [
  [/\bgit(\.exe)?\b[^\n|;&]*\bpush\b/i, 'プッシュ'],
  [/\bgh(\.exe)?\s+(pr|release|repo)\s+(create|merge|delete)/i, 'GitHubへの送信'],
];
const CARE: readonly [RegExp, string][] = [
  [
    /\bgit(\.exe)?\b[^\n|;&]*\b(merge|rebase|reset|clean|checkout|switch|restore|stash|worktree|branch|remote|config|update-ref)\b/i,
    'Gitの履歴や、コミットしていない変更を変えることがあります',
  ],
  [
    /\b(rm|del|erase|rmdir|rd|remove-item|ri|format)\b/i,
    'ファイルやフォルダを削除するコマンドです',
  ],
  [
    /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|npm\s+(i|install|publish)|npx|pip|winget|choco)\b/i,
    '外部との通信か、パッケージの追加をします',
  ],
  [
    /\b(iex|invoke-expression|-enc|-encodedcommand|start-process|runas|setx|reg|schtasks)\b/i,
    'PCの設定の変更や、別のプログラムの起動をすることがあります',
  ],
  [/\.kiro\b/i, 'Kiroの設定に触れることがあります'],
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

/** 自動承認がオンでも確認が必要な理由。なければnull */
function whyNotAuto(tool: Json, command: string, scope: Scope, cwd: string): string | null {
  const raw = asJson(tool['rawInput']);
  // 画面に出す題名や、切れ目の分からない配列からは判断しない
  if (raw['command'] !== command && raw['cmd'] !== command) {
    return 'コマンドの全文を受け取れませんでした';
  }
  if (Object.keys(asJson(raw['env'])).length > 0) return '環境変数を変えるコマンドです';
  let at = cwd;
  for (const key of ['cwd', 'working_dir', 'workingDir', 'workingDirectory', 'workdir']) {
    const given = raw[key];
    if (given === undefined || given === null || given === '') continue;
    if (!isText(given)) return 'コマンドを実行するフォルダが分かりません';
    if (given !== scope.root && inside(scope.root, given) === null) {
      return 'ワークスペースの外で始まるコマンドです';
    }
    at = given;
  }
  return whyAsk(command, { root: scope.root, cwd: at, reading: scope.edits === 'read' });
}

function judgeCommand(tool: Json, scope: Scope): Verdict {
  const command = commandOf(tool) ?? '';
  const seen = withoutMessages(command);
  const never = NEVER.find(([re]) => re.test(seen));
  if (never !== undefined) {
    return { auto: 'reject', note: `${never[1]}は、このアプリでは常に拒否します` };
  }
  if (command !== '' && (scope.remember ?? []).includes(command)) {
    return { auto: 'allow', note: '「この作業では次から確認しない」を選んだコマンド' };
  }
  const care = CARE.filter(([re]) => re.test(seen)).map(([, why]) => why);
  const canRemember = command !== '' && care.length === 0;
  if (scope.auto !== undefined) {
    const why = whyNotAuto(tool, command, scope, scope.auto.cwd);
    if (why === null) return { auto: 'allow', note: AUTO };
    return {
      auto: null,
      care: [...new Set([`自動承認の対象外です。${why}`, ...care])],
      canRemember,
    };
  }
  if (scope.edits === 'read') {
    care.push('調査だけの作業です。何かを変更するコマンドなら拒否してください');
  }
  return { auto: null, care, canRemember };
}

const ask = (...care: string[]): Verdict => ({ auto: null, care, canRemember: false });

export function judge(tool: Json, scope: Scope): Verdict {
  const { root, edits = 'free', reads = [] } = scope;
  if (isCommand(tool)) return judgeCommand(tool, scope);
  const files = filesOf(tool);
  const kind = tool['kind'];
  const reading = kind === 'read' || kind === 'search';
  if (edits === 'read' && (kind === 'edit' || kind === 'delete')) {
    return { auto: 'reject', note: '調査だけの作業のため、変更は自動で拒否します' };
  }
  if (files.length === 0) return ask();
  if (reading && files.every((f) => [root, ...reads].some((r) => inside(r, f) !== null))) {
    return { auto: 'allow', note: '自動' };
  }
  const places = files.map((f) => inside(root, f));
  if (places.includes(null)) return ask('ワークスペースの外にあるファイルです');
  if (places.some((p) => p !== null && /(^|\/)(\.git|\.kiro)(\/|$)/i.test(p))) {
    return ask('Kiroの設定かGitの管理ファイルを変えようとしています');
  }
  if (kind === 'delete') return ask('ファイルを削除しようとしています');
  if (kind === 'edit' && edits === 'free') return { auto: 'allow', note: '自動' };
  // 自動承認でも、種類の分からない操作は確認する
  return kind === 'edit' && scope.auto !== undefined ? { auto: 'allow', note: AUTO } : ask();
}
