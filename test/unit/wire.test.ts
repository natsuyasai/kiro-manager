// 画面へ渡す状態を、変わった部分だけにする送り方。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { pack } from '../../src/server/pack.ts';
import type { View } from '../../src/shared/types.ts';
import { haveText, LIVES, partsOf, readHave, Receiver } from '../../src/shared/wire.ts';
import type { Wire } from '../../src/shared/wire.ts';
import { words } from './arbitraries.ts';

const live = fc.option(fc.record({ live: words, quiet: fc.nat(9) }, { noNullPrototype: true }), {
  nil: null,
});
const task = fc.record(
  {
    id: fc.constantFrom('t1', 't2', 't3', 't4'),
    title: words,
    check: fc.option(fc.record({ out: words }, { noNullPrototype: true }), { nil: null }),
    act: live,
    talk: live,
    asking: fc.boolean(),
  },
  { noNullPrototype: true },
);
/** 形は本物より小さいが、分け方が見る所（作業と、そのほかの項目）は同じ */
const view = fc
  .record(
    {
      rev: fc.nat(5),
      of: fc.constantFrom('j1', 'j2'),
      msgs: fc.array(fc.record({ id: words, text: words }, { noNullPrototype: true }), {
        maxLength: 4,
      }),
      tasks: fc.uniqueArray(task, { selector: (t) => t.id, maxLength: 4 }),
      perms: fc.array(words, { maxLength: 3 }),
      main: live,
      // 値がない時は、項目ごとなくなる
      riskyDir: fc.option(words, { nil: undefined }),
      rootKept: fc.option(fc.record({ asked: words, why: words }, { noNullPrototype: true }), {
        nil: undefined,
      }),
    },
    { noNullPrototype: true },
  )
  // 送り方は、作業のほかの項目の中を見ない
  .map((v) => v as unknown as View);

/** JSONにして渡した後の形 */
const sent = (v: View): View => JSON.parse(JSON.stringify(v)) as View;
const wireOf = (v: View, have = ''): Wire => JSON.parse(pack(v, readHave(have))) as Wire;
const names = (w: Wire): string[] => Object.keys(w.parts).toSorted();

/** 動いていない作業が1つだけある状態 */
const titled = (title: string): View =>
  ({
    rev: 1,
    tasks: [{ id: 't1', title, act: null, talk: null, asking: false }],
  }) as unknown as View;

describe('変わった部分だけを渡す', () => {
  prop.prop([view, view, view])('何回合わせても、全部を受け取った時と同じになる', (a, b, c) => {
    const r = new Receiver();
    for (const v of [a, b, c, a]) expect(r.take(wireOf(v, r.have))).toStrictEqual(sent(v));
  });

  prop.prop([view, view])('届くのは、前と中身が違う部分だけ', (a, b) => {
    const r = new Receiver();
    r.take(wireOf(a));
    const [before, after] = [partsOf(sent(a)), partsOf(sent(b))];
    const changed = Object.keys(after).filter(
      (k) => after[k] !== undefined && JSON.stringify(after[k]) !== JSON.stringify(before[k]),
    );
    expect(names(wireOf(b, r.have))).toEqual(changed.toSorted());
  });

  prop.prop([view])('同じ内容なら、何も届かず、作業は前のものをそのまま使う', (a) => {
    const r = new Receiver();
    const first = r.take(wireOf(a));
    const again = wireOf(structuredClone(a), r.have);
    expect(again.parts).toEqual({});
    expect(r.take(again)?.tasks).toBe(first?.tasks);
  });

  prop.prop([view, view])('持っていない部分を省いた答えは、合わせない', (a, b) => {
    fc.pre(JSON.stringify(a) !== JSON.stringify(b));
    const r = new Receiver();
    r.take(wireOf(a));
    // bを持っている別の求めへの答え
    const forOther = wireOf(b, haveText(wireOf(b).sums));
    expect(r.take(forOther)).toBeNull();
    // 合わせなかった後も、持っている分は変わらない
    expect(r.take(wireOf(a, r.have))).toStrictEqual(sent(a));
  });

  test('Kiroが話している間に変わる分は、作業の記録とは別に届く', () => {
    const base = { id: 't1', title: '一覧', check: { out: '長い出力' }, asking: false };
    const at = (text: string): View =>
      ({
        rev: 1,
        tasks: [
          { ...base, act: { live: text }, talk: null },
          { ...base, id: 't2', act: null, talk: null },
        ],
      }) as unknown as View;
    const r = new Receiver();
    r.take(wireOf(at('書いて')));
    const next = wireOf(at('書いています'), r.have);
    expect(LIVES).toBe('lives');
    expect(names(next)).toEqual(['lives']);
    // 動いていない作業の分は、送らない
    expect(next.parts[LIVES]).toEqual([
      { id: 't1', act: { live: '書いています' }, talk: null, asking: false },
    ]);
    expect(r.take(next)).toStrictEqual(sent(at('書いています')));
  });

  test('動いていない作業の記録だけが変わった時も、新しい作業になる', () => {
    const r = new Receiver();
    const first = r.take(wireOf(titled('一覧')));
    const next = wireOf(titled('一覧と見出し'), r.have);
    expect(names(next)).toEqual(['tasks']);
    const now = r.take(next);
    expect(now).toStrictEqual(sent(titled('一覧と見出し')));
    expect(now?.tasks).not.toBe(first?.tasks);
  });

  test('印の1行は、読み戻すと同じになる', () => {
    const sums = { msgs: 'aB-_9', [LIVES]: 'x' };
    expect(Object.fromEntries(readHave(haveText(sums)))).toEqual(sums);
    expect(readHave('-').size).toBe(0);
    expect(readHave('').size).toBe(0);
    // 印のない組と、名前のない組は読まない
    expect(Object.fromEntries(readHave('a=1;b;=x;c=2=3'))).toEqual({ a: '1', c: '2=3' });
  });
});
