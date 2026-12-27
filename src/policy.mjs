// 許可の判断。自動で通すのは「作業フォルダの中の、ふつうのファイルを読む・書く」だけ。残りは必ず本人に聞く。
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { WIN } from './proc.mjs';
export const cmdOf = t => { const c = t.rawInput?.command ?? t.rawInput?.cmd; return Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? c : t.kind === 'execute' && t.title ? String(t.title).replace(/^`|`$/g, '') : null; };
export const filesOf = t => [...new Set([t.rawInput?.path, t.rawInput?.file_path, t.rawInput?.filePath, ...(t.locations || []).map(l => l?.path), ...(Array.isArray(t.content) ? t.content : []).filter(c => c?.type === 'diff').map(c => c.path)].filter(x => typeof x === 'string' && x))];
const EDIT = /^(create|str_?replace|insert|append|write|view)$/i;
export const isCommand = t => { const c = cmdOf(t); return t.kind === 'execute' || (c !== null && !(filesOf(t).length && EDIT.test(c))); };
export function inside(root, f) {
  try {
    if (/^file:/i.test(f)) f = fileURLToPath(f);
    let a = path.resolve(root, f), rest = [];
    if (WIN && /:/.test(a.slice(2))) return null;                       // 別名の流し込み（ADS）は中とみなさない
    while (!fs.existsSync(a)) { try { fs.lstatSync(a); return null; } catch {} rest.unshift(path.basename(a)); const up = path.dirname(a); if (up === a) return null; a = up; }   // 行き先のないリンクも中とみなさない
    const n = s => WIN ? s.toLowerCase() : s, real = path.join(fs.realpathSync.native(a), ...rest), r = fs.realpathSync.native(root);
    return n(real).startsWith(n(r + path.sep)) ? path.relative(r, real).split(path.sep).join('/') : null;
  } catch { return null; }
}
const NEVER = [[/\bgit(\.exe)?\b[^\n|;&]*\bpush\b/i, 'プッシュ'], [/\bgh(\.exe)?\s+(pr|release|repo)\s+(create|merge|delete)/i, 'GitHubへの送信']];
const CARE = [[/\bgit(\.exe)?\b[^\n|;&]*\b(merge|rebase|reset|clean|checkout|switch|restore|stash|worktree|branch|remote|config|update-ref)\b/i, 'Gitの履歴や変更を変えることがあります'], [/\b(rm|del|erase|rmdir|rd|remove-item|ri|format)\b/i, '何かを消すコマンドです'], [/\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|npm\s+(i|install|publish)|npx|pip|winget|choco)\b/i, '外との通信か、部品の追加をします'], [/\b(iex|invoke-expression|-enc|-encodedcommand|start-process|runas|setx|reg|schtasks)\b/i, 'PCの設定や別のプログラムに触れることがあります'], [/\.kiro\b/i, 'Kiroの設定に触れることがあります']];
export function judge(t, { root, remember = [] }) {
  if (isCommand(t)) {
    const c = cmdOf(t) || '';
    for (const [re, n] of NEVER) if (re.test(c)) return { auto: 'reject', note: `${n}は、この道具では許可しません` };
    const care = CARE.filter(([re]) => re.test(c)).map(x => x[1]);
    if (c && remember.includes(c)) return { auto: 'allow', note: 'この作業の間は許可、と選んだコマンド' };
    return { auto: null, care, canRemember: !!c && !care.length };
  }
  const f = filesOf(t), rel = f.map(x => inside(root, x));
  if (f.length && rel.every(x => x !== null)) {
    if (t.kind === 'read' || t.kind === 'search') return { auto: 'allow' };
    const special = rel.some(x => /^(\.git|\.kiro)(\/|$)/i.test(x));
    if (t.kind === 'edit' && !special) return { auto: 'allow' };
    return { auto: null, care: special ? ['Kiroの設定かGitの管理ファイルを変えようとしています'] : t.kind === 'delete' ? ['ファイルを消そうとしています'] : [] };
  }
  return { auto: null, care: f.length ? ['作業フォルダの外のファイルです'] : [] };
}
