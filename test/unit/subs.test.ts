// サブエージェント。親と同じ番号で届く知らせが、どんな順でも、相手ごとに分かれること。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { Session } from '../../src/server/agents/talk.ts';
import type { Host } from '../../src/server/agents/talk.ts';
import { spoken, subsOnly } from '../../src/server/agents/spoken.ts';
import { subDoing, subLook, subsIn, subsNote } from '../../src/shared/subs.ts';
import type { SubTool } from '../../src/shared/subs.ts';
import { entriesOf, pastSubs } from '../../src/shared/talk.ts';

const session = (): Session => new Session({} as Host, 's1', () => undefined);
const by = (id: string, kind?: string): object =>
  id === ''
    ? {}
    : { _meta: { kiro: { agentSubtaskId: id, ...(kind === undefined ? {} : { kind }) } } };
const say = (id: string, text: string): object => ({
  sessionUpdate: 'agent_message_chunk',
  content: { type: 'text', text },
  ...by(id),
});
const begin = (id: string, name = id): object => ({
  sessionUpdate: 'tool_call',
  toolCallId: `invoke_${id}`,
  title: `Sub-agent: ${name}`,
  kind: 'other',
  status: 'pending',
  rawInput: { name, prompt: `${name}への頼み` },
  ...by(id, 'agent-subtask'),
});
const end = (id: string, status: string, rawOutput: string, as = id): object => ({
  sessionUpdate: 'tool_call_update',
  toolCallId: `invoke_${id}`,
  status,
  rawOutput,
  ...by(as, 'agent-subtask'),
});
const tool = (id: string, toolCallId: string, status: string, more: object = {}): object => ({
  sessionUpdate: status === 'pending' ? 'tool_call' : 'tool_call_update',
  toolCallId,
  status,
  ...more,
  ...by(id),
});
const give = (s: Session, ...all: object[]): void => {
  for (const u of all) s.update({ ...u });
};
const one = (s: Session, name: string): SubTool => {
  const hit = subsIn(spoken(s).marks).find((t) => t.sub.name === name);
  if (hit === undefined) throw new Error(`${name}がない`);
  return hit;
};

/** 空ならば親。順番はばらばら */
const mixed = fc.array(
  fc.tuple(fc.constantFrom('', 'a', 'b'), fc.string({ minLength: 1, maxLength: 12 })),
  { maxLength: 40 },
);

describe('サブエージェント', () => {
  prop.prop([mixed])('どんな順で届いても、返事は相手ごとに分かれ、1文字も失わない', (all) => {
    const s = session();
    give(s, begin('a'), begin('b'), ...all.map(([who, text]) => say(who, text)));
    const from = (who: string): string =>
      all.flatMap(([w, text]) => (w === who ? [text] : [])).join('');
    expect(spoken(s).raw).toBe(from(''));
    expect(one(s, 'a').sub.text).toBe(from('a').trimEnd());
    expect(one(s, 'b').sub.text).toBe(from('b').trimEnd());
  });

  test('中の操作は、親の操作に並べず、終わった知らせは今までどおり返す', () => {
    const s = session();
    give(s, begin('a'), say('a', '読む'));
    give(s, tool('a', 'c1', 'pending', { kind: 'edit', title: '編集 x' }));
    expect(s.update({ ...tool('a', 'c1', 'completed') })).toMatchObject({
      kind: 'edit',
      title: '編集 x',
    });
    expect(s.tools.has('c1')).toBe(false);
    expect(s.tool('c1')).toMatchObject({ status: 'completed' });
    expect(one(s, 'a').sub.marks).toEqual([
      { pos: 2, tool: { id: 'c1', title: '編集 x', status: 'completed' } },
    ]);
  });

  test('答えと同じ文は、途中の返事から除く', () => {
    const s = session();
    give(s, begin('a'), say('a', '読みます。\n答えです。\n'), end('a', 'completed', '答えです。'));
    const t = one(s, 'a');
    expect(t.sub).toMatchObject({ ask: 'aへの頼み', text: '読みます。', answer: '答えです。' });
    expect(subLook(t)).toBe('completed');
    expect(t.sub.ended).toBeDefined();
  });

  test('失敗した時に相手の番号が変わっても、同じ相手として扱う', () => {
    const s = session();
    give(s, begin('a'), end('a', 'failed', '見つからない', 'invoke_a'));
    expect(subsIn(spoken(s).marks)).toHaveLength(1);
    expect(one(s, 'a').sub.answer).toBe('見つからない');
    expect(subLook(one(s, 'a'))).toBe('failed');
  });

  test('始まりの知らせがなくても、親の返事には混ぜず、1つの相手として見せる', () => {
    const s = session();
    give(s, say('', '親'), say('x', '中'), say('', '続き'));
    expect(spoken(s).raw).toBe('親続き');
    const [t] = subsIn(spoken(s).marks);
    expect(t?.sub.text).toBe('中');
    expect(t?.title).toContain('名前なし');
  });

  test('許可を待っている間だけ、待っていると分かる', () => {
    const s = session();
    give(s, begin('a'), tool('a', 'c1', 'pending', { kind: 'execute', title: 'npm test' }));
    s.pause('a');
    expect(s.asking).toBe(true);
    expect(subLook(one(s, 'a'))).toBe('asking');
    expect(subsNote(spoken(s).marks)).toBe('サブエージェント 1つが許可待ち');
    s.unpause('a');
    expect(subLook(one(s, 'a'))).toBe('running');
    expect(subDoing(one(s, 'a'))).toEqual({ text: '今の操作', tool: 'npm test' });
    give(s, end('a', 'completed', ''));
    expect(subsNote(spoken(s).marks)).toBe('');
    expect(subDoing(one(s, 'a'))).toBeNull();
  });

  test('次の応答に、終わっていない相手の続きが届いても、返事に混ぜない', () => {
    const s = session();
    give(s, begin('a'), begin('b'), end('b', 'completed', ''));
    s.clear();
    give(s, say('', '次の返事'), say('a', '前の続き'));
    expect(spoken(s)).toEqual({ raw: '次の返事', marks: [] });
  });

  test('長い返事は終わりのほうを残し、省いたと分かる。操作の位置も、残した文の中にある', () => {
    const s = session();
    give(s, begin('a'), tool('a', 'c1', 'completed'), say('a', `${'長'.repeat(9000)}終わり`));
    give(s, tool('a', 'c2', 'completed'));
    const { sub } = one(s, 'a');
    expect(sub.cut).toBe(true);
    expect(sub.text.endsWith('終わり')).toBe(true);
    expect(sub.text.length).toBeLessThanOrEqual(4000);
    expect(sub.marks.map((m) => m.pos)).toEqual([0, sub.text.length]);
  });

  test('記録に残した後は、終わっていない相手も操作も、動いているように見せない', () => {
    const s = session();
    give(s, say('', '前'), begin('a'), tool('a', 'c1', 'in_progress', { title: 'npm test' }));
    give(s, tool('', 'c2', 'completed'), say('', '後'));
    const { raw, marks } = spoken(s);
    const at = '2026-01-01T00:00:00Z';
    const m = { id: 'm1', project: 'j', who: 't1', to: 'manager', text: raw, bad: '', marks, at };
    const entries = entriesOf([m], { id: 't1', talk: null });
    expect(entries.map((e) => e.kind)).toEqual(['text', 'subs', 'tools', 'text']);
    const [t] = pastSubs(marks);
    expect(t === undefined ? '' : subLook(t)).toBe('left');
    expect(t?.sub.marks[0]?.tool.status).toBe('left');
    expect(subsOnly(marks)).toHaveLength(1);
  });

  test('中の応答の印では、親が話し終わったことにしない', () => {
    const s = session();
    give(s, { sessionUpdate: 'session_info_update', _meta: { kiro: { kind: 'turn_start' } } });
    give(s, begin('a'), { sessionUpdate: 'session_info_update', ...by('a', 'turn_end') });
    expect(s.talking).toBe(true);
  });
});
