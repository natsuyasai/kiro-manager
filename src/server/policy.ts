// 許可の判断。自動で通すのは「作業フォルダの中の、ふつうのファイルを読む・書く」だけ。残りは必ず本人に聞く。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asList, asText, dig, isText } from './json.ts';
import type { Json } from './json.ts';
import { foldPath, WIN } from './proc.ts';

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
}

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

/** 先のない近道（リンク）でも、そこにあるとみなす */
function linkExists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** rootの中なら、rootからの場所。外か、分からない時はnull */
export function inside(root: string, file: string): string | null {
  try {
    const plain = /^file:/i.test(file) ? fileURLToPath(file) : file;
    let at = path.resolve(root, plain);
    // 別名の流し込み（ADS）は中とみなさない
    if (WIN && at.slice(2).includes(':')) return null;
    const rest: string[] = [];
    while (!fs.existsSync(at)) {
      // 行き先のないリンクも中とみなさない
      if (linkExists(at)) return null;
      rest.unshift(path.basename(at));
      at = path.dirname(at);
    }
    const real = path.join(fs.realpathSync.native(at), ...rest);
    const top = fs.realpathSync.native(root);
    if (!foldPath(real).startsWith(foldPath(top + path.sep))) return null;
    return path.relative(top, real).split(path.sep).join('/');
  } catch {
    return null;
  }
}

const NEVER: readonly [RegExp, string][] = [
  [/\bgit(\.exe)?\b[^\n|;&]*\bpush\b/i, 'プッシュ'],
  [/\bgh(\.exe)?\s+(pr|release|repo)\s+(create|merge|delete)/i, 'GitHubへの送信'],
];
const CARE: readonly [RegExp, string][] = [
  [
    /\bgit(\.exe)?\b[^\n|;&]*\b(merge|rebase|reset|clean|checkout|switch|restore|stash|worktree|branch|remote|config|update-ref)\b/i,
    'Gitの履歴や変更を変えることがあります',
  ],
  [/\b(rm|del|erase|rmdir|rd|remove-item|ri|format)\b/i, '何かを消すコマンドです'],
  [
    /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|npm\s+(i|install|publish)|npx|pip|winget|choco)\b/i,
    '外との通信か、部品の追加をします',
  ],
  [
    /\b(iex|invoke-expression|-enc|-encodedcommand|start-process|runas|setx|reg|schtasks)\b/i,
    'PCの設定や別のプログラムに触れることがあります',
  ],
  [/\.kiro\b/i, 'Kiroの設定に触れることがあります'],
];

function judgeCommand(command: string, remember: readonly string[], reading: boolean): Verdict {
  const never = NEVER.find(([re]) => re.test(command));
  if (never !== undefined) {
    return { auto: 'reject', note: `${never[1]}は、この道具では許可しません` };
  }
  if (command !== '' && remember.includes(command)) {
    return { auto: 'allow', note: 'この作業の間は許可、と選んだコマンド' };
  }
  const care = CARE.filter(([re]) => re.test(command)).map(([, why]) => why);
  const canRemember = command !== '' && care.length === 0;
  if (reading) care.push('調べるだけの作業です。何かを変えるコマンドなら断ってください');
  return { auto: null, care, canRemember };
}

const ask = (...care: string[]): Verdict => ({ auto: null, care, canRemember: false });

export function judge(tool: Json, scope: Scope): Verdict {
  const { root, remember = [], edits = 'free', reads = [] } = scope;
  if (isCommand(tool)) return judgeCommand(commandOf(tool) ?? '', remember, edits === 'read');
  const files = filesOf(tool);
  const kind = tool['kind'];
  const reading = kind === 'read' || kind === 'search';
  if (edits === 'read' && (kind === 'edit' || kind === 'delete')) {
    return { auto: 'reject', note: '調べるだけの作業なので、変更は断ります' };
  }
  if (files.length === 0) return ask();
  if (reading && files.every((f) => [root, ...reads].some((r) => inside(r, f) !== null))) {
    return { auto: 'allow', note: '自動' };
  }
  const places = files.map((f) => inside(root, f));
  if (places.includes(null)) return ask('始めた場所の外のファイルです');
  if (places.some((p) => p !== null && /(^|\/)(\.git|\.kiro)(\/|$)/i.test(p))) {
    return ask('Kiroの設定かGitの管理ファイルを変えようとしています');
  }
  if (kind === 'delete') return ask('ファイルを消そうとしています');
  return kind === 'edit' && edits === 'free' ? { auto: 'allow', note: '自動' } : ask();
}
