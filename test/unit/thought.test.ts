// 考えた内容。返事と混ざらず、長くなっても決まった長さに収まること。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { Session } from '../../src/server/agents/talk.ts';
import type { Host } from '../../src/server/agents/talk.ts';
import { joined, spoken } from '../../src/server/agents/spoken.ts';
import { entriesOf } from '../../src/shared/talk.ts';

const session = (): Session => new Session({} as Host, 's1', () => undefined);
const chunk = (sessionUpdate: string, text: string): object => ({
  sessionUpdate,
  content: { type: 'text', text },
});
const parts = fc.array(fc.tuple(fc.boolean(), fc.string({ minLength: 1, maxLength: 20 })));

const plain = (x: string): string => x.replaceAll(/\s/g, '');
const one = (id: string): Parameters<typeof joined>[0][number] => ({
  raw: id,
  marks: [],
  thought: { id, text: `考え${id}`, cut: false },
});

describe('考えた内容', () => {
  prop.prop([parts])('どんな順で届いても、返事には混ざらず、1つも失わない', (all) => {
    const s = session();
    for (const [thinks, text] of all)
      s.update({ ...chunk(thinks ? 'agent_thought_chunk' : 'agent_message_chunk', text) });
    const pick = (want: boolean): string =>
      all.flatMap(([thinks, text]) => (thinks === want ? [text] : [])).join('');
    const { raw, thought } = spoken(s);
    expect(raw).toBe(pick(false));
    expect(plain(thought?.text ?? '')).toBe(plain(pick(true)));
    expect(s.thinking === undefined).toBe(plain(pick(true)) === '');
  });
  test('長すぎれば、終わりのほうを残し、省いたと分かる', () => {
    const s = session();
    for (let i = 0; i < 300; i++)
      s.update({ ...chunk('agent_thought_chunk', `${i}:${'長'.repeat(200)}`) });
    const { thought } = spoken(s);
    expect(thought?.cut).toBe(true);
    expect(thought?.text.length).toBeLessThanOrEqual(20_000);
    expect(thought?.text).toContain('299:');
    expect(s.thinking?.size).toBeGreaterThan(60_000);
  });
  test('次の応答では、初めから集め直し、番号も変わる', () => {
    const s = session();
    s.update({ ...chunk('agent_thought_chunk', 'a') });
    const first = s.thinking?.id;
    s.clear();
    expect(s.thinking).toBeUndefined();
    s.update({ ...chunk('agent_thought_chunk', 'b') });
    expect(s.thinking?.id).not.toBe(first);
    expect(spoken(s).thought?.text).toBe('b');
  });
  test('いくつかの応答をつないでも、考えた内容は1つになる', () => {
    expect(joined([one('a'), one('b')], '／')).toEqual({
      raw: 'a／b',
      marks: [],
      thought: { id: 'a', text: '考えa\n\n考えb', cut: false },
    });
  });
  test('記録に入ったすぐ後も、同じ内容を2つ並べない', () => {
    const m = { id: 'm1', project: 'j', who: 't1', to: 'manager', text: 'はい', bad: '', at: '' };
    const talk = { text: '', marks: [], steps: [], steers: null, canCut: false };
    const thought = { id: 'th1', size: 3 };
    const all = entriesOf([{ ...m, thought: 'th1' }], { id: 't1', talk: { ...talk, thought } });
    expect(all.map((e) => e.kind)).toEqual(['thought', 'text']);
    const live = entriesOf([m], { id: 't1', talk: { ...talk, thought } });
    expect(live.map((e) => e.kind)).toEqual(['text', 'thought']);
  });
});
