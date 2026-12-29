// 届いた内容の、変わっていない部分を使い回す。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import { share } from '../../src/ui/browser/share.ts';

const row = fc.record(
  { id: fc.constantFrom('a', 'b', 'c', 'd'), text: fc.string(), n: fc.nat(2) },
  { noNullPrototype: true },
);
const view = fc.oneof(
  fc.jsonValue(),
  fc.record(
    {
      rev: fc.nat(),
      rows: fc.uniqueArray(row, { selector: (r) => r.id }),
      more: fc.jsonValue(),
    },
    { noNullPrototype: true },
  ),
);

describe('変わっていない部分の使い回し', () => {
  prop.prop([view, view])('中身は、いつも新しく届いたものと同じ', (old, next) => {
    expect(share(old, next)).toStrictEqual(next);
  });
  prop.prop([view])('何も変わっていなければ、前のものをそのまま使う', (old) => {
    expect(share<unknown>(old, structuredClone(old))).toBe(old);
  });
  it('1つだけ変われば、ほかは前のものを使う', () => {
    const old = {
      rows: [
        { id: 'a', t: 1 },
        { id: 'b', t: 1 },
      ],
      rest: { x: [1, 2] },
    };
    const next = {
      rows: [
        { id: 'b', t: 1 },
        { id: 'c', t: 1 },
      ],
      rest: { x: [1, 2] },
    };
    const now = share(old, next);
    expect(now.rows[0]).toBe(old.rows[1]);
    expect(now.rest).toBe(old.rest);
    expect(now).toStrictEqual(next);
  });
});
