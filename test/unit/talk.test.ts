// 作業の会話を1本に並べる決まり。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { clipped, joined } from '../../src/server/agents/spoken.ts';
import { entriesIn, entriesOf, wayText } from '../../src/shared/talk.ts';
import type { Entry } from '../../src/shared/talk.ts';
import type { Mark, Message, TalkView } from '../../src/shared/types.ts';

const message = (o: Partial<Message>): Message => ({
  id: 'm',
  project: 'j1',
  who: 't1',
  to: 'manager',
  text: '',
  bad: '',
  at: '2026-01-01T00:00:00Z',
  ...o,
});
const tool = (pos: number, id: string, status = 'completed'): Mark => ({
  pos,
  tool: { id, title: id, status },
});
const talk = (text: string, marks: Mark[] = []): TalkView => ({
  text,
  marks,
  steps: [],
  steers: null,
  canCut: true,
});
const brief = (entries: readonly Entry[]): string[] =>
  entries.map((e) =>
    e.kind === 'text'
      ? e.text
      : e.kind === 'tools'
        ? `[${e.tools.map((t) => `${t.id}:${t.status}`).join(',')}]`
        : `${e.kind}:${e.id}`,
  );
const before = (s: { raw: string }, m: Mark): string => s.raw.slice(0, m.pos);
const REPORT = '```report\n{ "v": 1, "key": "k" }\n```';

describe('作業の会話', () => {
  test('返事、続けた操作、指示を、起きた順に分ける', () => {
    const marks = [tool(2, 'a'), tool(2, 'b'), { pos: 4, note: 'o' }, tool(4, 'c')];
    const order = message({ id: 'o', who: 'user', to: 't1' });
    const entries = entriesIn('x', { text: '読む直す終わり', marks }, () => order);
    expect(brief(entries)).toEqual([
      '読む',
      '[a:completed,b:completed]',
      '直す',
      'order:o',
      '[c:completed]',
      '終わり',
    ]);
  });

  test('枠は見せず、枠の後に続く返事は残す', () => {
    const text = `前\n${REPORT}\n後\n\n――― 聞き直し ―――\n\n${REPORT}`;
    expect(brief(entriesIn('x', { text, marks: [] }, () => undefined))).toEqual(['前\n\n後']);
    const half = { id: 't1', talk: talk('前\n```rep') };
    expect(brief(entriesOf([], half))).toEqual(['前']);
  });

  test('終わった応答の、終わっていない操作は、途中で終了とする。今の応答では変えない', () => {
    const past = message({ marks: [tool(0, 'a', 'in_progress'), tool(0, 'b', 'failed')] });
    const task = { id: 't1', talk: talk('', [tool(0, 'c', 'in_progress')]) };
    expect(brief(entriesOf([past], task))).toEqual(['[a:left,b:failed]', '[c:in_progress]']);
  });

  test('段の会話と作業の会話は、混ざらない', () => {
    const all = [
      message({ id: 'a', text: '全体' }),
      message({ id: 'b', who: 't1:s1', task: 't1', step: 's1', text: '段1' }),
      message({ id: 'c', who: 't1:s2', task: 't1', step: 's2', text: '段2' }),
      message({ id: 'd', who: 'user', to: 't1', step: 's1', text: '段1へ' }),
      message({ id: 'e', who: 'main', to: 'user', text: '中央' }),
      message({ id: 'f', who: 't11', text: '別の作業' }),
    ];
    expect(brief(entriesOf(all, { id: 't1', talk: null }, 's1'))).toEqual(['段1', 'order:d']);
    expect(brief(entriesOf(all, { id: 't1', talk: null }))).toEqual(['全体', 'order:d']);
  });

  const marks = fc.array(
    fc.record({ pos: fc.nat(30), note: fc.constantFrom('o1', 'o2', 'gone') }),
    {
      maxLength: 4,
    },
  );
  prop.prop([marks, marks, fc.boolean()])(
    '送った指示は、どこに入っていても、1回ずつ必ず並ぶ',
    (past, now, running) => {
      const once = new Map<string, { pos: number; note: string }>(
        [...past, ...(running ? now : [])].map((m) => [m.note, m]),
      );
      const kept = (list: Mark[]): Mark[] =>
        list.filter((m) => 'note' in m && once.get(m.note) === m).toSorted((a, b) => a.pos - b.pos);
      const orders = ['o1', 'o2'].map((id) => message({ id, who: 'user', to: 't1', text: id }));
      const said = message({ id: 'r', text: 'あ'.repeat(30), marks: kept(past) });
      const live = running ? talk('い'.repeat(30), kept(now)) : null;
      const out = brief(entriesOf([...orders, said], { id: 't1', talk: live }));
      expect(out.filter((x) => x.startsWith('order:')).toSorted()).toEqual([
        'order:o1',
        'order:o2',
      ]);
      expect(out.filter((x) => /^[あい]+$/.test(x)).join('')).toBe(
        'あ'.repeat(30) + (running ? 'い'.repeat(30) : ''),
      );
    },
  );

  test('届き方の文は、止まっている間は「再開すると渡す」になる', () => {
    expect(wayText(message({ way: 'sent' }), true)).toContain('今の操作が終わると');
    expect(wayText(message({ way: 'sent' }), false)).toContain('再開すると');
    expect(wayText(message({}), true)).toBe('');
  });
});

describe('応答の記録', () => {
  const part = fc
    .tuple(fc.string({ maxLength: 20 }), fc.array(fc.nat(20), { maxLength: 4 }))
    .map(([raw, at]) => ({
      raw,
      marks: at
        .map((n) => Math.min(n, raw.length))
        .toSorted((a, b) => a - b)
        .map((pos, i) => tool(pos, `${i}`)),
    }));

  prop.prop([fc.array(part, { maxLength: 4 })])('つないでも、操作は同じ文の後ろにある', (parts) => {
    const all = joined(parts, '／');
    const shown = parts.filter((p) => p.raw.trim() !== '' || p.marks.length > 0);
    const wanted = shown.flatMap((p) => p.marks.map((m) => before(p, m)));
    expect(all.marks).toHaveLength(wanted.length);
    expect(all.marks.every((m, i) => before(all, m).endsWith(wanted[i] ?? ''))).toBe(true);
  });

  prop.prop([part, fc.integer({ min: 1, max: 20 })])(
    '短くしても、残った操作の後ろの文は変わらない',
    (one, max) => {
      const short = clipped(one, max);
      expect(one.raw.endsWith(short.raw)).toBe(true);
      expect(short.raw.length).toBeLessThanOrEqual(max);
      const after = (s: typeof one): string[] => s.marks.map((m) => s.raw.slice(m.pos));
      expect(after(short)).toEqual(after(one).slice(-short.marks.length || one.marks.length));
    },
  );
});
