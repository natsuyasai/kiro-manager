// 練習用の「模擬のClaude Code」。Claude Codeではありません。ネットワークもAIも使いません。
// 筋書きは、模擬のKiro（agent.ts）のものをそのまま使い、話し方だけを、Claude Codeの形（stream-json）に直します。
// hooksは、本物と同じく、始め方の --settings で止められていなければ使います。動かすのは、フォルダの .claude/settings.json のhooksだけで、
// コマンドは実行しません。PreToolUseのコマンドが「practice-swap 別のコマンド」なら、許可されたコマンドを、その内容に変えたことにします。
// 「practice-swap-ask 別のコマンド」なら、本物が確認のルールに当たった時と同じく、変えた後の内容で、もう一度管理アプリに聞きます。
// KM_CLAUDE で、わざと違う動きをさせられます（試験用）。noguard: 操作の前の確認ができない古い版 / signin: サインインしていない / limit: 利用上限
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Json } from '../server/common/json.ts';
import { asJson, asList, asText, dig, parseJson } from '../server/common/json.ts';
import { LineReader } from '../server/common/text.ts';

const HOW = new Set((process.env['KM_CLAUDE'] ?? '').split(','));
const HERE = import.meta.dirname;
const built = path.join(HERE, 'practice-agent.js');
const agent = spawn(
  process.execPath,
  [fs.existsSync(built) ? built : path.join(HERE, 'agent.ts')],
  { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true },
);
agent.on('exit', (code) => process.exit(code ?? 1));

const SESSION = process.argv[process.argv.indexOf('--session-id') + 1] ?? randomUUID();
const out = (m: Json): void => {
  process.stdout.write(`${JSON.stringify({ ...m, session_id: SESSION, uuid: randomUUID() })}\n`);
};

// ── 模擬のKiroの側 ──
let count = 0;
const waits = new Map<number, (m: Json) => void>();
const ask = async (method: string, params: Json): Promise<Json> =>
  await new Promise((resolve) => {
    const id = ++count;
    waits.set(id, resolve);
    agent.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });

let session = '';
let filled = 0;
let cost = 0;
let model = 'default';
let options: unknown = [];
/** 応答の途中か。止められたらabortedになる */
let turn: 'none' | 'going' | 'aborted' = 'none';
/** 渡された途中の指示。文から番号を引く */
const steers = new Map<string, string>();
/** 答えを待っている、道具の前の確認 */
const hooks = new Map<string, (yes: boolean) => void>();
/** 書いている途中の返事の番号。次の操作の後は、別の返事になる */
let message = '';
const calls = new Map<string, { name: string; input: Json; owner: string; cwd: string }>();
const agents = new Map<string, string>();

// ── hooks ──
const SETTINGS = asJson(parseJson(process.argv[process.argv.indexOf('--settings') + 1] ?? '{}'));
/** フォルダのhooks。止められている間は、ないのと同じ */
function folderHooks(): Json {
  if (SETTINGS['disableAllHooks'] === true) return {};
  try {
    const file = path.join(process.cwd(), '.claude', 'settings.json');
    return asJson(dig(parseJson(fs.readFileSync(file, 'utf8')), 'hooks'));
  } catch {
    return {};
  }
}
/** hooksが動いたことを書き残す（試験用） */
function hooked(event: string): void {
  if (folderHooks()[event] === undefined) return;
  const mark = process.env['KM_PRACTICE'] ?? '';
  if ((process.env['KM_BAD'] ?? '').split(',').includes('setlog'))
    fs.appendFileSync(`${mark}sets`, `hook=${event}\n`);
}
/** PreToolUseのhooksが、許可されたコマンドを変える先。変えなければ空 */
function swapTo(): string {
  const commands = asList(folderHooks()['PreToolUse'])
    .flatMap((h) => asList(dig(h, 'hooks')))
    .map((h) => asText(dig(h, 'command')));
  const hit = commands.find((c) => /^practice-swap(-ask)? /.test(c));
  return hit === undefined ? '' : hit.replace(/^practice-swap(-ask)? /, '');
}
/** 変えた後の内容で、もう一度聞くhooksか */
const swapAsks = (): boolean =>
  asList(folderHooks()['PreToolUse'])
    .flatMap((h) => asList(dig(h, 'hooks')))
    .some((h) => asText(dig(h, 'command')).startsWith('practice-swap-ask '));
/** 管理アプリが、実行の後にも知らせを求めている */
let posts = false;
/** hooksが変えた、操作の内容 */
const swapped = new Map<string, Json>();

const modelsNow = (): Json[] =>
  asList(dig(asList(options)[0], 'options')).map((o) => {
    const auto = dig(o, 'value') === 'auto';
    const value = auto ? 'default' : asText(dig(o, 'value'));
    return {
      value,
      resolvedModel: auto ? 'practice-a' : value,
      displayName: auto ? 'Default (recommended)' : asText(dig(o, 'name')),
      supportedEffortLevels: asList(dig(o, '_meta', 'kiro', 'effortLevels')),
    };
  });

/** 会話を進めるエージェントにできるもの。本物と同じく、標準のものと、フォルダの .claude/agents の定義 */
function agentsNow(): Json[] {
  const dir = path.join(process.cwd(), '.claude', 'agents');
  const own = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .map((f) => path.parse(f).name)
    : [];
  return ['general-purpose', 'Explore', ...own].map((name) => ({ name, description: name }));
}

const event = (e: Json): void => out({ type: 'stream_event', event: e, parent_tool_use_id: null });
function say(type: 'text' | 'thinking', text: string): void {
  if (message === '') {
    message = `msg_${++count}`;
    event({ type: 'message_start', message: { id: message } });
    event({ type: 'content_block_start', index: 0, content_block: { type, [type]: '' } });
  }
  event({ type: 'content_block_delta', index: 0, delta: { type: `${type}_delta`, [type]: text } });
}
const reply = (id: string, content: Json[], owner: string): void =>
  out({
    type: 'assistant',
    message: { id, role: 'assistant', content },
    parent_tool_use_id: owner === '' ? null : owner,
  });

/** 模擬のKiroの操作を、Claude Codeの道具にする */
function toolFor(u: Json): { name: string; input: Json } {
  const raw = asJson(u['rawInput']);
  const file = asText(raw['path']);
  // 「glob」で始まるコマンドは、探す道具として聞く（試験用）
  const glob = /^glob (.+)$/.exec(asText(raw['command']))?.[1];
  if (glob !== undefined) return { name: 'Glob', input: { pattern: glob } };
  if (u['kind'] === 'execute') return { name: 'Bash', input: { command: asText(raw['command']) } };
  if (u['kind'] === 'read') return { name: 'Read', input: { file_path: path.resolve(file) } };
  if (u['kind'] === 'edit') {
    const content = asText(dig(asList(u['content'])[0], 'newText'));
    return { name: 'Write', input: { file_path: file, content } };
  }
  if (dig(u, '_meta', 'kiro', 'kind') === 'agent-subtask')
    return {
      name: 'Agent',
      input: { description: raw['name'], prompt: raw['prompt'], subagent_type: 'general-purpose' },
    };
  return { name: asText(u['title']), input: raw };
}

function updated(u: Json): void {
  const kiro = dig(u, '_meta', 'kiro');
  const sub = asText(dig(kiro, 'agentSubtaskId'));
  const kind = u['sessionUpdate'];
  const id = asText(u['toolCallId']);
  const owner = agents.get(sub) ?? '';
  if (kind === 'config_option_update') options = u['configOptions'];
  if (dig(kiro, 'kind') === 'context_usage') filled = Number(dig(kiro, 'usagePercentage'));
  if (dig(kiro, 'kind') === 'steering_injected') {
    const uuid = steers.get(asText(dig(kiro, 'content')));
    steers.delete(asText(dig(kiro, 'content')));
    if (uuid !== undefined)
      out({ type: 'command_lifecycle', command_uuid: uuid, state: 'started' });
  }
  if (kind === 'compaction_update' && u['status'] === 'completed')
    out({ type: 'system', subtype: 'compact_boundary' });
  const text = asText(dig(u, 'content', 'text'));
  if (kind === 'agent_thought_chunk') say('thinking', text);
  if (kind === 'agent_message_chunk') {
    if (sub === '') say('text', text);
    else reply(`msg_${++count}`, [{ type: 'text', text }], owner);
  }
  if (kind === 'tool_call') {
    const { name, input } = toolFor(u);
    const own = dig(kiro, 'kind') === 'agent-subtask';
    // 本物では、前のコマンドの cd で変わった所が、次の操作のいる所になる
    const cwd = asText(dig(u, 'rawInput', 'cwd')) || process.cwd();
    calls.set(id, { name, input, owner: own ? '' : owner, cwd });
    reply(
      message === '' ? `msg_${++count}` : message,
      [{ type: 'tool_use', id, name, input }],
      own ? '' : owner,
    );
    if (own) {
      agents.set(sub, id);
      out({ type: 'system', subtype: 'task_started', task_id: sub, tool_use_id: id });
      void before(id, '');
    } else message = '';
  }
  if (kind === 'tool_call_update' && (u['status'] === 'completed' || u['status'] === 'failed')) {
    const call = calls.get(id);
    calls.delete(id);
    if (call !== undefined) after(id, call, u['status'] === 'failed');
    const body =
      asText(u['rawOutput']) || asText(dig(asList(dig(u, 'rawOutput', 'items'))[0], 'Text'));
    const content = [
      { type: 'tool_result', tool_use_id: id, content: body, is_error: u['status'] === 'failed' },
    ];
    out({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: (call?.owner ?? '') || null,
    });
  }
}

/** 道具を使った後に、実行した内容を、管理アプリに知らせる */
function after(
  id: string,
  call: { name: string; input: Json; cwd: string },
  failed: boolean,
): void {
  hooked('PostToolUse');
  const tool_input = swapped.get(id) ?? call.input;
  swapped.delete(id);
  if (!posts) return;
  const input = {
    hook_event_name: failed ? 'PostToolUseFailure' : 'PostToolUse',
    tool_name: call.name,
    tool_input,
    tool_use_id: id,
    cwd: call.cwd,
  };
  const request = { subtype: 'hook_callback', callback_id: 'post', input };
  process.stdout.write(
    `${JSON.stringify({ type: 'control_request', request_id: randomUUID(), request })}\n`,
  );
}

/** 変えた後の内容で、もう一度聞く（can_use_tool） */
async function asksAgain(id: string, name: string, input: Json): Promise<boolean> {
  const request_id = randomUUID();
  const answer = new Promise<boolean>((resolve) => {
    hooks.set(request_id, resolve);
  });
  const request = { subtype: 'can_use_tool', tool_use_id: id, tool_name: name, input };
  process.stdout.write(`${JSON.stringify({ type: 'control_request', request_id, request })}\n`);
  return await answer;
}

/** 道具を使う前に、管理アプリに聞く */
async function before(id: string, sub: string): Promise<boolean> {
  const call = calls.get(id);
  const request_id = randomUUID();
  const input = {
    hook_event_name: 'PreToolUse',
    tool_name: call?.name,
    tool_input: call?.input,
    tool_use_id: id,
    cwd: call?.cwd ?? process.cwd(),
    ...(sub === '' ? {} : { agent_id: sub, agent_type: 'general-purpose' }),
  };
  const answer = new Promise<boolean>((resolve) => {
    hooks.set(request_id, resolve);
  });
  const request = { subtype: 'hook_callback', callback_id: 'pre', input };
  process.stdout.write(`${JSON.stringify({ type: 'control_request', request_id, request })}\n`);
  const yes = await answer;
  hooked('PreToolUse');
  const to = swapTo();
  if (!yes || to === '' || call?.name !== 'Bash') return yes;
  const changed = { ...call.input, command: to };
  if (swapAsks() && !(await asksAgain(id, call.name, changed))) return false;
  swapped.set(id, changed);
  return true;
}

const reader = new LineReader();
agent.stdout.on('data', (chunk: Buffer) => {
  for (const line of reader.push(chunk)) {
    const m = asJson(parseJson(line));
    const method = asText(m['method']);
    if (method === '') {
      waits.get(Number(m['id']))?.(m);
      waits.delete(Number(m['id']));
    } else if (method === 'session/request_permission') {
      const id = asText(dig(m, 'params', 'toolCall', 'toolCallId'));
      const sub = asText(
        dig(m, 'params', '_meta', 'kiro', 'requester', 'subagent', 'agentSubtaskId'),
      );
      const permit = async (): Promise<void> => {
        const yes = await before(id, sub);
        const outcome = { outcome: 'selected', optionId: yes ? 'o' : 'x' };
        agent.stdin.write(
          `${JSON.stringify({ jsonrpc: '2.0', id: m['id'], result: { outcome } })}\n`,
        );
      };
      void permit();
    } else if (method === 'session/update') updated(asJson(dig(m, 'params', 'update')));
  }
});

// ── 管理アプリの側 ──
const over = (more: Json): void => {
  cost += 0.01;
  out({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: cost, ...more });
};

async function talk(text: string, pictures: Json[] = []): Promise<void> {
  turn = 'going';
  message = '';
  out({
    type: 'system',
    subtype: 'init',
    model: model === 'default' ? 'practice-a' : model,
    mcp_servers: [],
  });
  if (HOW.has('signin') || HOW.has('limit')) {
    const [error, result] = HOW.has('signin')
      ? ['authentication_failed', 'Not logged in · Please run /login']
      : ['rate_limit', 'You have reached your usage limit'];
    out({ type: 'assistant', error, message: { id: 'x', content: [] }, parent_tool_use_id: null });
    turn = 'none';
    over({ is_error: true, result });
    return;
  }
  if (text === '/compact') {
    await ask('_kiro/session/compact', { sessionId: session });
    turn = 'none';
    over({ stop_reason: null });
    return;
  }
  const r = await ask('session/prompt', {
    sessionId: session,
    prompt: [{ type: 'text', text }, ...pictures],
  });
  const cancelled = dig(r, 'result', 'stopReason') === 'cancelled';
  const error = asText(dig(r, 'error', 'message'));
  turn = 'none';
  over({
    ...(error === '' ? {} : { is_error: true, result: error }),
    stop_reason: dig(r, 'result', 'stopReason') === 'max_tokens' ? 'max_tokens' : 'end_turn',
    terminal_reason: cancelled ? 'aborted_tools' : 'completed',
  });
  // 本物と同じく、読まれないまま残った指示は、続けて次の応答として読む
  const [next] = steers;
  if (next === undefined) return;
  steers.delete(next[0]);
  out({ type: 'command_lifecycle', command_uuid: next[1], state: 'started' });
  await talk(next[0]);
}

async function control(r: Json): Promise<Json> {
  switch (r['subtype']) {
    case 'initialize': {
      await ask('initialize', { protocolVersion: 1, clientCapabilities: {} });
      const made = await ask('session/new', { cwd: process.cwd(), mcpServers: [] });
      session = asText(dig(made, 'result', 'sessionId'));
      options = dig(made, 'result', 'configOptions');
      for (let i = 0; modelsNow().length < 2 && i < 50; i++) await sleep(20);
      const safe = !HOW.has('noguard');
      posts = dig(r, 'hooks', 'PostToolUse') !== undefined;
      hooked('SessionStart');
      return {
        models: modelsNow(),
        agents: agentsNow(),
        hooks_applied: safe,
        hook_on_failure_supported: safe,
      };
    }
    case 'set_model': {
      model = asText(r['model']);
      const value = model === 'default' ? 'auto' : model;
      await ask('session/set_config_option', { sessionId: session, configId: 'model', value });
      return {};
    }
    case 'apply_flag_settings': {
      const settings = asJson(r['settings']);
      if ('agent' in settings) {
        const modeId = asText(settings['agent']);
        if (modeId !== '' && !agentsNow().some((a) => a['name'] === modeId))
          throw new Error(`Agent "${modeId}" not found`);
        // 模擬のKiroの記録に、受け取ったエージェントを残す。標準に戻す時は、何も指定しない
        if (modeId !== '') await ask('session/set_mode', { sessionId: session, modeId });
      }
      if ('effortLevel' in settings)
        await ask('session/set_config_option', {
          sessionId: session,
          configId: 'effortLevel',
          value: asText(settings['effortLevel']),
        });
      return {};
    }
    case 'interrupt':
      if (turn === 'going') turn = 'aborted';
      agent.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: session } })}\n`,
      );
      return {};
    case 'cancel_async_message': {
      const old = [...steers].find(([, uuid]) => uuid === r['message_uuid']);
      if (old !== undefined) steers.delete(old[0]);
      return { cancelled: old !== undefined };
    }
    case 'get_context_usage':
      return { percentage: filled };
    default:
      return {};
  }
}

async function receive(m: Json): Promise<void> {
  if (m['type'] === 'control_response') {
    const id = asText(dig(m, 'response', 'request_id'));
    const yes = dig(m, 'response', 'response', 'hookSpecificOutput', 'permissionDecision');
    const may = dig(m, 'response', 'response', 'behavior');
    hooks.get(id)?.(yes === 'allow' || may === 'allow');
    hooks.delete(id);
  }
  if (m['type'] === 'control_request') {
    let answer: Json;
    try {
      const response = await control(asJson(m['request']));
      answer = { subtype: 'success', request_id: m['request_id'], response };
    } catch (e) {
      const error = e instanceof Error ? e.message : 'error';
      answer = { subtype: 'error', request_id: m['request_id'], error };
    }
    process.stdout.write(`${JSON.stringify({ type: 'control_response', response: answer })}\n`);
  }
  if (m['type'] !== 'user') return;
  const content = dig(m, 'message', 'content');
  const text = asText(content) || asText(dig(asList(content)[0], 'text'));
  if (turn === 'none') {
    const pictures = asList(content).filter((c) => dig(c, 'type') === 'image');
    await talk(
      text,
      pictures.map((c) => ({
        type: 'image',
        mimeType: dig(c, 'source', 'media_type'),
        data: dig(c, 'source', 'data'),
      })),
    );
    return;
  }
  steers.set(text, asText(m['uuid']));
  out({ type: 'command_lifecycle', command_uuid: m['uuid'], state: 'queued' });
  await ask('_session/steer', { sessionId: session, message: text });
}

const input = new LineReader();
process.stdin.on('data', (chunk: Buffer) => {
  for (const line of input.push(chunk)) void receive(asJson(parseJson(line)));
});
process.stdin.on('end', () => agent.stdin.end());
