// Claude Codeの設定ファイル（settings.json）の permissions を読み、このアプリのルールに直す。
// 書き方が違うので、意味が広がらないように直す。直せないものは、理由を付けて「取り込まない」に回す。
// Claude Codeは、自分の拒否と確認のルールを、このアプリの判断とは別に当てはめ続ける。取り込まなくても、拒否はなくならない。
import { ruleName, ruleProblem, RULES_MAX } from '../../shared/rules.ts';
import type { RuleBody, RuleEffect, RulePreview, RuleTarget } from '../../shared/types.ts';
import { isJson } from '../common/json.ts';

export type ClaudeRules =
  | { ok: true; rules: RuleBody[]; unusable: RulePreview['unusable'] }
  | { ok: false; why: string };

export interface ClaudeSource {
  /** 利用者全体の設定か、フォルダの設定か。「/」で始まるパスの意味が変わる */
  where: 'user' | 'folder';
  /** 設定ファイルのあるフォルダ。利用者全体の設定で、「/」で始まるパスの元になる */
  dir: string;
  /** Windowsの書き方（//c/Users/...）を、ドライブの書き方に直す */
  windows: boolean;
}

const EFFECTS: readonly RuleEffect[] = ['deny', 'ask', 'allow'];
const SHELLS = new Set(['Bash', 'PowerShell']);
const WRITES = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
/** 場所を書いても、Claude Codeが当てはめない道具 */
const NO_PATH = new Set(['Write', 'NotebookEdit', 'MultiEdit', 'Glob', 'Grep']);

const NOT_OURS = 'このアプリが判断する操作ではありません。Claude Codeが、自分で当てはめます';
const NO_MCP = 'このアプリは、MCPを使いません';
const NO_EFFECT = 'Claude Codeでは効かない書き方です（ファイルのパスは、ReadかEditで書きます）';
const NO_NOT = '「!」で除く書き方は、取り込めません。除く前の広いルールだけが入ります';
const NO_WILD_HOST = '「*」を含むホスト名の許可は、このアプリでは範囲を決められません';
const SEARCH_ONLY = '探す操作だけのルールは、このアプリにはありません';

type Read = { body: RuleBody } | { skip: string } | { bad: string };

const body = (capability: RuleTarget, effect: RuleEffect, match: string[]): Read => {
  const made = { capability, effect, match: [...new Set(match)], exclude: [] };
  const problem = ruleProblem(made);
  if (problem === null) return { body: made };
  // 保存できない拒否と確認を落とすと、同じファイルの許可だけが残る
  return effect === 'allow'
    ? { skip: problem }
    : { bad: `保存できないルールがあります（${problem.replace(/。$/, '')}）` };
};

/** コマンドのパターン。Claude Codeでは、終わりの「 *」は、何も続かないコマンドにも合う */
function commands(spec: string): string[] {
  const text = spec.trim();
  if (text === '' || text === '*') return [];
  const p = text.endsWith(':*') ? `${text.slice(0, -2)} *` : text;
  return p.endsWith(' *') ? [p, p.slice(0, -2)] : [p];
}

/** フォルダを指す書き方は、その中のすべてに当てる */
const tail = (p: string): string => (p.endsWith('/') ? `${p}**` : p);

/** ファイルのパターン。許可は書かれた所だけに、拒否と確認は、どの深さにも当てる */
function paths(spec: string, effect: RuleEffect, { where, dir, windows }: ClaudeSource): string[] {
  const text = spec.trim().replaceAll('\\', '/');
  if (text.startsWith('//')) {
    const full = text.slice(1);
    const drive = /^\/([A-Za-z])(\/.*)$/.exec(full);
    return [
      tail(windows && drive !== null ? `${(drive[1] ?? '').toUpperCase()}:${drive[2]}` : full),
    ];
  }
  if (text === '~' || text.startsWith('~/')) return [tail(text)];
  if (text.startsWith('/')) {
    // 設定ファイルのある所から見た場所
    const from = where === 'user' ? `${dir.replaceAll('\\', '/')}/` : '';
    return [tail(`${from}${text.slice(1)}`)];
  }
  const plain = text.replace(/^\.\//, '');
  const rel = tail(plain);
  if (rel.startsWith('**/')) return [rel];
  // 区切りのない名前だけなら、どの深さにも合う。「./」を付けたものは、始めたフォルダの中だけ
  if (!text.includes('/')) return [`**/${rel}`];
  return effect === 'allow' ? [rel] : [rel, `**/${rel}`];
}

function hosts(spec: string, effect: RuleEffect): string[] | string {
  const host = /^domain:(.+)$/.exec(spec.trim())?.[1]?.trim() ?? '';
  if (host === '' || /[\s/]/.test(host)) return 'ホスト名の書き方（domain:名前）ではありません';
  // 拒否と確認は、ホストの名前に当てる。許可は、そのホストのページだけに当てる
  if (effect !== 'allow') return [host];
  if (host.includes('*')) return NO_WILD_HOST;
  return ['https', 'http'].flatMap((s) => [`${s}://${host}`, `${s}://${host}/*`]);
}

function ruleOf(text: string, effect: RuleEffect, source: ClaudeSource): Read {
  const m = /^([A-Za-z_*][\w*-]*)(?:\(([\s\S]*)\))?$/.exec(text.trim());
  if (m === null) {
    // 読めない拒否と確認を黙って落とすと、許可だけが残る
    return effect === 'allow'
      ? { skip: 'ルールの形（道具 か 道具(内容)）になっていません' }
      : { bad: `読めないルール「${text.slice(0, 80)}」があります` };
  }
  const [, tool = '', spec] = m;
  const all = spec === undefined;
  if (SHELLS.has(tool)) return body('shell', effect, all ? [] : commands(spec));
  if (tool.startsWith('mcp__')) return { skip: NO_MCP };
  if (!all && spec.trim().startsWith('!')) return { skip: NO_NOT };
  if (!all && NO_PATH.has(tool)) return { skip: NO_EFFECT };
  if (tool === 'Read') {
    // 読み取りの拒否は、Claude Codeでは、書き込みも止める
    const target = effect === 'deny' ? 'filesystem' : 'fs_read';
    return body(target, effect, all ? [] : paths(spec, effect, source));
  }
  if (WRITES.has(tool)) return body('fs_write', effect, all ? [] : paths(spec, effect, source));
  if (tool === 'Glob' || tool === 'Grep') return { skip: SEARCH_ONLY };
  if (tool === 'WebFetch') {
    if (all) return body('web_fetch', effect, []);
    const got = hosts(spec, effect);
    return typeof got === 'string' ? { skip: got } : body('web_fetch', effect, got);
  }
  if (tool === 'WebSearch')
    return all ? body('web_search', effect, []) : { skip: 'Web検索のルールには、内容を書けません' };
  return { skip: NOT_OURS };
}

/** そのほかの項目のうち、取り込まないことを見せておくもの */
const OTHERS: readonly [string, string][] = [
  ['defaultMode', 'このアプリでは、いつも、このアプリが操作の前に判断します'],
  ['additionalDirectories', '使うフォルダは、このアプリのワークスペースとして追加します'],
];

const bad = (why: string): ClaudeRules => ({ ok: false, why });

export function readClaudeRules(text: string, source: ClaudeSource): ClaudeRules {
  let top: unknown;
  try {
    top = JSON.parse(text);
  } catch {
    return bad('JSONとして読めません');
  }
  if (!isJson(top)) return bad('設定の形になっていません');
  const { permissions } = top;
  if (permissions === undefined) return bad('permissionsがありません');
  if (!isJson(permissions)) return bad('permissionsは、項目の集まりにしてください');
  const rules: RuleBody[] = [];
  const unusable: RulePreview['unusable'] = [];
  let count = 0;
  for (const effect of EFFECTS) {
    const list = permissions[effect];
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every((x): x is string => typeof x === 'string'))
      return bad(`${effect}は、文の一覧にしてください`);
    count += list.length;
    if (count > RULES_MAX) return bad(`ルールは${RULES_MAX}件までです`);
    for (const item of list) {
      const read = ruleOf(item, effect, source);
      if ('bad' in read) return bad(`${effect}に、${read.bad}`);
      if ('skip' in read)
        unusable.push({ text: `${effect} ${item}`.slice(0, 200), why: read.skip });
      else if (!rules.some((r) => ruleName(r) === ruleName(read.body))) rules.push(read.body);
    }
  }
  for (const [key, why] of OTHERS) {
    const value = permissions[key];
    if (value === undefined) continue;
    const shown = typeof value === 'string' ? value : JSON.stringify(value);
    unusable.push({ text: `${key}: ${shown}`.slice(0, 200), why });
  }
  return { ok: true, rules, unusable };
}
