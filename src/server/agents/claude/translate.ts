// Claude Codeの言葉を、共通の形（ACPの session/update）に直す。ここには状態を持たせない。
import os from 'node:os';
import path from 'node:path';
import { Fail } from '../../common/errors.ts';
import { asList, asText, dig, isText } from '../../common/json.ts';
import type { Json } from '../../common/json.ts';
import type { ModelItem } from '../../../shared/types.ts';

/** 任せた相手を始める道具。知らせと許可の求めで、名前が違う */
export const isDelegate = (name: string): boolean => name === 'Task' || name === 'Agent';

const file = (cwd: string, p: unknown): string => {
  const at = asText(p);
  if (at === '') return '';
  // 「~」は、Claude Codeがホームのフォルダに直す
  return /^~(?=$|[\\/])/.test(at) ? path.join(os.homedir(), at.slice(1)) : path.resolve(cwd, at);
};
/** 探す文が、始める場所とは別の所を指す時の、その行き先。書いた場所の中だけなら空 */
function reachOf(from: string, pattern: string): string {
  const all = pattern.replaceAll('\\', '/');
  const head = /^[^*?[\]{}()!]*/.exec(all)?.[0] ?? '';
  // 記号の後で上へ戻るか、並べた候補が別の所から始まる。どこへ着くか決められないので、外として扱う
  if (/(^|[/{,(|])(\.\.|~)(?=$|[/},)|])|[{,(|](\/|[a-z]:)/i.test(all.slice(head.length)))
    return path.parse(from).root;
  if (!/^(\/|~(?=$|\/)|[a-z]:)|(^|\/)\.\.(?=$|\/)/i.test(head)) return '';
  // 途中まで書いた名前は、行き先に数えない
  return file(from, head === all ? head : head.replace(/[^/]*$/, ''));
}
const diff = (at: string, oldText: string | null, newText: string): Json => ({
  type: 'diff',
  path: at,
  oldText,
  newText,
});

/** フォルダの中のスキルなら、その文のファイル。読むだけの操作として扱う */
function skillFile(root: string, name: string, exists: (p: string) => boolean): string | null {
  if (!/^[\w-]+$/.test(name)) return null;
  const at = path.join(root, '.claude', 'skills', name, 'SKILL.md');
  return exists(at) ? at : null;
}

export interface Where {
  /** 会話を始めたフォルダ */
  root: string;
  /** 今いるフォルダ。コマンドの中の cd は、次の操作まで残る */
  cwd: string;
  exists: (p: string) => boolean;
}

/** 道具の1回分を、共通の形にする。知らない道具は、種類の分からない操作になり、必ず確認する */
export function toolOf(name: string, input: Json, { root, cwd, exists }: Where): Json {
  const moved = path.resolve(cwd) === path.resolve(root) ? {} : { cwd };
  const at = file(cwd, input['file_path'] ?? input['notebook_path']);
  const base = path.basename(at);
  if (name === 'Bash' || name === 'PowerShell') {
    const command = asText(input['command']);
    // 隔離を外す指定などは、判断に使えるように残す
    return { title: command, kind: 'execute', rawInput: { ...input, command, ...moved } };
  }
  if (name === 'Read') return { title: `読む ${base}`, kind: 'read', rawInput: { path: at } };
  if (name === 'Glob' || name === 'Grep') {
    const from = file(cwd, input['path']) || path.resolve(cwd);
    const what = asText(input['pattern']);
    const to = name === 'Glob' ? reachOf(from, what) : '';
    const places = to === '' ? {} : { locations: [{ path: to }] };
    return { title: `探す ${what}`, kind: 'search', rawInput: { ...input, path: from }, ...places };
  }
  if (name === 'Write')
    return {
      title: `編集 ${base}`,
      kind: 'edit',
      rawInput: { path: at },
      content: [diff(at, null, asText(input['content']))],
    };
  if (name === 'Edit')
    return {
      title: `編集 ${base}`,
      kind: 'edit',
      rawInput: { path: at },
      content: [diff(at, asText(input['old_string']), asText(input['new_string']))],
    };
  if (name === 'NotebookEdit')
    return {
      title: `編集 ${base}`,
      kind: 'edit',
      rawInput: { path: at },
      content: [diff(at, null, asText(input['new_source']))],
    };
  if (name === 'WebFetch')
    return { title: 'Webのページを読む', kind: 'fetch', rawInput: input, ...named('web_fetch') };
  if (name === 'WebSearch')
    return { title: 'Webで探す', kind: 'fetch', rawInput: input, ...named('web_search') };
  if (name === 'Skill') {
    const skill = asText(input['skill']);
    const at = skillFile(root, skill, exists);
    return at === null
      ? { title: `スキル「${skill}」を使う`, kind: 'other', rawInput: input }
      : { title: `スキル「${skill}」を読む`, kind: 'read', rawInput: { path: at } };
  }
  return { title: name, kind: 'other', rawInput: input };
}
const named = (toolName: string): Json => ({ _meta: { kiro: { toolName } } });

/** 道具の結果の文 */
export function resultText(content: unknown): string {
  if (isText(content)) return content;
  return asList(content)
    .map((c) => asText(dig(c, 'text')))
    .filter((t) => t !== '')
    .join('\n');
}

/** 任せた相手の答え。付いてくる説明の枠は除く */
export function handedBack(m: Json, content: unknown): string {
  const own = resultText(dig(m, 'tool_use_result', 'content')).trim();
  if (own !== '') return own;
  const all = resultText(content);
  const body = /The report follows:\n([\s\S]*?)(?:\nagentId: [\s\S]*)?$/.exec(all)?.[1];
  return (body === undefined ? all : body.replaceAll(/^ {2}/gm, '')).trim();
}

/** 利用者の設定で決まるモデルを指す番号 */
export const OWN = 'default';

export function modelsIn(models: unknown): (ModelItem & { real: string })[] {
  return asList(models).flatMap((m) => {
    const id = asText(dig(m, 'value'));
    if (id === '') return [];
    const levels = asList(dig(m, 'supportedEffortLevels')).filter(isText);
    const real = asText(dig(m, 'resolvedModel'));
    const name = asText(dig(m, 'displayName')) || id;
    return [{ id, name, rate: null, levels, standard: '', real }];
  });
}

/** Claude Codeの使用量の分け方を、共通の分け方に寄せる。知らない種類は、数えない */
const SHARES: Record<string, string> = {
  system_prompt: 'contextFiles',
  custom_agents: 'contextFiles',
  // CLAUDE.mdなど、初めに読む文書
  memory_files: 'contextFiles',
  system_tools: 'tools',
  mcp_tools: 'tools',
  skills: 'tools',
  messages: 'kiroResponses',
};

/** コンテキスト使用量の内訳。会話（talk.ts）が読む、共通の形にする */
export function breakdownIn(usage: unknown): Json {
  const max = dig(usage, 'maxTokens');
  const shares: Record<string, number> = {};
  if (typeof max !== 'number' || !(max > 0)) return {};
  for (const c of asList(dig(usage, 'categories'))) {
    const key = SHARES[asText(dig(c, 'id'))];
    const tokens = dig(c, 'tokens');
    if (key === undefined || typeof tokens !== 'number' || !(tokens > 0)) continue;
    shares[key] = (shares[key] ?? 0) + (tokens / max) * 100;
  }
  return Object.fromEntries(Object.entries(shares).map(([k, percent]) => [k, { percent }]));
}

/** 初めの返事にある、エージェントの名前 */
export const agentsIn = (agents: unknown): string[] =>
  asList(agents)
    .map((a) => asText(dig(a, 'name')))
    .filter((name) => name !== '');

/** Claude Codeが返したエラーを、画面に出す理由に直す */
export function failureOf(kind: string, text: string): Fail {
  const detail = text.slice(0, 300);
  const all = `${kind} ${text}`;
  if (/authentication|oauth|\/login|log.?in|sign.?in|api key/i.test(all))
    return new Fail(
      'Claude Codeへのサインインが必要',
      `ターミナルで claude を開き、サインインしてから再開してください。${detail}`,
    );
  if (/rate.?limit|usage limit|limit reached|quota|billing|credit/i.test(all))
    return new Fail('Claude Codeの利用上限に達した', detail);
  return new Fail('Claude Codeがエラーを返した', detail);
}

/** 応答の終わり方を、共通の形にする */
export function stopOf(result: Json): string {
  if (asText(result['terminal_reason']).startsWith('aborted')) return 'cancelled';
  const stop = asText(result['stop_reason']);
  if (asText(result['subtype']) === 'error_max_turns') return 'max_turn_requests';
  return stop === 'max_tokens' || stop === 'refusal' ? stop : 'end_turn';
}

/** 初めの返事が、必要な守りを使えると答えているか */
export const guarded = (answer: unknown): boolean =>
  dig(answer, 'hooks_applied') === true && dig(answer, 'hook_on_failure_supported') === true;
