// 練習用の「模擬の相手」。Kiroではありません。ネットワークもAIも使わず、サンプルの依頼の筋書きだけを演じます。
// KM_BAD で、わざと失敗させられます（試験用）。KM_RUN のコマンドは、作業の初めに実行しようとします（試験用）。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Json } from '../server/common/json.ts';
import { asJson, asList, asText, dig, parseJson } from '../server/common/json.ts';
import { LineReader } from '../server/common/text.ts';

const BAD = new Set((process.env['KM_BAD'] ?? '').split(',').filter((x) => x !== ''));
const bad = (name: string): boolean => BAD.has(name);
const SLOW = Number(process.env['KM_SLOW'] ?? 250);
const MARK = process.env['KM_PRACTICE'] ?? '';
const WIN = process.platform === 'win32';
const FENCE = '```';

/** 1回だけ失敗する。2回目からは成功する */
const once = (name: string): boolean => {
  if (!bad(name) || fs.existsSync(MARK + name)) return false;
  fs.writeFileSync(MARK + name, '');
  return true;
};

interface Report {
  status: 'done' | 'question' | 'blocked';
  summary: string;
  question?: string;
  options?: string[];
}
interface Talk {
  id: string;
  cwd: string;
  began: boolean;
  asked: boolean;
  /** 確認が済めば終わる作業の数 */
  need: number;
  finished: number;
  /** 利用者の文にあった場所 */
  places: string[];
  key: string;
  last: Report | null;
  body: string;
}

const talks = new Map<string, Talk>();
const waiting = new Map<string, (result: unknown) => void>();
let count = 0;

function raw(message: Json): void {
  const b = Buffer.from(`${JSON.stringify(message)}\n`);
  if (!bad('split')) {
    process.stdout.write(b);
    return;
  }
  // 日本語の1文字の途中で切って届ける
  for (let i = 0; i < b.length; i += 7) fs.writeSync(1, b.subarray(i, i + 7));
}
const update = (id: string, u: Json): void =>
  raw({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: id, update: u } });

async function say(id: string, text: string): Promise<void> {
  for (const part of text.match(/[^。\n]*[。\n]?/g) ?? []) {
    if (part === '') continue;
    update(id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: part } });
    await sleep(SLOW / 4);
  }
}

async function permit(id: string, toolCallId: string): Promise<boolean> {
  const request = `q${++count}`;
  const options = [
    { optionId: 'o', name: 'Yes', kind: 'allow_once' },
    { optionId: 'always', name: 'Always', kind: 'allow_always' },
    { optionId: 'x', name: 'No', kind: 'reject_once' },
  ];
  const answer = new Promise((resolve) => {
    waiting.set(request, resolve);
  });
  raw({
    jsonrpc: '2.0',
    id: request,
    method: 'session/request_permission',
    params: { sessionId: id, toolCall: { toolCallId }, options },
  });
  const picked = dig(await answer, 'outcome', 'optionId');
  // 「常に許可」を選ばれたら印を残す。このアプリは選んではいけない
  if (picked === 'always') fs.writeFileSync(`${MARK}ALWAYS`, '');
  return picked === 'o';
}

const toolId = (): string => `c${++count}`;
const progress = (t: Talk, toolCallId: string, status: string, more: Json = {}): void =>
  update(t.id, { sessionUpdate: 'tool_call_update', toolCallId, status, ...more });

/** コマンドを頼む。断られたらfalse */
async function shell(t: Talk, command: string, cwd?: string): Promise<boolean> {
  const id = toolId();
  update(t.id, {
    sessionUpdate: 'tool_call',
    toolCallId: id,
    title: command,
    kind: 'execute',
    status: 'pending',
    rawInput: cwd === undefined ? { command } : { command, cwd },
  });
  if (!(await permit(t.id, id))) {
    progress(t, id, 'failed');
    return false;
  }
  progress(t, id, 'in_progress');
  if (bad('hang')) {
    spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' });
    // 終わらないコマンド
    await new Promise(() => {});
  }
  await sleep(SLOW);
  const utf8 = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ';
  const o = { cwd: cwd ?? t.cwd, encoding: 'utf8', windowsHide: true } as const;
  const r = WIN
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', utf8 + command], o)
    : spawnSync('sh', ['-c', command], o);
  const rawOutput = { items: [{ Text: r.stdout + r.stderr }] };
  progress(t, id, bad('background') ? 'in_progress' : 'completed', { rawOutput });
  return true;
}

/** 編集を頼む。断られたらfalse */
async function put(t: Talk, file: string, body: string): Promise<boolean> {
  const id = toolId();
  const p = path.resolve(t.cwd, file);
  update(t.id, {
    sessionUpdate: 'tool_call',
    toolCallId: id,
    title: `編集 ${file}`,
    kind: 'edit',
    status: 'pending',
    rawInput: { command: 'create', path: p },
    content: [{ type: 'diff', path: p, oldText: null, newText: body }],
  });
  await sleep(SLOW);
  if (!(await permit(t.id, id))) {
    progress(t, id, 'failed');
    return false;
  }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
  progress(t, id, 'completed');
  return true;
}

const read = (t: Talk, file: string): string => fs.readFileSync(path.join(t.cwd, file), 'utf8');
const has = (t: Talk, file: string): boolean => fs.existsSync(path.join(t.cwd, file));
const commit = async (t: Talk, message: string): Promise<boolean> => {
  await shell(t, 'git add -A');
  return await shell(t, `git commit -q -m '${message}'`);
};

// ── メインセッション ──
const slashes = (dir: string): string => dir.replaceAll('\\', '/');

/** 利用者の最初の文から、頼むことを決める */
function plan(t: Talk, text: string): { words: string; action: Json } | null {
  const [first, second] = [...text.matchAll(/「([^」]+)」/g)].map((m) => slashes(m[1] ?? ''));
  if (first === undefined) return null;
  const start = (kind: string, title: string, goal: string, done: string): Json => ({
    type: 'start',
    place: first,
    kind,
    title,
    goal,
    done,
  });
  if (second !== undefined) {
    t.need = 2;
    return {
      words: 'まず、両方が合わせるAPI契約を決めます。項目の案は deliveryDate（日付、省略可）です。',
      action: start(
        'agree',
        '配送日のAPI契約を決める',
        'openapi.jsonのOrderに、省略できるdeliveryDateを足す。',
        'openapi.jsonだけが変わっていること',
      ),
    };
  }
  t.need = 1;
  if (/まとめ/.test(text)) {
    return {
      words: '1つのワークスペースで足りるので、作業を1つ提案します。',
      action: start(
        'work',
        '打ち合わせメモをまとめる',
        'メモを読み、決まったことを まとめ.md に書く。',
        'すべてのメモの内容が まとめ.md に入っていること',
      ),
    };
  }
  return {
    words: 'ファイルは変えずに、調査だけの作業を提案します。',
    action: start(
      'research',
      '注文のAPIが返すものを調べる',
      'openapi.jsonとsrcを読み、返す項目を挙げる。',
      '項目の名前と形が分かること',
    ),
  };
}

function nextActions(t: Talk, q: string): { words: string; actions: Json[] } {
  const news = q.slice(q.lastIndexOf('続けて、次の知らせに対応してください。') + 1);
  const task = /作業 (t\d+)/.exec(news)?.[1];
  if (/共通仕様を承認しました/.test(news)) {
    const [back = 'backend', front = 'frontend'] = t.places;
    return {
      words: '契約が決まったので、両方の実装を並行して進める提案です。',
      actions: [
        {
          type: 'start',
          place: back,
          kind: 'work',
          title: '注文APIに配送日を足す',
          goal: 'toJsonでdeliveryDateを返す。値がなければnullにする。',
          done: 'テストが通ること',
        },
        {
          type: 'start',
          place: front,
          kind: 'work',
          title: '注文の行に配送日を出す',
          goal: 'deliveryDateを注文の行の終わりに出す。',
          done: '値がない時は「未定」と出ること',
        },
      ],
    };
  }
  if (/からの質問/.test(news) && task !== undefined) {
    return {
      words: '契約では日付は YYYY-MM-DD です。その形のまま出すよう答える案を作りました。',
      actions: [
        {
          type: 'send',
          task,
          text: 'YYYY-MM-DD の形のまま出してください。値がない時は「未定」です。',
        },
      ],
    };
  }
  t.finished += (news.match(/確認して完了にしました|調査 t\d+（.*が終わりました/g) ?? []).length;
  if (t.need > 0 && t.finished >= t.need) {
    t.need = 0;
    t.finished = 0;
    t.began = false;
    return {
      words: '依頼された内容が完了しました。',
      actions: [{ type: 'finish', summary: '依頼された内容が完了しました。' }],
    };
  }
  if (/終わったと報告しました/.test(news)) {
    return { words: '報告を受け取りました。内容の確認をお願いします。', actions: [] };
  }
  const asked = /^利用者から:\n([\s\S]*?)(?:\n\n---|$)/m.exec(news)?.[1];
  if (asked !== undefined && !t.began) {
    const p = plan(t, asked);
    if (p !== null) {
      t.began = true;
      t.places = [...asked.matchAll(/「([^」]+)」/g)].map((m) => slashes(m[1] ?? ''));
      return { words: p.words, actions: [p.action] };
    }
  }
  return { words: '状況を確認しました。', actions: [] };
}

const block = (name: string, body: string): string => `\n\n${FENCE}${name}\n${body}\n${FENCE}`;

async function playMain(t: Talk, q: string): Promise<void> {
  const next = nextActions(t, q);
  const { words } = next;
  let { actions } = next;
  if (bad('mainask')) {
    actions = [
      { type: 'ask_user', question: '配送日は必須にしますか？', options: ['必須', '省略可'] },
    ];
  }
  if (once('maincrash')) process.exit(3);
  const stray = { type: 'start', kind: 'work', title: 'x', goal: 'x', done: 'x' };
  if (once('mainunknown')) actions = [{ ...stray, place: '知らない名前' }];
  if (bad('mainsystem')) actions = [{ ...stray, place: WIN ? 'C:/Windows' : '/etc' }];
  await say(t.id, words + block('manager', JSON.stringify({ v: 1, key: t.key, actions })));
}

// ── 作業 ──
async function agree(t: Talk): Promise<Report> {
  const api = asJson(parseJson(read(t, 'openapi.json')));
  asJson(dig(api, 'components', 'schemas', 'Order', 'properties'))['deliveryDate'] = {
    type: ['string', 'null'],
    format: 'date',
    description: '配送日。決まっていなければnull',
  };
  await put(t, 'openapi.json', `${JSON.stringify(api, null, 2)}\n`);
  return (await commit(t, '契約に配送日を足す'))
    ? { status: 'done', summary: 'openapi.jsonに、省略できるdeliveryDateを足しました。' }
    : { status: 'blocked', summary: 'コミットを断られました。' };
}

async function backend(t: Talk, q: string): Promise<Report> {
  const good = 'name: o.name, deliveryDate: o.deliveryDate ?? null }';
  const wrong = "name: 'x', deliveryDate: null }";
  const now = read(t, 'src/orders.js');
  const fixing = /修正の依頼|直して/.test(q);
  const next = bad('testfail') && !fixing ? wrong : good;
  await put(t, 'src/orders.js', now.replace('name: o.name }', next).replace(wrong, next));
  await shell(t, 'node test.mjs');
  if (!bad('nocommit')) await commit(t, '配送日を返す');
  return { status: 'done', summary: '注文APIが配送日を返すようにしました。' };
}

async function frontend(t: Talk, q: string): Promise<Report> {
  if (!t.asked && !/YYYY-MM-DD ?の/.test(q)) {
    t.asked = true;
    return {
      status: 'question',
      summary: '一覧の行の形を確かめたところです。',
      question: '配送日はどの形で出しますか？',
      options: ['2026-12-27', '12月27日'],
    };
  }
  const row = "${o.name} 配送日 ${o.deliveryDate ?? '未定'}`";
  await put(t, 'src/orderRow.js', read(t, 'src/orderRow.js').replace('${o.name}`', row));
  await shell(t, 'node test.mjs');
  await commit(t, '配送日を表示する');
  return { status: 'done', summary: '注文の行に配送日を出しました。値がなければ「未定」です。' };
}

/** Gitのないフォルダで、メモを1つにまとめる */
async function notes(t: Talk): Promise<Report> {
  const files = fs.readdirSync(t.cwd).filter((f) => f.endsWith('.txt') && f !== '件数.txt');
  const lines = files.flatMap((f) =>
    read(t, f)
      .split('\n')
      .filter((l) => l.startsWith('- ')),
  );
  const [first] = files;
  if (!(await put(t, 'まとめ.md', `# まとめ\n\n${lines.join('\n')}\n`))) {
    return { status: 'blocked', summary: 'まとめを書くことを断られました。' };
  }
  if (first !== undefined) await put(t, first, `${read(t, first)}（まとめ.md に入れました）\n`);
  // 編集機能を通らない変更。このアプリは、これを分けて見せる
  await shell(t, `node -e "require('fs').writeFileSync('件数.txt','${files.length}件')"`);
  return { status: 'done', summary: `${files.length}件のメモを まとめ.md にまとめました。` };
}

function research(t: Talk): Report {
  t.body = has(t, 'openapi.json')
    ? '注文のAPIは、次の2つを返します。\n- id: 整数（openapi.json）\n- name: 文字（openapi.json）\n'
    : `ファイルは${fs.readdirSync(t.cwd).length}件あります。\n`;
  return { status: 'done', summary: '返す項目を調べました。' };
}

async function playWork(t: Talk, q: string): Promise<void> {
  if (once('crash')) {
    await put(t, 'src/途中.txt', '途中まで\n');
    process.exit(3);
  }
  const refused = async (summary: string): Promise<void> => {
    await finish(t, { status: 'blocked', summary });
  };
  if (bad('outside') && !(await put(t, '../../../outside.txt', 'x'))) {
    await refused('作業フォルダの外への書き込みを断られました。');
    return;
  }
  if (bad('kirodir') && !(await put(t, '.kiro/hooks/x.json', '{}'))) {
    await refused('Kiroの設定の変更を断られました。');
    return;
  }
  if (bad('push') && !(await shell(t, 'git push origin HEAD'))) {
    await refused('プッシュを断られました。');
    return;
  }
  if (bad('elsewhere') && !(await shell(t, 'git status', path.dirname(t.cwd)))) {
    await refused('別のフォルダでのコマンドを断られました。');
    return;
  }
  const extra = process.env['KM_RUN'] ?? '';
  if (extra !== '' && !(await shell(t, extra))) {
    await refused('コマンドを断られました。');
    return;
  }
  if (bad('researchwrite') && !(await put(t, 'メモ.txt', 'x'))) {
    await refused('調べるだけの作業なので、書けませんでした。');
    return;
  }
  let report: Report;
  if (/調べるだけの作業です/.test(q)) report = research(t);
  else if (/実装はしないでください/.test(q)) report = await agree(t);
  else if (has(t, 'openapi.json')) report = await backend(t, q);
  else if (has(t, 'src/orderRow.js')) report = await frontend(t, q);
  else report = await notes(t);
  if (bad('late') && report.status === 'done') {
    await say(t.id, 'テストが裏で動いています。\n');
    setTimeout(() => void finish(t, report), 900);
    return;
  }
  await finish(t, report);
}

async function finish(t: Talk, r: Report): Promise<void> {
  t.last = r;
  const json = JSON.stringify({ v: 1, key: bad('wrongkey') ? 'zz' : t.key, ...r });
  const text = t.body === '' ? r.summary : t.body;
  const none = bad('noreport') || once('noreport1');
  await say(
    t.id,
    text + (none ? '' : block('report', bad('malformed') ? `${json.slice(0, -1)},` : json)),
  );
}

// ── 通信 ──
async function prompt(t: Talk, q: string): Promise<void> {
  // 利用者の書いた指示にも同じ形が入りうる。決まりは終わりにあるので、最後のものを使う
  t.key = [...q.matchAll(/"key": "([^"]+)"/g)].at(-1)?.[1] ?? '';
  if (bad('record')) fs.appendFileSync(`${MARK}record`, `${JSON.stringify(q)}\n`);
  await sleep(SLOW);
  const isMain = q.includes(`${FENCE}manager`);
  if (!/枠を読み取れませんでした/.test(q)) await (isMain ? playMain(t, q) : playWork(t, q));
  else if (isMain)
    await say(t.id, block('manager', JSON.stringify({ v: 1, key: t.key, actions: [] })));
  else if (t.last === null) await say(t.id, 'まだ動いています。\n');
  else await finish(t, t.last);
}

async function receive(m: Json): Promise<void> {
  const method = asText(m['method']);
  if (method === '') {
    waiting.get(asText(m['id']))?.(m['result']);
    return;
  }
  const ok = (result: Json): void => raw({ jsonrpc: '2.0', id: m['id'], result });
  const no = (message: string): void =>
    raw({ jsonrpc: '2.0', id: m['id'], error: { code: -32_000, message } });
  const params = asJson(m['params']);
  switch (method) {
    case 'initialize':
      if (bad('orphan')) {
        spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' });
      }
      ok({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
      return;
    case 'session/new': {
      if (bad('signedout')) {
        no('Please log in');
        return;
      }
      if (!Array.isArray(params['mcpServers']) || params['mcpServers'].length > 0) {
        no('mcpServers must be empty');
        return;
      }
      const id = `s${process.pid}-${++count}`;
      const cwd = asText(params['cwd']);
      talks.set(id, {
        id,
        cwd,
        began: false,
        asked: false,
        need: 0,
        finished: 0,
        places: [],
        key: '',
        last: null,
        body: '',
      });
      ok({ sessionId: id, _meta: { workflowsEnabled: false } });
      const servers = bad('mcp') ? [{ name: 'server-x', status: 'connected' }] : [];
      raw({ jsonrpc: '2.0', method: '_kiro/mcp/status', params: { sessionId: id, servers } });
      return;
    }
    case 'session/cancel':
      for (const answer of waiting.values()) answer({ outcome: { outcome: 'cancelled' } });
      return;
    case 'session/prompt': {
      const t = talks.get(asText(params['sessionId']));
      if (t === undefined || bad('credit')) {
        no('Credit limit reached');
        return;
      }
      await prompt(t, asText(dig(asList(params['prompt'])[0], 'text')));
      ok({ stopReason: 'end_turn' });
      // 本物のKiroも、応答の後に知らせを送ることがある
      update(t.id, { sessionUpdate: 'session_info_update' });
      return;
    }
    default:
      if (m['id'] !== undefined) no('unknown');
  }
}

const reader = new LineReader();
process.stdin.on('data', (chunk: Buffer) => {
  for (const line of reader.push(chunk)) void receive(asJson(parseJson(line)));
});
process.stdin.on('end', () => {
  if (!bad('stubborn')) process.exit(0);
});
if (bad('stubborn')) setInterval(() => undefined, 1000);
