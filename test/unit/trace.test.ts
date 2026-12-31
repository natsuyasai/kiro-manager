import fs from 'node:fs';
import path from 'node:path';
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { Line, plain, Trace } from '../../src/server/agents/trace.ts';
import { tempDir } from '../support/places.ts';

const SECRET = '秘密 C:\\Users\\me secret-word';
const collect = (): { lines: string[]; line: Line } => {
  const lines: string[] = [];
  return { lines, line: new Line((text) => lines.push(text)) };
};

describe('やり取りの記録', () => {
  prop.prop([
    fc.constantFrom('agent_message_chunk', 'tool_call', 'user_message_chunk'),
    fc.string(),
  ])('中身は、どの項目にあっても書かない', (sessionUpdate, more) => {
    const { lines, line } = collect();
    const text = `${SECRET}${more}`;
    const update = { sessionUpdate, content: { text }, title: text, rawInput: { command: text } };
    line.got({ method: 'session/update', params: { sessionId: text, update } }, 10);
    line.got({ id: text, method: 'session/request_permission', params: { toolCall: update } }, 10);
    line.sent({ id: text, result: { outcome: { outcome: 'selected', optionId: text } } }, 10);
    line.sent({ id: 1, method: 'session/prompt', params: { prompt: [{ text }] } }, 10);
    line.got({ id: 1, error: { code: -32_000, message: text, data: text } }, 10);
    line.got({ id: text, result: { stopReason: text } }, 10);
    line.got({ method: text, params: {} }, 10);
    line.flush();
    expect(lines.join('\n')).not.toMatch(/秘密|secret|Users/);
    expect(lines.some((l) => l.includes('誤り -32000'))).toBe(true);
  });

  prop.prop([fc.string()])('決まった名前に見えないものは、置き換える', (s) => {
    expect(plain(s)).toMatch(/^([a-z_$][\w$/.-]{0,60}|（ほかの名前）|)$/i);
  });

  test('続けて届く同じ種類は、数にまとめる', () => {
    const { lines, line } = collect();
    const chunk = { method: 'session/update', params: { update: { sessionUpdate: 'x' } } };
    for (let i = 0; i < 100; i++) line.got(chunk, 10);
    line.note('終了');
    expect(lines).toEqual(['← session/update x 10B', '← session/update x ほか99件 990B', '終了']);
  });

  test('古い日のファイルから消し、7つまで残す。ほかのファイルには触れない', () => {
    const dir = tempDir('kmt-trace-');
    for (let d = 1; d <= 9; d++) fs.writeFileSync(path.join(dir, `2020-01-0${d}.txt`), '');
    fs.writeFileSync(path.join(dir, 'memo.txt'), '');
    new Trace(dir).open('作業').note('起動');
    const left = fs.readdirSync(dir).toSorted();
    expect(left).toHaveLength(8);
    expect(left[0]).toBe('2020-01-04.txt');
    expect(left).toContain('memo.txt');
  });
});
