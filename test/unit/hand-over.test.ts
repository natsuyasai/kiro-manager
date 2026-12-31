import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  fromUser,
  handOver,
  isFromUser,
  MAX_NEWS,
  MAX_NEWS_CHARS,
} from '../../src/server/agents/lead-prompts.ts';

const news = fc.string({ maxLength: 40 }).map((s) => `作業の知らせ ${s}`);
const said = fc.string({ maxLength: 40 }).map((s) => fromUser(s, 'loose', null));
const inbox = fc.array(fc.oneof(news, said), { maxLength: 200 });

describe('ためた知らせを、まとめて渡す時の上限', () => {
  prop.prop([inbox])('利用者の文は1つも落とさず、順も変えない', (all) => {
    const out = handOver(all);
    expect(out.filter(isFromUser)).toEqual(all.filter(isFromUser));
    // 省いたことを伝える1行のほかは、元の並びのまま
    let at = 0;
    for (const text of out.filter((t) => all.includes(t))) {
      at = all.indexOf(text, at) + 1;
      expect(at).toBeGreaterThan(0);
    }
  });

  prop.prop([inbox])('省いた数を1行で伝え、渡す知らせは上限まで', (all) => {
    const out = handOver(all);
    const total = all.filter((t) => !isFromUser(t)).length;
    const dropped = Math.max(0, total - MAX_NEWS);
    const lines = out.filter((t) => !all.includes(t));
    expect(lines).toEqual(dropped === 0 ? [] : [expect.stringContaining(`${dropped}件`)]);
    expect(out.length).toBe(all.length - dropped + lines.length);
    // 残すのは、新しいほう
    if (total > 0) expect(out).toContain(all.findLast((t) => !isFromUser(t)));
  });

  test('少なければ、そのまま渡す', () => {
    const all = ['知らせ1', fromUser('はい', 'loose', null), '知らせ2'];
    expect(handOver(all)).toEqual(all);
  });

  test('長い知らせが続いても、合わせた長さを上限までにし、いちばん新しいものは必ず渡す', () => {
    const long = 'あ'.repeat(MAX_NEWS_CHARS / 2 + 1);
    const mine = fromUser('急ぎです', 'loose', null);
    const out = handOver([`1${long}`, mine, `2${long}`, `3${long}`]);
    expect(out).toEqual([expect.stringContaining('2件'), mine, `3${long}`]);
    expect(handOver([`1${long}${long}`])).toEqual([`1${long}${long}`]);
  });
});
