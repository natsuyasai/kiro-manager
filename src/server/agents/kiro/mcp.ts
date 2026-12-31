// MCPサーバーが登録されていないか、動いていないかを見る。
import { asJson, asText, dig, isJson, parseJson } from '../../common/json.ts';

/** 設定の中で有効になっているMCPサーバーの数。読めない時は-1 */
export function countMcp(text: string): number {
  const plain = text.replace(/^\uFEFF/, '').trim();
  if (plain === '') return 0;
  const json = parseJson(plain);
  if (!isJson(json)) return -1;
  const servers = Object.values(asJson(json['mcpServers']));
  return servers.filter((s) => dig(s, 'disabled') !== true).length;
}

const UP = /^(connected|running|ready|starting|connecting|initializ)/i;

const stateOf = (server: unknown): string => {
  const state = dig(server, 'status') ?? dig(server, 'state') ?? server;
  return typeof state === 'string' ? state : '';
};

/** Kiroからの知らせに出てくる、動いているMCPサーバーの名前 */
export function runningMcp(method: string, params: unknown): string[] {
  if (/server_initialized/.test(method)) {
    const name = dig(params, 'serverName');
    return [typeof name === 'string' ? name : '名前なし'];
  }
  if (!/mcp|commands\/available/i.test(method)) return [];
  const list =
    dig(params, 'mcpServers') ?? dig(params, 'servers') ?? dig(params, 'status', 'servers');
  const pairs: [string, unknown][] = Array.isArray(list)
    ? list.map((s, i) => [asText(dig(s, 'name') ?? dig(s, 'serverName')) || String(i), s])
    : Object.entries(asJson(list));
  return pairs.filter(([, s]) => UP.test(stateOf(s))).map(([name]) => name);
}
