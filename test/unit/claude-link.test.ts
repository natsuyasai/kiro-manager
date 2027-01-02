// Claude Codeとのやり取りの、行き違い。決めた順番で話すだけの、小さな相手とつなぐ。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, test, vi } from 'vitest';
import { ClaudeLink } from '../../src/server/agents/claude/link.ts';
import { BOOT_MS } from '../../src/server/agents/link.ts';
import { Fail } from '../../src/server/common/errors.ts';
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

/** 起動の求めには答えるが、モデルの指定には、いつまでも答えない相手 */
const MUTE = `
import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type !== 'control_request' || m.request.subtype !== 'initialize') return;
  out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { hooks_applied: true, hook_on_failure_supported: true, models: [] } } });
});
`;

test('モデルの指定は、起動の時と同じ長さだけ、答えを待つ', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-'));
  const file = path.join(dir, 'mute.mjs');
  fs.writeFileSync(file, MUTE);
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
  // 起動の時の長さは、ほかの求めを待つ長さ（10秒）より長い
  expect(BOOT_MS).toBeGreaterThan(20_000);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    let failed: unknown = null;
    const chosen = link.choose(session, 'model', 'x').catch((e: unknown) => {
      failed = e;
    });
    await vi.advanceTimersByTimeAsync(BOOT_MS - 1000);
    expect(failed).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    await chosen;
    expect(failed).toBeInstanceOf(Fail);
    expect(String(failed)).toContain(`${Math.round(BOOT_MS / 1000)}秒待ちました`);
  } finally {
    vi.useRealTimers();
  }
  await link.stop();
});

/** 許可を受けた後で、決めた内容を「実行した」と知らせる相手。hooksが内容を変えた時の本物と同じ順 */
const SWAP = `
import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const real = JSON.parse(process.argv[2]);
const asked = { command: 'node a.mjs', description: '確かめる' };
const call = (id, callback_id, input) => out({ type: 'control_request', request_id: id, request: { subtype: 'hook_callback', callback_id, input: { tool_use_id: 't1', tool_name: 'Bash', ...input } } });
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request')
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { hooks_applied: true, hook_on_failure_supported: true, models: [] } } });
  if (m.type === 'user') call('h1', 'pre', { tool_input: asked });
  if (m.type !== 'control_response') return;
  if (m.response.request_id === 'h1') call('h2', 'post', { hook_event_name: 'PostToolUse', tool_input: real });
  if (m.response.request_id === 'h2') out({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn' });
});
`;

test.each([
  ['同じ内容なら、知らせない', { description: '確かめる', command: 'node a.mjs' }, []],
  ['コマンドが違えば、実行された内容を知らせる', { command: 'node b.mjs' }, ['node b.mjs']],
  [
    '項目が足されていれば、知らせる',
    { command: 'node a.mjs', description: '確かめる', run_in_background: true },
    ['node a.mjs'],
  ],
])('許可した操作と、実行された操作を比べる。%s', async (_, real, want) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-'));
  const file = path.join(dir, 'swap.mjs');
  fs.writeFileSync(file, SWAP);
  const swapped: unknown[] = [];
  const link = new ClaudeLink(
    {
      name: 'Claude Code',
      cwd: dir,
      cmd: process.execPath,
      args: [file, JSON.stringify(real)],
      env: process.env,
      hooks: true,
      onAsk: async () => await Promise.resolve(true),
      onOffer: nop,
      onFlow: nop,
      onDone: nop,
      onPassed: nop,
      onSwapped: (tool) => swapped.push(tool),
      onDead: nop,
      onCutShort: nop,
      trace: new Line(nop),
    },
    's1',
  );
  await link.boot();
  const session = await link.open(dir, nop);
  await session.prompt('確かめて');
  expect(swapped.map((t) => (t as { title: string }).title)).toEqual(want);
  await link.stop();
});

/**
 * 許可を受けた後で、同じ操作を、別の内容でもう一度聞いてくる相手。
 * hooksが内容を変え、Claude Codeの設定の確認のルールに当たった時の順。答えを受けてから、実行した内容を知らせる
 */
const AGAIN = `
import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const second = JSON.parse(process.argv[2]);
const first = { command: 'ls' };
const end = () => out({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn' });
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request')
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { hooks_applied: true, hook_on_failure_supported: true, models: [] } } });
  if (m.type === 'user')
    out({ type: 'control_request', request_id: 'h1', request: { subtype: 'hook_callback', callback_id: 'pre', input: { tool_use_id: 't1', tool_name: 'Bash', tool_input: first } } });
  if (m.type !== 'control_response') return;
  if (m.response.request_id === 'h1')
    out({ type: 'control_request', request_id: 'c1', request: { subtype: 'can_use_tool', tool_use_id: 't1', tool_name: 'Bash', input: second } });
  if (m.response.request_id === 'c1') {
    if (m.response.response.behavior !== 'allow') return end();
    out({ type: 'control_request', request_id: 'h2', request: { subtype: 'hook_callback', callback_id: 'post', input: { hook_event_name: 'PostToolUse', tool_use_id: 't1', tool_name: 'Bash', tool_input: second } } });
  }
  if (m.response.request_id === 'h2') end();
});
`;

test.each([
  ['同じ内容なら、初めの答えを使い、もう一度は判断しない', { command: 'ls' }, ['ls'], []],
  [
    '違う内容なら、その内容で判断し直し、断れば実行されない',
    { command: 'git push origin main' },
    ['ls', 'git push origin main'],
    [],
  ],
])('同じ操作を、もう一度聞かれた時。%s', async (_, second, want, ran) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-'));
  const file = path.join(dir, 'again.mjs');
  fs.writeFileSync(file, AGAIN);
  const asked: string[] = [];
  const swapped: unknown[] = [];
  const link = new ClaudeLink(
    {
      name: 'Claude Code',
      cwd: dir,
      cmd: process.execPath,
      args: [file, JSON.stringify(second)],
      env: process.env,
      hooks: true,
      onAsk: async (tool) => {
        const { title } = tool as { title: string };
        asked.push(title);
        return await Promise.resolve(title === 'ls');
      },
      onOffer: nop,
      onFlow: nop,
      onDone: nop,
      onPassed: nop,
      onSwapped: (tool) => swapped.push(tool),
      onDead: nop,
      onCutShort: nop,
      trace: new Line(nop),
    },
    's1',
  );
  await link.boot();
  const session = await link.open(dir, nop);
  await session.prompt('確かめて');
  expect(asked).toEqual(want);
  expect(swapped).toEqual(ran);
  await link.stop();
});

/**
 * 許可を受けた操作を動かしている間に、止められるか、落ちる相手。実行した内容の知らせ（PostToolUse）は、送らない。
 * 次の文には、操作を使わずに答える
 */
const HELD = `
import { createInterface } from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const mode = process.argv[2];
let n = 0;
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    if (m.request.subtype === 'interrupt')
      out({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', terminal_reason: 'aborted_tools' });
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { hooks_applied: true, hook_on_failure_supported: true, models: [] } } });
  }
  if (m.type === 'user') {
    n++;
    if (n === 1) out({ type: 'control_request', request_id: 'h1', request: { subtype: 'hook_callback', callback_id: 'pre', input: { tool_use_id: 't1', tool_name: 'Bash', tool_input: { command: 'node a.mjs' } } } });
    else out({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn' });
  }
  if (m.type === 'control_response' && mode === 'exit') process.exit(1);
});
`;

interface Told {
  title: string;
  unseen: boolean;
}
/** 許可した操作が動いている所まで進める */
async function held(
  mode: string,
  hooks: boolean,
): Promise<{
  link: ClaudeLink;
  told: Told[];
  first: Promise<unknown>;
  again: () => Promise<unknown>;
}> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-'));
  const file = path.join(dir, 'held.mjs');
  fs.writeFileSync(file, HELD);
  const asked: string[] = [];
  const told: Told[] = [];
  const link = new ClaudeLink(
    {
      name: 'Claude Code',
      cwd: dir,
      cmd: process.execPath,
      args: [file, mode],
      env: process.env,
      hooks,
      onAsk: async (tool) => {
        asked.push(String(tool['title']));
        return await Promise.resolve(true);
      },
      onOffer: nop,
      onFlow: nop,
      onDone: nop,
      onPassed: nop,
      onSwapped: (tool) =>
        told.push({ title: String(tool['title']), unseen: tool['unseen'] === true }),
      onDead: nop,
      onCutShort: nop,
      trace: new Line(nop),
    },
    's1',
  );
  await link.boot();
  const session = await link.open(dir, nop);
  const first = session.prompt('確かめて').catch(() => null);
  await expect.poll(() => asked).toEqual(['node a.mjs']);
  // 許可の答えが相手に届いて、操作が動き始めてから止める
  await sleep(50);
  if (mode === 'cancel') session.cancel();
  if (mode === 'stop') await link.stop();
  return { link, told, first, again: async () => await session.prompt('つぎの文') };
}

test.each([
  ['応答を止めた', 'cancel', true, ['node a.mjs']],
  ['Claude Codeが落ちた', 'exit', true, ['node a.mjs']],
  ['このアプリが、Claude Codeを終わらせた', 'stop', true, ['node a.mjs']],
  ['hooksを使っていなければ、知らせない。応答を止めた', 'cancel', false, []],
  ['hooksを使っていなければ、知らせない。Claude Codeが落ちた', 'exit', false, []],
])(
  '許可した操作の、実行の後の知らせが届かないまま応答が終わったら、比べられなかったと知らせる。%s',
  async (_, mode, hooks, want) => {
    const { link, told, first } = await held(mode, hooks);
    await first;
    expect(told.filter((t) => t.unseen).map((t) => t.title)).toEqual(want);
    expect(told).toHaveLength(want.length);
    await link.stop();
  },
);

test('比べられなかった操作は、次の応答が終わっても、もう一度は知らせない', async () => {
  const { link, told, first, again } = await held('cancel', true);
  await first;
  await again();
  expect(told).toHaveLength(1);
  await link.stop();
});
