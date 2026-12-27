// 外から届いたJSONを、形を確かめながら読むための小さな道具。
export type Json = Record<string, unknown>;

export const isJson = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const asJson = (v: unknown): Json => (isJson(v) ? v : {});
export const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
export const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

/** 入れ子の中を順にたどる。途中がなければundefined */
export function dig(v: unknown, ...keys: string[]): unknown {
  let now = v;
  for (const key of keys) now = asJson(now)[key];
  return now;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
