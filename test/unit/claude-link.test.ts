// Claude Codeとのやり取りの、行き違い。決めた順番で話すだけの、小さな相手とつなぐ。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ClaudeLink } from '../../src/server/agents/claude/link.ts';
import { Line } from '../../src/server/agents/trace.ts';

/** 途中の指示が届いた時には、もう応答を終えていて、続けて読み始める相手 */
const FAST = `
import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const start = (id) => out({ type: 'command_lifecycle', command_uuid: id, state: 'started' });
const say = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { text } }, parent_tool_use_id: null });
const end = (more) => out({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', ...more });
const mode = process.argv[2];
let n = 0;
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    const kind = m.request.subtype;
    if (kind === 'interrupt') {
      if (mode === 'late') {
        say('途中の返事');
        out({ type: 'control_request', request_id: 'h1', request: { subtype: 'hook_callback', input: { tool_use_id: 't1', tool_name: 'Bash', tool_input: { command: 'rm a' } } } });
      }
      end({ terminal_reason: 'aborted_tools' });
    }
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { hooks_applied: true, hook_on_failure_supported: true, models: [] } } });
  }
  if (m.type !== 'user') return;
  n++;
  if (n === 2) { if (mode === 'late') end({}); start(m.uuid); return; }
  start(m.uuid);
  if (n === 1) say('はじめ');
  if (n === 3) { say('つぎ'); end({}); }
});
`;

const nop = (): void => undefined;

test.each([
  ['応答の後に読み始めた', 'late', false],
  ['応答の途中で読んだ', 'mid', true],
])('取り下げた指示を、相手が%s時も、次の文の答えと取り違えない', async (_, mode, cancelled) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-'));
  const file = path.join(dir, 'fast.mjs');
  fs.writeFileSync(file, FAST);
  const asked: unknown[] = [];
  const link = new ClaudeLink(
    {
      name: 'Claude Code',
      cwd: dir,
      cmd: process.execPath,
      args: [file, mode],
      env: process.env,
      hooks: false,
      onAsk: async (tool) => {
        asked.push(tool);
        return await Promise.resolve(true);
      },
      onOffer: nop,
      onFlow: nop,
      onDone: nop,
      onPassed: nop,
      onDead: nop,
      onCutShort: nop,
      trace: new Line(nop),
    },
    's1',
  );
  await link.boot();
  const session = await link.open(dir, nop);
  const first = session.prompt('はじめの文');
  await expect.poll(() => session.text).toBe('はじめ');
  // 相手の知らせを受け取る前に、続けて「すぐに渡す」を押す
  const steered = session.steer('途中の指示', nop);
  session.cancel();
  expect(await steered).toBe(true);
  expect((await first).cancelled).toBe(cancelled);
  expect(await session.prompt('つぎの文')).toMatchObject({ cancelled: false, text: 'つぎ' });
  expect(asked).toEqual([]);
  await link.stop();
});

/** 止める求めを受け取ると、応答を終える。その後に届いた文は、どれも新しい応答として読む相手 */
const IDLE = `
import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const start = (id) => out({ type: 'command_lifecycle', command_uuid: id, state: 'started' });
const say = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { text } }, parent_tool_use_id: null });
const end = (more) => out({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', ...more });
let busy = false;
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    if (m.request.subtype === 'interrupt') { busy = false; end({ terminal_reason: 'aborted_tools' }); }
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { hooks_applied: true, hook_on_failure_supported: true, models: [] } } });
  }
  if (m.type !== 'user') return;
  // 応答の途中に届いた文は、順番待ちにする。この相手は、読む前に止められる
  if (busy) return;
  const text = m.message.content[0]?.text ?? m.message.content;
  start(m.uuid);
  if (text === 'はじめの文') { busy = true; say('はじめ'); return; }
  say(text === 'つぎの文' ? 'つぎ' : '行き違い');
  end({});
});
`;

test('「すぐに渡す」を押した後に書いた指示は、途中では渡さず、次の文の答えと取り違えない', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-'));
  const file = path.join(dir, 'idle.mjs');
  fs.writeFileSync(file, IDLE);
  const link = new ClaudeLink(
    {
      name: 'Claude Code',
      cwd: dir,
      cmd: process.execPath,
      args: [file],
      env: process.env,
      hooks: false,
      onAsk: async () => await Promise.resolve(true),
      onOffer: nop,
      onFlow: nop,
      onDone: nop,
      onPassed: nop,
      onDead: nop,
      onCutShort: nop,
      trace: new Line(nop),
    },
    's1',
  );
  await link.boot();
  const session = await link.open(dir, nop);
  const first = session.prompt('はじめの文');
  await expect.poll(() => session.text).toBe('はじめ');
  const steered = session.steer('途中の指示', nop);
  session.cancel();
  // 止まったという知らせが届く前に、もう1つ指示を書く
  const late = session.steer('後の指示', nop);
  expect(await steered).toBe(true);
  expect(await late).toBe(false);
  expect((await first).cancelled).toBe(true);
  expect(await session.prompt('つぎの文')).toMatchObject({ cancelled: false, text: 'つぎ' });
  await link.stop();
});
