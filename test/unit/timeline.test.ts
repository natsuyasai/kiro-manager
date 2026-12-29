import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { PANE, paneWidth } from '../../src/shared/states.ts';
import { nameIn, shifted, timeline } from '../../src/shared/timeline.ts';
import type { Item } from '../../src/shared/timeline.ts';
import type { Message, Turn } from '../../src/shared/types.ts';

const at = (n: number): string => new Date(1_700_000_000_000 + n * 1000).toISOString();
const message = (id: string, n: number, o: Partial<Message> = {}): Message => ({
  id,
  project: 'j1',
  who: 'main',
  to: 'user',
  text: id,
  bad: '',
  at: at(n),
  ...o,
});
const chose = (id: string, n: number, text: string): Message =>
  message(id, n, { who: 'manager', to: 'main', text, asked: at(n) });
const turn = (id: string, n: number): Turn => ({
  id,
  project: 'j1',
  projectName: '',
  task: id,
  kind: 'task',
  label: '',
  title: '',
  since: at(n),
});
const ids = (messages: Message[], turns: Turn[]): string[] =>
  timeline(messages, turns).map((i) => i.id);

const timeOf = (i: Item): string => {
  if (i.kind === 'card') return i.turn.since;
  return (i.kind === 'quiet' ? i.messages[0] : i.message)?.at ?? '';
};

describe('会話に並べる順番', () => {
  test('起きた順に並べ、同じ時刻なら、出来事の下にカードを置く', () => {
    expect(ids([message('a', 1), message('b', 5)], [turn('x', 5), turn('y', 3)])).toEqual([
      'a',
      'y',
      'b',
      'x',
    ]);
  });

  test('答えた記録は、答えた時刻ではなく、カードのあった所に置く', () => {
    const before = [message('a', 1), message('b', 5)];
    const answered = message('done', 9, { who: 'manager', to: 'main', asked: at(3) });
    expect(ids(before, [turn('x', 3)])).toEqual(['a', 'x', 'b']);
    expect(ids([...before, answered], [])).toEqual(['a', 'done', 'b']);
  });

  test('メインセッションに関わらないやり取りは、会話に出さない', () => {
    const kiro = message('k', 2, { who: 't1', to: 'manager' });
    const order = message('o', 1, { who: 'manager', to: 't1' });
    expect(ids([order, kiro, message('u', 3, { who: 'user', to: 'main' })], [])).toEqual(['u']);
  });

  test('渡す順が変わらない限り、いつも同じ順で、何も失わない', () => {
    const times = fc.array(fc.nat(20), { maxLength: 30 });
    void fc.assert(
      fc.property(times, times, (a, b) => {
        const messages = a.map((n, i) => message(`m${i}`, n));
        const turns = b.map((n, i) => turn(`t${i}`, n));
        const items = timeline(messages, turns);
        expect(items).toEqual(timeline(messages, turns));
        expect(items.map((i) => i.id).toSorted()).toEqual(
          [...messages, ...turns].map((x) => x.id).toSorted(),
        );
        const seen = items.map(timeOf);
        expect(seen).toEqual(seen.toSorted());
      }),
    );
  });
});

describe('確認のいらない進行の記録', () => {
  test('続いた分だけを1つにまとめ、間に会話かカードがあれば分ける', () => {
    const quiet = (id: string, n: number): Message => message(id, n, { quiet: true });
    const items = timeline(
      [quiet('a', 1), quiet('b', 2), message('c', 3), quiet('d', 4), quiet('e', 6)],
      [turn('x', 5)],
    );
    expect(
      items.map((i) => (i.kind === 'quiet' ? i.messages.map((m) => m.id).join('+') : i.id)),
    ).toEqual(['a+b', 'c', 'd', 'x', 'e']);
  });

  test('許可したコマンドはまとめ、拒否したものと、ほかの答えは、1行ずつ残す', () => {
    const items = timeline(
      [
        chose('a', 1, '作業「x」のコマンドを許可しました: npm test'),
        chose('b', 2, '作業「x」のコマンドを許可しました（次から確認しない）: npm test'),
        chose('c', 3, '作業「x」のコマンドを拒否しました: npm test'),
        chose('d', 4, '計画「x」を承認しました。'),
        chose('e', 5, 'メインセッションの操作を許可しました: a.md'),
      ],
      [],
    );
    expect(
      items.map((i) => (i.kind === 'quiet' ? i.messages.map((m) => m.id).join('+') : i.id)),
    ).toEqual(['a+b', 'c', 'd', 'e']);
    expect(items.at(-1)?.kind).toBe('quiet');
  });

  test('まとめても、何も失わず、順番も変わらない。隣り合うまとまりはない', () => {
    const list = fc.array(fc.record({ n: fc.nat(20), quiet: fc.boolean() }), { maxLength: 30 });
    void fc.assert(
      fc.property(list, fc.array(fc.nat(20), { maxLength: 10 }), (a, b) => {
        const messages = a.map(({ n, quiet }, i) => message(`m${i}`, n, { quiet }));
        const turns = b.map((n, i) => turn(`t${i}`, n));
        const items = timeline(messages, turns);
        const flat = items.flatMap((i) =>
          i.kind === 'quiet' ? i.messages.map((m) => m.id) : i.id,
        );
        const loud = messages.map((m) => ({ ...m, quiet: false }));
        expect(flat).toEqual(timeline(loud, turns).map((i) => i.id));
        expect(items.some((i, k) => i.kind === 'quiet' && items[k + 1]?.kind === 'quiet')).toBe(
          false,
        );
      }),
    );
  });
});

describe('出来事の文の中の、作業の名前', () => {
  test('いちばん外の「」を取り出す', () => {
    expect(nameIn('作業「A」を再開しました。')).toEqual({
      before: '作業「',
      name: 'A',
      after: '」を再開しました。',
    });
    expect(nameIn('作業「「注文」を直す」を再開')?.name).toBe('「注文」を直す');
    for (const text of ['名前なし', '作業「閉じていない', '」逆「'])
      expect(nameIn(text)).toBeNull();
  });

  test('分けた文をつなぐと、元の文に戻る', () => {
    void fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom('「', '」', 'a', 'あ') }), (text) => {
        const parts = nameIn(text);
        if (parts === null) return;
        expect(parts.before + parts.name + parts.after).toBe(text);
        expect(parts.before.endsWith('「') && parts.after.startsWith('」')).toBe(true);
      }),
    );
  });
});

test('詳細の幅は、いつも決めた範囲の整数になる', () => {
  expect([0, 500.4, 5000].map(paneWidth)).toEqual([PANE.min, 500, PANE.max]);
  void fc.assert(
    fc.property(fc.double({ noNaN: true }), (n) => {
      const width = paneWidth(n);
      expect(Number.isInteger(width) && width >= PANE.min && width <= PANE.max).toBe(true);
    }),
  );
});

describe('カードが動いたか', () => {
  test('上のカードが消えるか、順番が変わると、動いている', () => {
    expect(shifted(['a', 'b'], ['b'])).toBe(true);
    expect(shifted(['a', 'b', 'c'], ['a', 'c'])).toBe(true);
    expect(shifted(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(shifted(['a', 'b', 'c'], ['c', 'x'])).toBe(true);
  });
  test('下のカードが消えても、カードが増えても、何もなくなっても、動いていない', () => {
    expect(shifted(['a', 'b'], ['a'])).toBe(false);
    expect(shifted(['a'], ['a', 'b'])).toBe(false);
    expect(shifted(['b'], ['a', 'b'])).toBe(false);
    expect(shifted(['a'], ['b'])).toBe(false);
    expect(shifted(['a', 'b'], [])).toBe(false);
    expect(shifted([], ['a'])).toBe(false);
  });
  test('同じ並びなら動いていない。初めのカードを消すと、残りがあれば必ず動いている', () => {
    void fc.assert(
      fc.property(fc.uniqueArray(fc.string({ minLength: 1 }), { maxLength: 8 }), (ids) => {
        expect(shifted(ids, ids)).toBe(false);
        expect(shifted(ids, ids.slice(1))).toBe(ids.length > 1);
      }),
    );
  });
});
