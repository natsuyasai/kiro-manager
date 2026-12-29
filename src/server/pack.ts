// 画面へ渡す状態を、部分ごとの文にして、画面が持っているものと同じ部分を省く。
import { createHash } from 'node:crypto';
import type { View } from '../shared/types.ts';
import { partsOf } from '../shared/wire.ts';

/** 中身から作る短い印。違う中身が同じ印になることは、まず起きない長さにしている */
const sumOf = (json: string): string =>
  createHash('sha256').update(json).digest('base64url').slice(0, 16);

/** haveは、画面が持っている部分の印。返すのは、そのまま送れるJSONの文 */
export function pack(view: View, have: ReadonlyMap<string, string>): string {
  const sums: string[] = [];
  const parts: string[] = [];
  for (const [name, value] of Object.entries(partsOf(view))) {
    // 値のない項目は、JSONにすると消える
    if (value === undefined) continue;
    const json = JSON.stringify(value);
    const sum = sumOf(json);
    const key = JSON.stringify(name);
    sums.push(`${key}:${JSON.stringify(sum)}`);
    if (have.get(name) !== sum) parts.push(`${key}:${json}`);
  }
  return `{"sums":{${sums.join(',')}},"parts":{${parts.join(',')}}}`;
}
