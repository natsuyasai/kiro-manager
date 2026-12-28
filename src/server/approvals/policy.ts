// 許可の判断。自動で通すのは「作業フォルダの中の、ふつうのファイルを読む・書く」だけ。残りは必ず本人に聞く。
import path from 'node:path';
import { CHANGES, DELETES, doubtsAbout, HIDDEN, HISTORY, NETWORK } from './auto.ts';
import { inside } from './inside.ts';
import { foldPath } from '../common/proc.ts';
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
  /** 何も指定しない時に、コマンドが始まる場所。なければroot */
  cwd?: string;
  /** 中のファイルを変える時に、必ず確認するフォルダ。作業に任せるワークスペース */
  fences?: readonly string[];
  /** 今、作業がこのフォルダを変えている。同時に変えると、どちらの変更か分からなくなる */
  busy?: boolean;
  /** 変更前のバックアップがない。上書きするコマンドは、元に戻せない */
  noBackup?: boolean;
  /** 自動承認がオン */
  auto?: boolean;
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
  [/\.kiro\b/i, HIDDEN],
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
}

const PLACE_KEYS = ['cwd', 'working_dir', 'workingDir', 'workingDirectory', 'workdir'];

export function settingOf(tool: Json, root: string, base: string): Setting {
  const raw = asJson(tool['rawInput']);
  let at = base;
  let odd: string | null = null;
  for (const key of PLACE_KEYS) {
    const given = raw[key];
    if (given === undefined || given === null || given === '') continue;
    if (!isText(given)) return { at, odd: 'コマンドを実行するフォルダが分かりません' };
    at = path.resolve(base, given);
    if (foldPath(at) !== foldPath(root) && inside(root, at) === null) {
      return { at, odd: 'ワークスペースの外で始まるコマンドです' };
    }
  }
  if (Object.keys(asJson(raw['env'])).length > 0) odd = '環境変数を変えるコマンドです';
  return { at, odd };
}

/** 安全と言い切れない理由。自動承認のオンとオフで、同じ判断になる。空なら安全とみなす */
function doubts(tool: Json, command: string, scope: Scope, { at, odd }: Setting): string[] {
  const raw = asJson(tool['rawInput']);
  // 画面に出す題名や、切れ目の分からない配列からは判断しない
  if (command === '' || (raw['command'] !== command && raw['cmd'] !== command)) {
    return ['コマンドの全文を受け取れませんでした'];
  }
  if (odd !== null) return [odd];
  return doubtsAbout(command, {
    root: scope.root,
    cwd: at,
    reading: scope.edits === 'read',
    lossy: scope.noBackup === true,
  });
}

function judgeCommand(tool: Json, scope: Scope): Verdict {
  const command = commandOf(tool) ?? '';
  const seen = withoutMessages(command);
  const never = pushes(seen) ? 'プッシュ' : NEVER.find(([re]) => re.test(seen))?.[1];
  if (never !== undefined) {
    return { auto: 'reject', note: `${never}は、このアプリでは常に拒否します` };
  }
  const base = scope.cwd ?? scope.root;
  const setting = settingOf(tool, scope.root, base);
  const why = doubts(tool, command, scope, setting);
  if (why.length > 0) {
    // 前に「次から確認しない」を選んだコマンドも、安全と言い切れなければ、もう一度確認する
    const care = [...why, ...HINTS.filter(([re]) => re.test(seen)).map(([, hint]) => hint)];
    if (scope.edits === 'read' && !care.includes(CHANGES)) {
      care.push('調査だけの作業です。何かを変更するコマンドなら拒否してください');
    }
    const [first = '', ...rest] = new Set(care);
    const lead = scope.auto === true ? `自動承認の対象外です。${first}` : first;
    return { auto: null, care: [lead, ...rest], canRemember: false };
  }
  if (scope.auto === true) return { auto: 'allow', note: AUTO };
  // 覚えたのは、いつもの場所で動かすコマンド。別の場所では、同じ文でも別のことが起きる
  const usual = foldPath(path.resolve(setting.at)) === foldPath(path.resolve(base));
  if (usual && (scope.remember ?? []).includes(command)) {
    return { auto: 'allow', note: '「この作業では次から確認しない」を選んだコマンド' };
  }
  return { auto: null, care: [], canRemember: usual };
}

/** ワークフローを始める道具か、動いているものの計画を変える道具。なければnull */
export function flowTool(tool: Json): 'run' | 'update' | null {
  const meta = asJson(dig(tool, '_meta', 'kiro'));
  const names = [meta['toolId'], meta['toolName'], tool['title']].map(asText);
  const hit = names
    .map((n) => /^(run|update)[ _]workflow$/i.exec(n.trim())?.[1]?.toLowerCase())
    .find((n) => n !== undefined);
  return hit === 'run' || hit === 'update' ? hit : null;
}

const ask = (...care: string[]): Verdict => ({ auto: null, care, canRemember: false });

export function judge(tool: Json, scope: Scope): Verdict {
  const { root, edits = 'free', reads = [] } = scope;
  if (isCommand(tool)) return judgeCommand(tool, scope);
  const flow = flowTool(tool);
  if (flow === 'run') return ask('ワークフローを開始しようとしています');
  if (flow === 'update') return ask('実行中のワークフローの計画を変えようとしています');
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
  if (
    kind !== 'read' &&
    (scope.fences ?? []).some((f) => files.some((x) => inside(f, path.resolve(root, x)) !== null))
  )
    return ask(
      'ワークスペースの中のファイルです。そのワークスペースの作業に任せずに、直接変えようとしています',
    );
  if (kind !== 'read' && scope.busy === true)
    return ask('作業が変更しているフォルダのファイルです。同時に変えると、変更が混ざります');
  if (kind === 'delete') return ask('ファイルを削除しようとしています');
  if (kind === 'edit' && edits === 'free') return { auto: 'allow', note: '自動' };
  // 自動承認でも、種類の分からない操作は確認する
  return kind === 'edit' && scope.auto === true ? { auto: 'allow', note: AUTO } : ask();
}
