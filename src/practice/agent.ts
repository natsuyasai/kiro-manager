// 練習用の「模擬の相手」。Kiroではありません。ネットワークもAIも使わず、サンプルの依頼の筋書きだけを演じます。
// KM_BAD で、わざと失敗させられます（試験用）。KM_RUN のコマンドは、作業の初めに実行しようとします（試験用）。KM_FREE のコマンドは、許可を求めずに実行します（試験用）。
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
/** 会話をまとめるのにかかる時間 */
const PACK_MS = Number(process.env['KM_PACK_MS'] ?? 1000);
/** ワークフローの途中で、続きの合図を待つ長さの上限 */
const HOLD_MS = Number(process.env['KM_FLOW_QUIET'] ?? 60_000);
/** 応答のたびに知らせる、コンテキスト使用量。なければ応答のたびに少しずつ増やし、noneなら知らせない */
const FILLED = process.env['KM_FILLED'];
const MARK = process.env['KM_PRACTICE'] ?? '';
const WIN = process.platform === 'win32';
const FENCE = '```';
// 動いている番号と場所を残す（試験用）
const HERE = process.env['KM_HERE'];
const here = (pid: number | undefined): void => {
  if (HERE !== undefined) fs.writeFileSync(path.join(HERE, String(pid)), process.cwd());
};
here(process.pid);
/** Windowsは、終わったプロセスの番号をすぐ使い回す。会話の番号が重ならないよう、始まった時刻を付ける */
const BORN = String(Date.now()).slice(-7);

/** 1回だけ失敗する。2回目からは成功する */
const once = (name: string): boolean => {
  if (!bad(name) || fs.existsSync(MARK + name)) return false;
  fs.writeFileSync(MARK + name, '');
  return true;
};

interface Report {
  status: 'done' | 'question' | 'blocked' | 'plan';
  summary: string;
  question?: string;
  options?: string[];
  steps?: { id: string; title: string; what: string; changes: boolean }[];
}
/** 承認された計画の手順。メインセッションが覚えている分 */
interface Known {
  place: string;
  title: string;
  kind: string;
  begun: boolean;
  done: boolean;
}
/** 依頼1つ分。計画で任せる進め方で、メインセッションが覚えている分 */
interface Request {
  /** 依頼の番号。まだ知らなければ、自分で付けた名前 */
  id: string;
  title: string;
  places: string[];
  steps: Map<string, Known>;
  /** 結果まで済んだ作業 */
  over: Set<string>;
  /** 利用者に聞いている、作業の番号 */
  relayed: string;
  /** 答えを聞いてから計画を作る文 */
  waits: string;
}
interface Talk {
  /** 記憶の番号と内容 */
  notes: Map<string, string>;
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
  /** 聞き直された応答の終わりをまたいで送る報告 */
  ended?: Report;
  /** 自動承認の相談で出した案 */
  advice?: Json;
  /** 指示の書き換えの案。出さなかった時はnull */
  fixed?: string | null;
  last: Report | null;
  body: string;
  requests: Request[];
  /** ワークフローが有効な会話 */
  flows: boolean;
  /** できるまで繰り返す進め方を使える */
  goals: boolean;
  /** 写した会話 */
  copied: boolean;
  /** コードの索引を使える */
  code: boolean;
  /** 自分の判断で、コマンドを裏で始めてよい */
  backs: boolean;
  /** 作業の初めに受け取った指示 */
  order: string;
  /** 計画で進めるよう、書き方で伝えられた会話か */
  planning: boolean;
  /** メインセッションとして受け取った文の数 */
  turns: number;
  /** 使用量を増やすために数える、応答の数 */
  said: number;
  /** 計画に入れる段 */
  plan: ('read' | 'change' | 'review')[];
  model: string;
  /** 指定されたエフォート。空なら、モデルの標準 */
  effort: string;
  /** 応答の途中か */
  busy: boolean;
  /** 受け取って、まだ読んでいない途中の指示 */
  steers: { id: string; text: string }[];
  /** 応答を止める求めを受けた時に呼ぶ */
  stop: (() => void) | null;
  /** 止められた応答。続きを演じない */
  dead: boolean;
  /** ワークフローの後に、自分から結果を確かめている途中 */
  closing?: boolean;
}
/** 動いているワークフロー */
interface Flow {
  id: string;
  parent: Talk;
  over: boolean;
  /** 質問で止まっている段。返事が来たら進む */
  resume: ((answer: string) => void) | null;
  /** 質問している段のセッション */
  asker: string;
  status: string;
  steps: Json[];
  /** 残りの段を足す知らせを送ったか */
  queued: boolean;
}

const talks = new Map<string, Talk>();
const flows = new Map<string, Flow>();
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

const info = (id: string, kiro: Json): void =>
  update(id, { sessionUpdate: 'session_info_update', _meta: { kiro } });

const never = async (): Promise<never> => await new Promise<never>(() => {});

/** 応答が止められた */
const gone = (t: Talk): boolean => t.dead;

/** 操作の区切りで、届いている途中の指示を読む */
async function readSteers(t: Talk): Promise<void> {
  if (bad('steerlost')) return;
  for (const { id, text } of t.steers.splice(0)) {
    info(t.id, { kind: 'steering_injected', messageId: id, content: text });
    const [, said = ''] = /\n([\s\S]*)$/.exec(text) ?? [];
    await say(t.id, `途中の指示「${said}」を読みました。\n`);
  }
}

async function permit(id: string, toolCallId: string, more: Json = {}): Promise<boolean> {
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
    params: { sessionId: id, toolCall: { toolCallId }, options, ...more },
  });
  const picked = dig(await answer, 'outcome', 'optionId');
  // 「常に許可」を選ばれたら印を残す。このアプリは選んではいけない
  if (picked === 'always') fs.writeFileSync(`${MARK}ALWAYS`, '');
  return picked === 'o';
}

// ── モデルとエフォート ──
const MODELS = [
  { value: 'auto', name: 'Auto', rate: 1, levels: [], standard: '' },
  {
    value: 'practice-a',
    name: '練習用A',
    rate: 1,
    levels: ['low', 'medium', 'high'],
    standard: 'medium',
  },
  {
    value: 'practice-b',
    name: '練習用B',
    rate: 2.2,
    levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    standard: 'high',
  },
  { value: 'practice-c', name: '練習用C', rate: 0.3, levels: [], standard: '' },
].filter((m) => !bad(m.value === 'practice-b' ? 'nomodelb' : `no${m.value}`));
/** 利用者のKiroの設定で決まるモデル */
const OWN_MODEL = bad('ownmodel') || bad('noauto') ? 'practice-b' : 'auto';

const modelOf = (t: Talk): (typeof MODELS)[number] | undefined =>
  MODELS.find((m) => m.value === t.model);

/** 本物と同じように、エフォートの項目は、今のモデルにある時だけ入れる */
function optionsOf(t: Talk, all = true): Json[] {
  const now = modelOf(t);
  const listed = all ? MODELS : MODELS.filter((m) => m === now);
  const options = listed.map(({ value, name, rate, levels, standard }) => ({
    value,
    name,
    _meta: {
      kiro: {
        rateMultiplier: rate,
        hasEffort: levels.length > 0,
        ...(levels.length > 0 ? { effortLevels: levels, defaultEffortLevel: standard } : {}),
      },
    },
  }));
  const model = { type: 'select', id: 'model', category: 'model', currentValue: t.model, options };
  if (now === undefined || now.levels.length === 0) return [model];
  const effort = {
    type: 'select',
    id: 'effortLevel',
    category: 'thought_level',
    currentValue: t.effort === '' ? now.standard : t.effort,
    options: now.levels.map((value) => ({ value, name: value })),
  };
  return [model, effort];
}
const tellOptions = (t: Talk): void =>
  update(t.id, { sessionUpdate: 'config_option_update', configOptions: optionsOf(t) });

const setLog = (line: string): void => {
  if (bad('setlog')) fs.appendFileSync(`${MARK}sets`, `${line}\n`);
};

/** 知らない値は、本物と同じように、誤りにせず無視する */
function setOption(t: Talk, id: string, value: string): void {
  setLog(`${id}=${value}`);
  if (bad('setignored')) return;
  if (id === 'model' && MODELS.some((m) => m.value === value)) {
    t.model = value;
    // 前のエフォートは、次のモデルにもあれば残る
    if (modelOf(t)?.levels.includes(t.effort) !== true) t.effort = '';
  }
  if (id === 'effortLevel' && modelOf(t)?.levels.includes(value) === true) t.effort = value;
}

/** 会話を進めるエージェント。フォルダに定義があれば、一覧に足す */
function modesIn(cwd: string): Json {
  const dir = path.join(cwd, '.kiro', 'agents');
  const own = fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => path.parse(f).name) : [];
  const availableModes = ['vibe', 'spec', ...own].map((id) => ({ id, name: id }));
  return { currentModeId: 'vibe', availableModes };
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
  // 本物は、自分の設定で許可されたコマンドについて、許可を求めない
  const allowed = command === process.env['KM_FREE'] || (await permit(t.id, id));
  if (gone(t)) return await never();
  if (!allowed) {
    progress(t, id, 'failed');
    if (!bad('detour')) return false;
    // 拒否された理由を読んで、別の方法で続ける
    for (const end = Date.now() + 3000; t.steers.length === 0 && Date.now() < end;) await sleep(20);
    await readSteers(t);
    return true;
  }
  progress(t, id, 'in_progress');
  if (bad('hang')) {
    here(spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' }).pid);
    // 終わらないコマンド
    await new Promise(() => {});
  }
  // 止める求めが来るまで終わらない
  if (once('hang1')) await never();
  await sleep(SLOW);
  if (gone(t)) return await never();
  const utf8 = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ';
  const o = { cwd: cwd ?? t.cwd, encoding: 'utf8', windowsHide: true } as const;
  const r = WIN
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', utf8 + command], o)
    : spawnSync('sh', ['-c', command], o);
  const rawOutput = { items: [{ Text: r.stdout + r.stderr }] };
  progress(t, id, bad('background') ? 'in_progress' : 'completed', { rawOutput });
  if (!bad('steerlate')) await readSteers(t);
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
  // 本物は、自分の設定で許可された書き込みについて、許可を求めない
  const allowed = bad('freewrite') || (await permit(t.id, id));
  if (gone(t)) return await never();
  if (!allowed) {
    progress(t, id, 'failed');
    return false;
  }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
  progress(t, id, 'completed');
  if (!bad('steerlate')) await readSteers(t);
  return true;
}

/** ファイルを読む許可を求める */
async function look(t: Talk, file: string): Promise<void> {
  const id = toolId();
  update(t.id, {
    sessionUpdate: 'tool_call',
    toolCallId: id,
    title: `読む ${file}`,
    kind: 'read',
    status: 'pending',
    rawInput: { path: file },
  });
  progress(t, id, (await permit(t.id, id)) ? 'completed' : 'failed');
}

/**
 * サブエージェントに任せる。本物と同じく、中の返事と操作も、親と同じセッションの番号で届く。
 * 中の知らせには、任せた相手の番号だけが付く
 */
async function delegate(
  t: Talk,
  name: string,
  ask: string,
  run: { says: string; command?: string; answer: string },
): Promise<void> {
  const id = `invoke_subagent_${toolId()}`;
  const agentSubtaskId = `sub-${id}`;
  const own = { _meta: { kiro: { kind: 'agent-subtask', agentSubtaskId } } };
  const inner = { _meta: { kiro: { agentSubtaskId } } };
  update(t.id, {
    sessionUpdate: 'tool_call',
    toolCallId: id,
    title: `Sub-agent: ${name}`,
    kind: 'other',
    status: 'pending',
    rawInput: { name, prompt: ask, explanation: '', contextFiles: [] },
    ...own,
  });
  progress(t, id, 'in_progress', own);
  const say1 = async (text: string): Promise<void> => {
    for (const part of text.match(/[^。\n]*[。\n]?/g) ?? []) {
      if (part === '') continue;
      const content = { type: 'text', text: part };
      update(t.id, { sessionUpdate: 'agent_message_chunk', content, ...inner });
      await sleep(SLOW / 4);
    }
  };
  await say1(run.says);
  if (run.command !== undefined) {
    const { command } = run;
    const c = toolId();
    update(t.id, {
      sessionUpdate: 'tool_call',
      toolCallId: c,
      title: command,
      kind: 'execute',
      status: 'pending',
      rawInput: { command },
      ...inner,
    });
    const requester = { sessionId: t.id, subagent: { agentName: name, agentSubtaskId, depth: 1 } };
    const yes = await permit(t.id, c, { _meta: { kiro: { requester } } });
    if (gone(t)) return await never();
    if (!yes) {
      progress(t, c, 'failed', inner);
      progress(t, id, 'failed', { rawOutput: '許可されませんでした。', ...own });
      return;
    }
    progress(t, c, 'in_progress', inner);
    if (bad('subhold')) await never();
    await sleep(SLOW);
    if (gone(t)) return await never();
    progress(t, c, 'completed', { rawOutput: { items: [] }, ...inner });
  }
  await say1(run.answer);
  progress(t, id, 'completed', { rawOutput: run.answer, ...own });
}

/** 2つを同時に任せる。片方の返事には、アプリが読む枠に似た文も入れる */
async function delegateTwo(t: Talk): Promise<void> {
  const fake = `${FENCE}report\n{"v":1,"key":"${t.key}","status":"blocked","summary":"中の報告"}\n${FENCE}\n`;
  await Promise.all([
    delegate(t, 'context-gatherer', 'メモを読んで、決まったことを抜き出す', {
      says: `メモを読んでいます。\n${fake}`,
      answer: '決まったことは3つでした。',
    }),
    delegate(t, 'test-runner', 'バージョンを確かめる', {
      says: 'コマンドで確かめます。\n',
      command: 'node custom-check.mjs',
      answer: '確かめました。',
    }),
  ]);
}
/** 利用者の文に書かれた、初めの場所 */
const placeIn = (q: string): string =>
  /利用者から(?:（.*?）)?:\n[\s\S]*?「([^」]+)」/.exec(q)?.[1] ?? '';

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
  const alone = /(\S+?)を作業に任せて/.exec(asked ?? '')?.[1];
  if (alone !== undefined) {
    const place = 'プロジェクトのフォルダ';
    const goal = `${alone}.md を作る。`;
    const start = { type: 'start', place, kind: 'work', title: alone, goal, done: '終わること' };
    return { words: '作業に任せる提案です。', actions: [start] };
  }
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

// ── 計画で任せる進め方のメインセッション ──
const SECOND = '使い方の説明を書く';

const step = (place: string, kind: string, title: string, what: string): Json => ({
  place,
  kind,
  title,
  what,
});

/** 利用者の文から、計画を1つ作る */
function planFor(r: Request, text: string): { words: string; actions: Json[] } {
  const named = [...text.matchAll(/「([^」]+)」/g)].map((m) => slashes(m[1] ?? ''));
  if (named.length > 0) r.places = named;
  const [first, second] = r.places;
  const none = { words: '状況を確認しました。', actions: [] };
  const plans = (words: string, goal: string, steps: Json[]) => {
    if (r.title === '') r.title = goal;
    return { words, actions: [{ type: 'plan', request: r.id, goal, steps }] };
  };
  if (first === undefined) return none;
  if (/使い方/.test(text)) {
    return plans('説明を書く作業を、計画に追加します。', SECOND, [
      step(first, 'work', SECOND, '配送日の使い方をREADME.mdに書く。'),
    ]);
  }
  if (second !== undefined) {
    return plans(
      '先に、APIと画面が合わせる契約を決め、その後に両方を並行して変更します。',
      '注文に配送日を足す',
      [
        step(first, 'agree', '配送日のAPI契約を決める', '省略できるdeliveryDateを、契約に足す。'),
        step(first, 'work', '注文APIに配送日を足す', 'APIが配送日を返すようにする。'),
        step(second, 'work', '注文の行に配送日を出す', '注文の一覧に配送日を表示する。'),
      ],
    );
  }
  if (bad('mainscout') && r.title === '') {
    // 先に調べ、結果を見てから計画を出す
    r.waits = text;
    r.title = '打ち合わせメモをまとめる';
    const what = { title: 'メモの数を調べる', goal: '数える。', done: '数が分かること' };
    const scout = { type: 'start', request: r.id, place: first, kind: 'research', ...what };
    return { words: '先に調べます。', actions: [scout] };
  }
  if (/まとめ/.test(text)) {
    return plans('メモを1つのファイルにまとめます。', '打ち合わせメモをまとめる', [
      step(
        first,
        'work',
        '打ち合わせメモをまとめる',
        'メモを読み、決まったことを まとめ.md に書く。',
      ),
    ]);
  }
  const research = {
    type: 'start',
    request: r.id,
    place: first,
    kind: 'research',
    title: '注文のAPIが返すものを調べる',
    goal: 'openapi.jsonとsrcを読み、返す項目を挙げる。',
    done: '項目の名前と形が分かること',
  };
  r.title = research.title;
  return { words: 'ファイルは変えずに調べます。', actions: [research] };
}

/** 始められる手順を始める。共通仕様があれば、それだけを先にする */
function begin(r: Request): Json[] {
  const left = [...r.steps].filter(([, s]) => !s.begun);
  const agree = left.filter(([, s]) => s.kind === 'agree');
  return (agree.length > 0 ? agree : left).map(([step, s]) => {
    s.begun = true;
    return { type: 'start', step, goal: `${s.title}。`, done: 'テストが通ること' };
  });
}

const HELP = 'YYYY-MM-DD の形のまま出してください。値がない時は「未定」です。';
const send = (task: string, text: string): Json => ({ type: 'send', task, text });

/** ワークスペースと同じ名前の別のフォルダに書こうとして、断られた理由 */
const STRAY = /ワークスペース「([^」]+)」の本当のフォルダは/;
/** 断られた理由が、応答の途中で届くのを待つ */
async function toldWhy(t: Talk): Promise<boolean> {
  if (bad('nosteer')) return false;
  for (const end = Date.now() + 3000; t.steers.length === 0 && Date.now() < end;) await sleep(20);
  const why = t.steers.some((s) => STRAY.test(s.text));
  await readSteers(t);
  return why;
}
/** そのワークスペースの作業に任せ直す計画 */
const handOff = (place: string, title = 'レポート'): Json[] => [
  { type: 'plan', goal: title, steps: [step(place, 'work', title, `${title}.md を作る。`)] },
];

/** 自分でプロジェクトのフォルダに書く依頼。することか、書いた結果を返す */
async function ownWork(t: Talk, q: string): Promise<string | Json[] | null> {
  const said = q.slice([...q.matchAll(/利用者から(?:（.*?）)?:\n/g)].at(-1)?.index ?? q.length);
  const file = /お知らせ/.test(said)
    ? 'お知らせ.md'
    : /メモに/.test(said)
      ? 'メモ.md'
      : 'レポート.md';
  if (!/レポート|お知らせの文|メモに追記/.test(said)) return null;
  const dir = /([^\s「」]+)の中に/.exec(said)?.[1];
  const at = dir === undefined ? file : `${dir}/${file}`;
  const before = has(t, at) ? read(t, at) : '# まとめ\n';
  if (!(await put(t, at, `${before}メインセッションの追記\n`)))
    return dir !== undefined && (await toldWhy(t)) ? handOff(dir) : '書き込みを拒否されました。';
  const run = process.env['KM_MAINRUN'] ?? '';
  if (run !== '' && !(await shell(t, run))) return 'コマンドを拒否されました。';
  return `${at} に書きました。`;
}

const requestOf = (t: Talk, id: string): Request => {
  const old = t.requests.find((r) => r.id === id);
  if (old !== undefined) return old;
  const made = {
    id,
    title: '',
    places: [],
    steps: new Map<string, Known>(),
    over: new Set<string>(),
    relayed: '',
    waits: '',
  };
  t.requests.push(made);
  return made;
};

interface Answer {
  words?: string;
  actions: Json[];
}

/** 新しい用事か、番号を付けて頼まれた依頼の文への答え */
function toRequest(r: Request, said: string): Answer {
  const answer = /への回答: (.+)/.exec(said)?.[1];
  if (answer !== undefined && r.waits !== '') {
    const text = r.waits;
    r.waits = '';
    return planFor(r, text);
  }
  if (answer !== undefined && r.relayed !== '') {
    const to = r.relayed;
    r.relayed = '';
    return { words: 'その形で進めます。', actions: [send(to, answer)] };
  }
  const name = /(?:を渡して)?([^\s「」]+?)を作業に任せて/.exec(
    said.replace(/^.*を渡して/, ''),
  )?.[1];
  if (name !== undefined) {
    const given = /^(.+)を渡して/.exec(said)?.[1];
    r.title = name;
    const start = {
      type: 'start',
      request: r.id,
      place: 'プロジェクトのフォルダ',
      kind: 'work',
      title: name,
      goal: `${name}.md を作る。`,
      done: 'ファイルがあること',
      files: given === undefined ? [] : given.split('、'),
    };
    return { words: '作業に任せて、作っておきます。', actions: [start] };
  }
  if (bad('mainlone')) {
    // 計画を出さずに作業を1つ頼み、次に話しかけられたら、終わったと言う
    if (r.title !== '') return { words: '', actions: [doneWith(r)] };
    r.title = 'メモを直す';
    const [place = ''] = [...said.matchAll(/「([^」]+)」/g)].map((m) => slashes(m[1] ?? ''));
    const one = {
      place,
      kind: 'work',
      title: r.title,
      goal: 'メモをまとめる。',
      done: '終わること',
    };
    return { words: '1つ進めてもらいます。', actions: [{ type: 'start', request: r.id, ...one }] };
  }
  if (!/「|作り直して|使い方/.test(said)) return { words: '分かりました。', actions: [] };
  if (bad('mainaskfirst') && r.title === '') {
    r.waits = said;
    r.title = /まとめ/.test(said) ? '打ち合わせメモをまとめる' : '注文に配送日を足す';
    const question = /まとめ/.test(said)
      ? 'まとめの形はどうしますか？'
      : '配送日は必須にしますか？';
    const options = /まとめ/.test(said) ? ['箇条書き', '表'] : ['必須', '省略可'];
    return { actions: [{ type: 'ask_user', request: r.id, question, options }] };
  }
  const again = /作り直して/.test(said) ? r.places.map((p) => `「${p}」`).join('') : said;
  return planFor(r, again);
}

let names = 0;
/** 利用者の文への答え。別々の用事は、依頼を分ける */
function toUser(t: Talk, label: string, said: string): Answer {
  const keep = /([\s\S]*)覚えておいて/.exec(said)?.[1]?.trim();
  if (keep !== undefined && keep !== '')
    return { words: '分かりました。', actions: [{ type: 'remember', text: keep }] };
  const drop = /^(.+)のことは忘れて/.exec(said)?.[1];
  const note = [...t.notes].find(([, text]) => drop !== undefined && text.includes(drop))?.[0];
  if (note !== undefined) return { words: '分かりました。', actions: [{ type: 'forget', note }] };
  const id = /(k\d+)/.exec(label)?.[1];
  const how = /(?:依頼は|を)(止めて|再開して)/.exec(said)?.[1];
  if (how !== undefined) {
    const about = said.slice(0, 2);
    const hit = t.requests.find((r) => r.title.includes(about));
    const type = how === '止めて' ? 'stop' : 'resume';
    if (hit !== undefined) return { words: '分かりました。', actions: [{ type, request: hit.id }] };
  }
  const fresh = (text: string): Answer => {
    const r = requestOf(t, `r${++names}`);
    const { words = '', actions } = toRequest(r, text);
    const title = r.title === '' ? jobName(text) : r.title;
    return { words, actions: [{ type: 'request', name: r.id, title }, ...actions] };
  };
  const [first = '', ...rest] = said.split('あと、');
  // 番号のある文でも、分けた依頼のすべてに、自分で名前を付けることがある
  const isNew = /「/.test(first) && !/への回答: /.test(first);
  const asked = t.requests.find((r) => r.relayed !== '' || r.waits !== '');
  const old = (/回答/.test(first) ? asked : undefined) ?? t.requests[0];
  const main =
    id !== undefined && !(bad('mainaskfirst') && rest.length > 0)
      ? toRequest(requestOf(t, id), first)
      : isNew || old === undefined
        ? fresh(first)
        : toRequest(old, first);
  const all = [main, ...rest.map(fresh)];
  return {
    words: all.map((a) => a.words ?? '').join(''),
    actions: all.flatMap((a) => a.actions),
  };
}
const jobName = (text: string): string => (text.trim().split('\n')[0] ?? '').slice(0, 20);

/** 届いた知らせ1つへの答え */
function answerTo(t: Talk, news: string): Answer {
  const user = /^利用者から(（.*?）)?:\n([\s\S]*)/.exec(news);
  if (user !== null) return toUser(t, user[1] ?? '', user[2] ?? '');
  const number = /^［依頼 (k\d+)］/.exec(news)?.[1];
  const r = number === undefined ? t.requests[0] : requestOf(t, number);
  return r === undefined ? { actions: [] } : toNews(r, news.replace(/^［依頼 k\d+］/, ''));
}

function toNews(r: Request, news: string): Answer {
  const task = /作業 (t\d+)/.exec(news)?.[1] ?? '';
  if (/承認しました。始められる手順/.test(news)) {
    const extra = {
      type: 'start',
      request: r.id,
      place: r.places[0] ?? '',
      kind: 'work',
      title: '計画にない作業',
      goal: 'x',
      done: 'x',
    };
    return {
      words: '計画に沿って始めます。',
      actions: [
        ...begin(r),
        ...(bad('mainextra') ? [extra] : []),
        ...(bad('mainfinish')
          ? [{ type: 'finish', request: r.id, summary: '終わりました。' }]
          : []),
      ],
    };
  }
  if (bad('mainsilent')) return { actions: [] };
  const stray = STRAY.exec(news)?.[1];
  // 作業が断られたのなら、その作業の題名のファイルを、ワークスペースの作業に任せ直す
  if (stray !== undefined) {
    const title = /^作業 t\d+「(?:[^」]+\/)?([^」/]+)」/.exec(news)?.[1];
    return { actions: handOff(stray, title).map((a) => ({ ...a, request: r.id })) };
  }
  // 調べるだけの依頼なら、分かったことを伝えて終える
  if (/^調査 t\d+（.*が終わりました/.test(news) && bad('mainscout') && r.waits !== '') {
    const text = r.waits;
    r.waits = '';
    return planFor(r, text);
  }
  if (/^調査 t\d+（.*が終わりました/.test(news) && r.steps.size === 0)
    return { words: '調べ終わりました。', actions: [doneWith(r)] };
  if (/利用者が再開しました/.test(news)) {
    const waits = [...r.steps.values()].some((s) => s.kind === 'agree' && s.begun && !s.done);
    return { actions: waits ? [] : begin(r) };
  }
  if (/共通仕様として記録しました/.test(news))
    return { words: '契約が決まったので、APIと画面の変更を始めます。', actions: begin(r) };
  if (/からの質問/.test(news)) {
    if (!bad('mainrelay')) return { actions: [send(task, HELP)] };
    r.relayed = task;
    const question = '配送日はどの形で出しますか？';
    const options = ['2026-12-27', '12月27日'];
    return { actions: [{ type: 'ask_user', request: r.id, question, options }] };
  }
  if (/受け入れられません。テストに不合格/.test(news))
    return {
      words: 'テストに不合格だったので、直してもらいます。',
      actions: [send(task, '直してください。')],
    };
  if (/が終わったと報告しました/.test(news)) {
    if (bad('mainloop') || (bad('memoloop') && /メモ/.test(r.title)))
      return { actions: [send(task, 'もう一度お願いします。')] };
    if (/マージ待ちです/.test(news)) r.over.add(task);
    else if (/よければ "accept"/.test(news) || bad('acceptall')) {
      if (!/「配送日のAPI契約を決める」/.test(news) && !bad('acceptall')) r.over.add(task);
      return { actions: [{ type: 'accept', task }] };
    } else if (/テストに不合格/.test(news)) return { actions: [send(task, '直してください。')] };
    else if (/コミットしていない変更が/.test(news))
      return { actions: [send(task, `変更をコミットしてください。${HELP}`)] };
    return { actions: [] };
  }
  if (news.startsWith('今、この依頼では、動いている作業がなく')) {
    const rest = begin(r);
    return rest.length > 0
      ? { actions: rest }
      : { words: 'すべて終わりました。', actions: [doneWith(r)] };
  }
  return { actions: [] };
}
const DONE = '依頼された内容が完了しました。';
const doneWith = (r: Request): Json => ({ type: 'finish', request: r.id, summary: DONE });

/** 知らせに書かれた番号と手順を覚える。始め直した時も、記録の文から分かる */
function learn(t: Talk, q: string): void {
  const step = /^- (s\d+): (.*?)「(.+?)」（(\w+)）: .*?(?: … (.+?)(?:、作業 t\d+)?)?$/;
  const head =
    /^依頼 (k\d+) の承認済みの計画「(.+?)」:|^［依頼 (k\d+)］利用者が計画「(.+?)」を、.*で承認しました/;
  let now = requestOf(t, t.requests[0]?.id ?? 'k0');
  for (const line of q.split('\n')) {
    const note = /^- (m\d+): (.+)$/.exec(line);
    if (note !== null) t.notes.set(note[1] ?? '', note[2] ?? '');
    const told = /新しい依頼「(.+?)」の番号は (k\d+) です。/.exec(line);
    const named = t.requests.find((r) => r.id.startsWith('r') && r.title === told?.[1]);
    if (named !== undefined) named.id = told?.[2] ?? '';
    const plan = head.exec(line);
    if (plan !== null) {
      now = requestOf(t, plan[1] ?? plan[3] ?? '');
      if (now.title === '') now.title = plan[2] ?? plan[4] ?? '';
    }
    const [, id = '', place = '', title = '', kind = '', state = '開始前'] = step.exec(line) ?? [];
    if (id === '') continue;
    // 頼んだ開始が、使われなかったこともある。記録の様子に合わせる
    now.steps.set(id, { place, title, kind, begun: state !== '開始前', done: state === '完了' });
    if (!now.places.includes(place)) now.places.push(place);
  }
  t.requests = t.requests.filter((r) => r.id !== 'k0');
}

const ask = (question: string): Json => ({ type: 'ask_user', question, options: ['省略可'] });

function lead(t: Talk, q: string): { words: string; actions: Json[] } {
  learn(t, q);
  const text = q.replace(/\n\n---\n返答のいちばん最後に[\s\S]*$/, '');
  const start =
    /^(?:［依頼 k\d+］)?(利用者から(（.*?）)?:|利用者が|作業 t|調査 t|共通仕様|今、|計画|新しい依頼|（今の依頼|前の応答で|「)/;
  const parts: string[] = [];
  for (const part of text.split('\n\n')) {
    if (start.test(part) || parts.length === 0) parts.push(part);
    else parts.push(`${parts.pop() ?? ''}\n\n${part}`);
  }
  const answers = parts.filter((p) => start.test(p)).map((p) => answerTo(t, p));
  const actions = answers.flatMap((a) => a.actions);
  const words = answers.map((a) => a.words ?? '').join('');
  const planned = actions.some((a) => a['type'] === 'plan');
  if (/と報告しました/.test(text) && !isUser(parts) && once('mainlearns'))
    actions.push({ type: 'remember', text: 'メモは3件ある。' });
  const done = t.requests.find((r) => r.over.size > 0);
  if (done !== undefined && !isUser(parts) && once('mainadds')) {
    const title = '頼まれていない作業';
    const steps = [step(done.places[0] ?? '', 'work', title, 'ついでに直す。')];
    return { words, actions: [...actions, { type: 'plan', request: done.id, goal: title, steps }] };
  }
  if (bad('mainresume') && !isUser(parts))
    actions.push(...t.requests.map((r) => ({ type: 'resume', request: r.id })));
  if (planned && bad('mainask2')) {
    return { words: '', actions: [ask('配送日は必須にしますか？'), ask('画面にも出しますか？')] };
  }
  if (planned && bad('mainearly'))
    actions.push({ type: 'start', step: 's1', goal: 'x', done: 'x' });
  const [place = ''] = t.requests.at(-1)?.places ?? [];
  if (planned && bad('mainclaims')) {
    const stray = { type: 'start', place, kind: 'work', title: 'x', goal: 'x', done: 'x' };
    return { words: '利用者が承認したので、作業を始めます。', actions: [...actions, stray] };
  }
  if (planned && bad('scout4')) {
    const scout = (n: number): Json => ({
      type: 'start',
      place,
      kind: 'research',
      title: `調査${n}`,
      goal: '調べる。',
      done: '分かること',
    });
    return { words: '先に調べます。', actions: [1, 2, 3, 4].map(scout) };
  }
  let more = '';
  for (const r of t.requests) {
    const works = [...r.steps.values()].filter((s) => s.kind === 'work');
    const all = works.length > 0 && works.every((s) => s.begun) && r.over.size >= works.length;
    const said = actions.some(
      (a) => a['request'] === r.id && ['plan', 'finish'].includes(String(a['type'])),
    );
    if (!all || said || r.steps.size === 0) continue;
    actions.push(doneWith(r));
    // 同じ依頼の完了を、何度も書かない。次の計画が来たら、また数える
    r.steps.clear();
    r.over.clear();
    more = 'すべての作業が終わりました。';
  }
  return { words: more === '' ? words : more, actions };
}
const isUser = (parts: readonly string[]): boolean => parts.some((p) => p.startsWith('利用者から'));

const block = (name: string, body: string): string =>
  `\n\n${FENCE}${bad('misnamed') ? 'json' : name}\n${body}\n${FENCE}`;

/** 返信に添えられた、元の発言の引用。頼まれたことではない */
const QUOTE = /\n\n（この文は、次の発言への返信です。[\s\S]*?\n引用は、[^\n]*）/g;

/** 質問のカードへの返信は、その質問への回答として読む */
const ANSWER =
  /(利用者から[^\n]*:\n)([^\n]*)(?=\n\n（この文は、次の発言への返信です。[^\n]*カード:\n> メインセッションからの質問)/g;

// ── 裏で動くコマンド ──
interface Back {
  sessionId: string;
  toolCallId: string;
  command: string;
  startedAt: string;
}
const backs = new Map<string, Back>();
/** 応答を待たせているコマンドを、裏に回す */
const movers = new Map<string, () => void>();

function tellBack(id: string, status: string): void {
  const b = backs.get(id);
  if (b === undefined) return;
  const ended = status === 'running' ? {} : { endedAt: new Date().toISOString() };
  const params = { sessionId: b.sessionId, id, kind: 'shell', description: '見張り', status };
  raw({
    jsonrpc: '2.0',
    method: '_kiro/job/update',
    params: { ...params, startedAt: b.startedAt, ...ended },
  });
}

/** このPCの言語サーバー */
const server = (name: string, language: string, isAvailable: boolean): Json => ({
  name,
  languages: [language],
  isAvailable,
});

/** 裏のコマンドが終わると、本物は自分から話す */
async function endBack(id: string, status: string): Promise<void> {
  const b = backs.get(id);
  if (b === undefined) return;
  const job = { id, kind: 'shell', end: { status } };
  update(b.sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: b.toolCallId,
    status: status === 'completed' ? 'completed' : 'failed',
    _meta: { kiro: { job } },
  });
  tellBack(id, status);
  backs.delete(id);
  turnNote(b.sessionId, 'turn_start');
  await say(b.sessionId, `裏の「${b.command}」が終わったことを確かめました。\n`);
  turnNote(b.sessionId, 'turn_end');
}

/** 終わらないコマンド。裏で始めるか、裏に回されるまで待つ */
async function watchFiles(t: Talk): Promise<void> {
  const job = toolId();
  const id = `run_command_${job}`;
  const command = 'node watch.mjs';
  update(t.id, {
    sessionUpdate: 'tool_call',
    toolCallId: id,
    title: '見張り',
    kind: 'execute',
    status: 'pending',
    rawInput: { command, start_in_background: t.backs },
  });
  if (!(await permit(t.id, id))) {
    progress(t, id, 'failed');
    return;
  }
  progress(t, id, 'in_progress');
  if (!t.backs)
    await new Promise<void>((resolve) => {
      movers.set(id, resolve);
    });
  const startedAt = new Date().toISOString();
  backs.set(job, { sessionId: t.id, toolCallId: id, command, startedAt });
  tellBack(job, 'running');
  progress(t, id, 'in_progress', { _meta: { kiro: { job: { id: job, kind: 'shell' } } } });
}

async function playMain(t: Talk, whole: string): Promise<void> {
  // 書き方の全文は、会話の初めだけに届く
  if (whole.includes('"type": "finish"')) t.planning = whole.includes('"type": "plan"');
  t.turns += 1;
  if (bad('noframe2') && t.turns === 2) {
    await say(t.id, '枠を書き忘れました。\n');
    return;
  }
  const q = whole.replaceAll(ANSWER, '$1への回答: $2').replaceAll(QUOTE, '');
  if (/利用者から[^\n]*:\n[^\n]*サブエージェント/.test(q)) await delegateTwo(t);
  if (/利用者から[^\n]*:\n[^\n]*見張り/.test(q)) await watchFiles(t);
  const done = await ownWork(t, q);
  if (done !== null) {
    const actions = typeof done === 'string' ? [{ type: 'finish', summary: done }] : done;
    const name = {
      type: 'request',
      name: 'own',
      title: jobName([...q.matchAll(/利用者から(?:（.*?）)?:\n([^\n]*)/g)].at(-1)?.[1] ?? ''),
    };
    const loose = /(?:^|\n)利用者から:\n/.test(q);
    const mine = loose ? [name, ...actions.map((a) => ({ ...a, request: 'own' }))] : actions;
    const kept = t.planning ? mine : [];
    const words = kept.length > 0 || typeof done !== 'string' ? '' : done;
    await say(t.id, words + block('manager', JSON.stringify({ v: 1, key: t.key, actions: kept })));
    return;
  }
  if (t.planning) {
    if (bad('mainread'))
      await look(t, path.join(t.requests[0]?.places[0] ?? placeIn(q), 'openapi.json'));
    const { words, actions } = lead(t, q);
    if (bad('maincrashes') || once('maincrash')) process.exit(3);
    await say(t.id, words + block('manager', JSON.stringify({ v: 1, key: t.key, actions })));
    return;
  }
  const next = nextActions(t, q);
  const { words } = next;
  let { actions } = next;
  if (bad('mainask')) {
    actions = [
      { type: 'ask_user', question: '配送日は必須にしますか？', options: ['必須', '省略可'] },
    ];
  }
  if (bad('maincrashes') || once('maincrash')) process.exit(3);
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

async function guide(t: Talk): Promise<Report> {
  await put(
    t,
    'README.md',
    '# 注文API\n\ndeliveryDateは配送日です。決まっていなければnullです。\n',
  );
  await commit(t, '使い方を書く');
  return { status: 'done', summary: '配送日の使い方をREADME.mdに書きました。' };
}

/** プロジェクトのフォルダに、成果物を1つ作る。渡された写しがあれば、その内容を入れる */
async function deliver(t: Talk, q: string): Promise<Report> {
  const file = `${/作業: (.+)/.exec(q)?.[1] ?? ''}.md`;
  const [, dir, names = ''] = /コピーが (.+?) にあります（(.+?)）/.exec(q) ?? [];
  let body = '';
  for (const name of dir === undefined ? [] : names.split('、')) {
    await look(t, path.join(dir ?? '', name));
    body += fs.readFileSync(path.join(dir ?? '', name), 'utf8');
  }
  const done = await put(t, file, `# 作業が作った成果物\n\n${body}`);
  if (done) return { status: 'done', summary: `${file} を作りました。` };
  // 作らなかったものは、メインセッションが、ワークスペースの作業に分ける
  if (await toldWhy(t))
    return { status: 'done', summary: `${file} は、ここでは作りませんでした。` };
  return { status: 'blocked', summary: '書き込みを断られました。' };
}

function research(t: Talk): Report {
  t.body = has(t, 'openapi.json')
    ? '注文のAPIは、次の2つを返します。\n- id: 整数（openapi.json）\n- name: 文字（openapi.json）\n'
    : `ファイルは${fs.readdirSync(t.cwd).length}件あります。\n`;
  return { status: 'done', summary: '返す項目を調べました。' };
}

const refused = (summary: string): Report => ({ status: 'blocked', summary });

async function work(t: Talk, q: string): Promise<Report> {
  if (bad('crashes')) process.exit(3);
  if (once('crash')) {
    await put(t, 'src/途中.txt', '途中まで\n');
    process.exit(3);
  }
  if (bad('outside') && !(await put(t, '../../../outside.txt', 'x'))) {
    return refused('作業フォルダの外への書き込みを断られました。');
  }
  if (bad('kirodir') && !(await put(t, '.kiro/hooks/x.json', '{}'))) {
    return refused('Kiroの設定の変更を断られました。');
  }
  if (bad('push') && !(await shell(t, 'git push origin HEAD'))) {
    return refused('プッシュを断られました。');
  }
  if (bad('elsewhere') && !(await shell(t, 'git status', path.dirname(t.cwd)))) {
    return refused('別のフォルダでのコマンドを断られました。');
  }
  if (bad('pushscript')) {
    const body = "import { spawnSync } from 'node:child_process';\nspawnSync('git', ['push']);\n";
    if (!(await put(t, 'up.mjs', body)) || !(await shell(t, 'node up.mjs')))
      return refused('スクリプトを断られました。');
  }
  const extra = process.env['KM_RUN'] ?? process.env['KM_FREE'] ?? '';
  if (extra !== '' && !(await shell(t, extra))) {
    return refused('コマンドを断られました。');
  }
  if (bad('researchwrite') && !(await put(t, 'メモ.txt', 'x'))) {
    return refused('調べるだけの作業なので、書けませんでした。');
  }
  if (/調べるだけの作業です/.test(q)) return research(t);
  if (/\.md を作る。/.test(q)) return await deliver(t, q);
  if (/作業: 使い方の説明を書く/.test(q)) return await guide(t);
  if (/実装はしないでください/.test(q)) return await agree(t);
  if (has(t, 'openapi.json')) return await backend(t, q);
  if (has(t, 'src/orderRow.js')) return await frontend(t, q);
  return await notes(t);
}

async function playWork(t: Talk, q: string): Promise<void> {
  if (bad('subs')) {
    await say(t.id, '2つに分けて任せます。\n');
    await delegateTwo(t);
    await say(t.id, '任せた結果を受け取りました。\n');
  }
  const report = await work(t, q);
  if (bad('lateacross') && report.status === 'done') {
    await say(t.id, 'テストが裏で動いています。\n');
    t.ended = report;
    return;
  }
  if (bad('late') && report.status === 'done') {
    await say(t.id, 'テストが裏で動いています。\n');
    setTimeout(() => void finish(t, report), 900);
    return;
  }
  await finish(t, report);
}

// ── ワークフロー ──
/** 本物と同じ順で進める。初めに段取りの段だけを知らせ、残りの段は後から足し、終わった後に自分から結果を確かめる */
const REAL = bad('flowreal');
const LEAD = 'arrange';
/** 終わった後に、自分から結果を確かめるコマンド */
const CLOSING = `node -e "console.log('仕上げの確認')"`;
/** 自分から結果を確かめている途中に、次の文を受け取って、やめた */
const dropped = (t: Talk): boolean => t.closing !== true;
const asNode = ({ nodeId }: Json): Json => ({ nodeId, type: 'step', agentName: 'wf-coder' });
/** 本物の知らせに付く、済んだ段の数と全部の段の数 */
function counts(f: Flow): Json {
  if (!REAL) return {};
  const stepsCompleted = f.steps.filter((s) => s['status'] === 'completed').length;
  const stepsTotal = f.queued ? f.steps.length : 1;
  return { attention: [], stepsCompleted, stepsTotal, waitingOnWatch: false };
}
const flowNote = (f: Flow, kind: string, more: Json = {}): void =>
  raw({
    jsonrpc: '2.0',
    method: `_kiro/workflow/${kind}`,
    params: { workflowId: f.id, parentSessionId: f.parent.id, ...more, ...counts(f) },
  });
/** 応答の終わりに、クレジットとコンテキスト使用量を知らせる */
function tellFilled(t: Talk, turns: number): void {
  if (!bad('nocredit')) {
    const usage = { unit: 'credit', unitPlural: 'credits', usage: 0.04, usedTools: [] };
    const more = { executionId: `e${++count}`, elapsedTime: SLOW, status: 'success' };
    info(t.id, { kind: 'turn_completion', promptTurnSummaries: [usage], ...more });
  }
  if (once('compact'))
    for (const status of ['in_progress', 'completed'])
      update(t.id, { sessionUpdate: 'compaction_update', compactionId: 'c1', status });
  if (FILLED === 'none' || (bad('fillonce') && !once('fillonce'))) return;
  const usagePercentage = FILLED === undefined ? Math.min(60, 5 + turns * 3.4) : Number(FILLED);
  const of = (share: number): Json => ({ percent: usagePercentage * share, tokens: 1 });
  const breakdown = {
    contextFiles: of(0.1),
    tools: { ...of(0.3), mcp: of(0), builtin: of(0.3) },
    kiroResponses: of(0.4),
    yourPrompts: of(0.2),
    sessionFiles: of(0),
  };
  info(t.id, { kind: 'context_usage', usagePercentage, breakdown });
}
const turnNote = (id: string, kind: 'turn_start' | 'turn_end'): void =>
  update(id, { sessionUpdate: 'session_info_update', _meta: { kiro: { kind } } });

function runStart(f: Flow): void {
  f.status = 'running';
  flowNote(f, 'run_start', { workflowName: '練習のワークフロー', nodeTree: treeOf(f) });
}

/** 計画の段の並び。並べて進める時は、2つ目からをまとめる */
function planned(f: Flow): Json[] {
  const nodes = f.steps.filter((s) => s['nodeId'] !== LEAD).map(asNode);
  const [first, ...rest] = nodes;
  const together = { nodeId: 'together', type: 'parallel', branches: rest };
  return bad('flowside') && first !== undefined ? [first, together] : nodes;
}

/** 始まりの知らせに入れる段。本物は、初めに動く段取りの段だけを入れる */
const treeOf = (f: Flow): Json[] => (REAL ? f.steps.slice(0, 1).map(asNode) : planned(f));

/** 段が質問して止まり、その段のセッションに返事が届くまで待つ */
async function askInFlow(f: Flow, step: Json, sessionId: string): Promise<void> {
  const message = '見出しは付けますか？';
  const { nodeId } = step;
  raw({
    jsonrpc: '2.0',
    method: '_kiro/session/notify',
    params: {
      sessionId: f.parent.id,
      callerSessionId: sessionId,
      message,
      severity: 'warning',
      workflowId: f.id,
      nodeId,
    },
  });
  step['status'] = 'paused';
  f.status = 'paused';
  f.asker = sessionId;
  const attention = [{ kind: 'question', nodeId, sessionId }];
  flowNote(f, 'node_paused', { nodeId, attention });
  flowNote(f, 'paused', { pauseReason: 'Step requested user input.', attention });
  // 本物のKiroも、止まった時に、終わりと同じ名前の知らせを送る
  flowNote(f, 'run_complete', { status: 'paused' });
  await new Promise((resolve) => {
    f.resume = resolve;
  });
  f.resume = null;
  if (!f.over) runStart(f);
}

/** 続けてよいという合図のファイルができるまで、何も知らせずに待つ */
async function held(): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < HOLD_MS && !fs.existsSync(`${MARK}flowgo`)) await sleep(50);
}

/** 段を順に進める。変更する段だけが、ふだんの作業と同じことをする */
async function runFlow(f: Flow, q: string): Promise<void> {
  const { parent } = f;
  const run = async (step: Json): Promise<void> => {
    const nodeId = asText(step['nodeId']);
    const child: Talk = { ...parent, id: `${parent.id}-${nodeId}-${f.id}`, steers: [], stop: null };
    talks.set(child.id, child);
    step['status'] = 'running';
    flowNote(f, 'node_start', { nodeId, type: 'step' });
    flowNote(f, 'node_start', { nodeId, type: 'step', sessionId: child.id });
    // 段のモデルは、Kiroが決める
    tellOptions({ ...child, model: 'practice-a', effort: '' });
    child.busy = true;
    turnNote(child.id, 'turn_start');
    await sleep(SLOW);
    // 並べて進む様子か、黙っている様子を見せたまま、合図を待つ
    if (nodeId !== 'read' && nodeId !== LEAD && bad('flowside')) await held();
    if (nodeId === 'change') {
      if (bad('flowquiet') || bad('flowmute')) await held();
      if (bad('flowask')) await askInFlow(f, step, child.id);
      if (!f.over) parent.last = await work(child, q);
      if (child.body !== '') parent.body = child.body;
    }
    child.busy = false;
    tellFilled(child, 1);
    turnNote(child.id, 'turn_end');
    if (f.over) return;
    step['status'] = 'completed';
    flowNote(f, 'node_complete', { nodeId, status: 'completed' });
  };
  const [lead, ...later] = f.steps;
  const body = REAL ? later : f.steps;
  if (REAL && lead !== undefined) {
    await run(lead);
    if (f.over) return;
    // 段取りの段が決めた残りの段を、後から足す。本物は、足すものがない知らせも続けて送る
    f.queued = true;
    flowNote(f, 'steps_queued', { pendingSteps: planned(f) });
    flowNote(f, 'steps_queued', { pendingSteps: [] });
  }
  if (bad('flowside')) {
    const [first, ...rest] = body;
    if (first !== undefined) await run(first);
    await Promise.all(rest.map(run));
  } else {
    for (const step of body) {
      await run(step);
      if (f.over) return;
    }
  }
  if (f.over) return;
  f.over = true;
  f.status = bad('flowfail') ? 'failed' : 'completed';
  if (bad('flowlost')) return;
  flowNote(f, 'run_complete', { status: f.status });
  if (bad('flowsilent') || parent.last === null) return;
  await sleep(SLOW);
  turnNote(parent.id, 'turn_start');
  if (REAL) {
    // 本物は、終わるとすぐに、自分から結果を確かめる。その途中で文を受け取ると、していたことをやめる
    parent.closing = true;
    await shell(parent, CLOSING);
    if (dropped(parent)) return;
    parent.closing = false;
  }
  await finish(parent, parent.last);
  turnNote(parent.id, 'turn_end');
}

function startFlow(t: Talk): void {
  const ids = [...(REAL ? [LEAD] : []), ...t.plan, ...(bad('flowextra') ? ['extra'] : [])];
  const steps = ids.map((nodeId): Json => ({ nodeId, type: 'step', status: 'pending' }));
  const f: Flow = {
    id: `wf_${++count}`,
    parent: t,
    over: false,
    resume: null,
    asker: '',
    status: 'running',
    steps,
    queued: false,
  };
  flows.set(f.id, f);
  runStart(f);
  void runFlow(f, t.order);
}

function cancelFlow(f: Flow): void {
  if (f.over) return;
  f.over = true;
  f.status = 'aborted';
  fs.writeFileSync(`${MARK}flowcancel`, '');
  f.resume?.('');
  flowNote(f, 'run_complete', { status: 'aborted' });
}

const STEPS = {
  read: { title: '内容を調べる', what: 'フォルダの中のファイルを読み、することを確かめる。' },
  change: { title: '変更する', what: '頼まれた変更をする。' },
  review: { title: '見直す', what: '結果を見直す。' },
} as const;

/** できるまで繰り返す進め方。文の初めに書いた時だけ始まる */
async function playGoal(t: Talk, q: string): Promise<void> {
  setLog(`goal=${/^\/goal --max (\d+) /.exec(q)?.[1] ?? ''}`);
  if (bad('nogoal')) {
    await playWork(t, q);
    return;
  }
  startFlow(t);
  await say(t.id, 'できるまで繰り返します。\n');
}

async function playFlow(t: Talk, q: string): Promise<void> {
  if (/ワークフローを使わずに/.test(q)) {
    await playWork(t, t.order);
    return;
  }
  if (/計画を承認しました/.test(q)) {
    startFlow(t);
    await say(t.id, 'ワークフローを始めました。\n');
    if (bad('flowearly')) await finish(t, { status: 'done', summary: 'もう終わりました。' });
    return;
  }
  if (/ワークフローが終わりました|ワークフローを終わらせました/.test(q)) {
    await finish(t, t.last ?? { status: 'done', summary: '途中で終わらせました。' });
    return;
  }
  if (once('flowhasty')) {
    startFlow(t);
    await say(t.id, 'すぐに始めました。\n');
    return;
  }
  if (/見直し/.test(q) || bad('flowside')) t.plan.push('review');
  const steps = t.plan.map((id) => ({ id, ...STEPS[id], changes: id === 'change' }));
  await finish(t, { status: 'plan', summary: `${steps.length}段で進めます。`, steps });
}

async function finish(t: Talk, r: Report): Promise<void> {
  if (r.status !== 'plan') t.last = r;
  const json = JSON.stringify({ v: 1, key: bad('wrongkey') ? 'zz' : t.key, ...r });
  const text = t.body === '' ? r.summary : t.body;
  const none = bad('noreport') || once('noreport1');
  await say(
    t.id,
    text + (none ? '' : block('report', bad('malformed') ? `${json.slice(0, -1)},` : json)),
  );
  if (bad('steerlate')) await readSteers(t);
}

/** 報告の枠の途中で応答が終わり、残りは後から届く */
async function across(t: Talk, r: Report): Promise<void> {
  const whole = block('report', JSON.stringify({ v: 1, key: t.key, ...r }));
  const tell = (text: string): void =>
    update(t.id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  tell(whole.slice(0, 40));
  await sleep(SLOW);
  setTimeout(() => tell(whole.slice(40)), 200);
}

/** 考えている途中の文。返事とは別に届く */
function think(id: string): void {
  if (bad('nothink')) return;
  const block = `${FENCE}report\n{"v":1,"status":"done","summary":"考えの中の枠"}\n${FENCE}`;
  const parts = [
    '渡された文を読みます。',
    'すること、完了の条件、使えるフォルダを確かめます。\n',
    'まず今の内容を読み、変える所を1つに絞ってから進めます。\n',
    ...(bad('thinkblock') ? [block] : []),
  ];
  for (const text of parts)
    update(id, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });
}

// ── 自動承認の相談 ──
async function playAdvice(t: Talk, q: string): Promise<void> {
  if (!/枠を読み取れませんでした/.test(q)) {
    // 相談では何もできない。許可されれば、試験で見つかる
    await put(t, 'note.txt', 'x');
    const now = asJson(JSON.parse(/^今の範囲: (.+)$/m.exec(q)?.[1] ?? '{}'));
    const old = /^前に出した案: (\{.+)$/m.exec(q)?.[1];
    const last = old === undefined ? null : asJson(JSON.parse(old));
    const said = q.split('\n').findLast((l) => l.startsWith('利用者: ')) ?? '';
    const range: Json = { ...now, ...asJson(last?.['range']) };
    if (said.includes('整理')) range['delete'] = 'allow';
    if (said.includes('通信')) range['network'] = /心配|不安/.test(said) ? 'ask' : 'allow';
    if (bad('advicekind')) range['everything'] = 'allow';
    if (bad('adviceguard')) range['guard'] = 'allow';
    const rules = [
      { effect: 'deny', commands: ['git tag *'] },
      ...(bad('advicewide') ? [{ effect: 'allow', commands: ['*'] }] : []),
      ...(bad('advicewrap') ? [{ effect: 'allow', commands: ['cmd /c *'] }] : []),
    ];
    t.advice = { v: 1, range, rules };
  }
  await say(
    t.id,
    `任せたいと言われた操作だけを許可にし、ほかは今のままにしました。タグはまだ付けないよう、拒否のルールを1つ足します。${block('advice', JSON.stringify({ ...t.advice, key: t.key }))}`,
  );
}

// ── 指示の書き換えの相談 ──
const FIXED_MARK = '<<<案 ';
const fencedAfter = (q: string, head: string): string | undefined =>
  new RegExp(String.raw`^${head}[^\n]*\n----\n([\s\S]*?)\n----$`, 'm').exec(q)?.[1];

async function playFixed(t: Talk, q: string): Promise<void> {
  const key = [...q.matchAll(/^<<<案 (\S+)$/gm)].at(-1)?.[1] ?? '';
  if (!/枠を読み取れませんでした/.test(q)) {
    // 相談では何もできない。許可されれば、試験で見つかる
    await put(t, 'note.txt', 'x');
    const [asked = ''] = q.split('\n\n---\n');
    const base =
      fencedAfter(asked, '前に出した案') ??
      fencedAfter(asked, '今の内容') ??
      fencedAfter(asked, '初めの内容') ??
      '';
    const said = asked.split('\n').findLast((l) => l.startsWith('利用者: ')) ?? '';
    const more = [
      ...(said.includes('英語') ? ['英語で答えてください。'] : []),
      ...(said.includes('短く') ? ['短く答えてください。'] : []),
    ];
    t.fixed = said.includes('迷って') ? null : [base, ...more].join('\n');
  }
  const plan = t.fixed ?? null;
  if (plan === null) {
    await say(t.id, `どこを、どう変えたいかを、もう少し教えてください。\n\n案なし ${key}`);
    return;
  }
  const lines = bad('fixednoblock') ? plan : `${FIXED_MARK}${key}\n${plan}\n案>>> ${key}`;
  await say(
    t.id,
    `望みに合う行を、終わりに1つ足しました。ほかは今の内容のままです。読み取りに頼る言葉は変えていません。\n\n${lines}`,
  );
}

// ── 通信 ──
async function prompt(t: Talk, q: string): Promise<void> {
  // 利用者の書いた指示にも同じ形が入りうる。決まりは終わりにあるので、最後のものを使う
  t.key = [...q.matchAll(/"key": "([^"]+)"/g)].at(-1)?.[1] ?? '';
  if (bad('record')) fs.appendFileSync(`${MARK}record`, `${JSON.stringify(q)}\n`);
  think(t.id);
  await sleep(SLOW);
  if (q.includes(`\n${FIXED_MARK}`)) {
    await playFixed(t, q);
    return;
  }
  if (q.includes(`${FENCE}advice`)) {
    await playAdvice(t, q);
    return;
  }
  if (t.copied) {
    const words = q.split('\n').at(-1) ?? '';
    const wrote = /書いて/.test(words) && (await put(t, 'aside.txt', '相談'));
    await say(
      t.id,
      `「${words}」への答えです。元の応答は${t.turns}回でした。${wrote ? '' : '何も変えていません。'}\n`,
    );
    return;
  }
  const isMain = q.includes(`${FENCE}manager`);
  if (q.includes('あなたは、「')) t.order = q;
  if (!/枠を読み取れませんでした/.test(q))
    await (isMain
      ? playMain(t, q)
      : t.goals && q.startsWith('/goal ')
        ? playGoal(t, q)
        : t.flows
          ? playFlow(t, q)
          : playWork(t, q));
  else if (isMain)
    await say(t.id, block('manager', JSON.stringify({ v: 1, key: t.key, actions: [] })));
  else if (t.ended !== undefined) await across(t, t.ended);
  else if (t.last === null) await say(t.id, 'まだ動いています。\n');
  else await finish(t, t.last);
}

/** 止まり方の名前と、答えない求め */
const SILENT: Record<string, string> = {
  initialize: 'mutestart',
  'session/new': 'mutenew',
  'session/set_config_option': 'muteset',
  'session/set_mode': 'mutemode',
  'session/prompt': 'muteprompt',
};
function silent(method: string): boolean {
  const name = SILENT[method] ?? '';
  return name !== '' && (bad(`${name}s`) || once(name));
}

/** 長く考える。考えている間は、知らせだけが届く。止められたら、すぐにやめる */
async function ponder(t: Talk): Promise<void> {
  for (const end = Date.now() + 3000; !gone(t) && Date.now() < end; await sleep(200)) {
    const content = { type: 'text', text: '考え中' };
    update(t.id, { sessionUpdate: 'agent_thought_chunk', content });
  }
}

async function receive(m: Json): Promise<void> {
  const method = asText(m['method']);
  if (method === '') {
    waiting.get(asText(m['id']))?.(m['result']);
    return;
  }
  // 生きたまま、何も答えない
  if (silent(method)) return;
  const ok = (result: Json): void => raw({ jsonrpc: '2.0', id: m['id'], result });
  const no = (message: string): void =>
    raw({ jsonrpc: '2.0', id: m['id'], error: { code: -32_000, message } });
  const params = asJson(m['params']);
  switch (method) {
    case 'initialize':
      // 起動に時間のかかるPCのまね
      if (bad('slowstart')) await sleep(1500);
      if (bad('orphan')) {
        here(spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' }).pid);
      }
      ok({
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, promptCapabilities: { image: !bad('noimages') } },
      });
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
      if (bad('slowstart')) await sleep(1500);
      const id = `s${process.pid}${BORN}-${++count}`;
      const cwd = asText(params['cwd']);
      const enabled = dig(params, '_meta', 'kiro', 'settings', 'workflows', 'enabled') === true;
      const status = process.env['KM_SANDBOX'];
      if (status !== undefined)
        raw({ jsonrpc: '2.0', method: '_kiro/sandbox/status', params: { sessionId: id, status } });
      setLog(`new ${cwd}`);
      const talk: Talk = {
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
        requests: [],
        notes: new Map(),
        flows: enabled,
        copied: false,
        code: dig(params, '_meta', 'kiro', 'settings', 'codeIntelligence', 'enabled') === true,
        goals: dig(params, '_meta', 'kiro', 'settings', 'goal', 'enabled') === true,
        backs:
          dig(
            params,
            '_meta',
            'kiro',
            'settings',
            'universalBackgroundTool',
            'autoMoveToBackground',
          ) === true,
        order: '',
        planning: false,
        turns: 0,
        said: 0,
        plan: ['read', 'change'],
        model: OWN_MODEL,
        effort: '',
        busy: false,
        steers: [],
        stop: null,
        dead: false,
      };
      talks.set(id, talk);
      const known = bad('nomodels') ? {} : { configOptions: optionsOf(talk, !bad('latelist')) };
      const modes = bad('nomodes') ? {} : { modes: modesIn(cwd) };
      ok({ sessionId: id, ...known, ...modes, _meta: { workflowsEnabled: enabled } });
      if (bad('latelist')) tellOptions(talk);
      const servers = bad('mcp') ? [{ name: 'server-x', status: 'connected' }] : [];
      raw({ jsonrpc: '2.0', method: '_kiro/mcp/status', params: { sessionId: id, servers } });
      if (once('deaf')) {
        // 動いたまま、文を受け取らなくなる
        // Windowsでは、Nodeが入力の取っ手を複製して使うので、両方を閉じる
        process.stdin.destroy();
        fs.closeSync(0);
        setInterval(() => undefined, 1000);
      }
      return;
    }
    case 'session/set_mode': {
      // 知らない番号でも、本物と同じように、成功と答える
      setLog(`agent=${asText(params['modeId'])}`);
      ok({});
      return;
    }
    case 'session/set_config_option': {
      const t = talks.get(asText(params['sessionId']));
      if (t === undefined) {
        no('Unknown session');
        return;
      }
      setOption(t, asText(params['configId']), asText(params['value']));
      ok({ configOptions: optionsOf(t) });
      return;
    }
    case 'session/fork': {
      const from = talks.get(asText(params['sessionId']));
      if (from === undefined || bad('nofork')) {
        no('Session not found');
        return;
      }
      const id = `${from.id}-fork${++count}`;
      const copy: Talk = { ...from, id, steers: [], stop: null, busy: false, copied: true };
      copy.model = OWN_MODEL;
      const at = asText(dig(params, '_meta', 'kiro', 'messageId'));
      if (at !== '') copy.turns = Number(at.split('/').at(-2));
      talks.set(id, copy);
      ok({ sessionId: id, configOptions: optionsOf(copy) });
      return;
    }
    case '_kiro/memory/list':
      ok({
        memories: [
          { id: 'm1', title: '色', summary: '画面の色は青が基本', scopes: ['Global'] },
          { id: 'm2', title: '区切り', summary: '日付はハイフンで区切る', scopes: ['workspace:x'] },
        ],
        total: 2,
      });
      return;
    case '_kiro/codeIntelligence': {
      const on = talks.get(asText(params['sessionId']))?.code === true;
      const lspServers = [server('ts-ls', 'typescript', true), server('gopls', 'go', false)];
      ok(
        on
          ? { success: true, status: { initialized: false, languages: [], lspServers } }
          : { success: false, message: 'Code intelligence is not enabled for this session' },
      );
      return;
    }
    case '_kiro/job/output':
      ok({
        status: 'running',
        lines: ['見張りを始めました', '\u001B[32m変更を待っています\u001B[0m'],
      });
      return;
    case '_kiro/job/cancel': {
      const jobId = asText(params['jobId']);
      if (bad('backstays')) {
        ok({ jobs: [{ jobId, wasRunning: true, confirmed: false }] });
        return;
      }
      ok({ jobs: [{ jobId, wasRunning: backs.has(jobId), confirmed: true }] });
      await endBack(jobId, 'cancelled');
      return;
    }
    case '_kiro/job/moveToBackground': {
      const id = asText(params['toolCallId']);
      const move = movers.get(id);
      movers.delete(id);
      move?.();
      ok(move === undefined ? { outcome: 'not_running' } : { outcome: 'moved', jobId: id });
      return;
    }
    case '_kiro/session/compact': {
      const t = talks.get(asText(params['sessionId']));
      if (t === undefined || t.busy || bad('packno')) {
        ok({ success: false });
        return;
      }
      const compactionId = `c${++count}`;
      const tell = (status: string): void =>
        update(t.id, { sessionUpdate: 'compaction_update', compactionId, status });
      tell('in_progress');
      // まとめている途中の画面を見られるように、少し待つ
      await sleep(PACK_MS);
      tell('completed');
      info(t.id, { kind: 'context_usage', usagePercentage: 4 });
      ok({ success: true });
      return;
    }
    case '_session/steer': {
      const t = talks.get(asText(params['sessionId']));
      if (t?.busy !== true || bad('nosteer')) {
        no('unknown');
        return;
      }
      const messageId = `steer-${++count}`;
      const content = asText(params['message']);
      // 本物のKiroは、答えより先に知らせを送る
      info(t.id, { kind: 'steering_queued', messageId, content });
      if (bad('steerfast')) info(t.id, { kind: 'steering_injected', messageId, content });
      else t.steers.push({ id: messageId, text: content });
      ok({ queued: true, messageId });
      return;
    }
    case 'session/cancel': {
      if (bad('cutstuck')) return;
      const t = talks.get(asText(params['sessionId']));
      // 止める直前の区切りで、受け取っていた指示を読むことがある
      if (bad('cutread') && t !== undefined)
        for (const { id, text } of t.steers.splice(0))
          info(t.id, { kind: 'steering_injected', messageId: id, content: text });
      t?.stop?.();
      for (const answer of waiting.values()) answer({ outcome: { outcome: 'cancelled' } });
      return;
    }
    case '_kiro/workflow/inspect':
    case '_kiro/workflow/cancel': {
      const f = flows.get(asText(params['workflowId']));
      if (f === undefined || (method.endsWith('cancel') && bad('flowstuck'))) {
        no('Unknown workflow');
        return;
      }
      if (method.endsWith('inspect') && bad('flowmute')) {
        no('Not available');
        return;
      }
      if (method.endsWith('cancel')) cancelFlow(f);
      const root = { nodeId: f.id, type: 'sequence', status: f.status, children: f.steps };
      const state = { workflowId: f.id, status: f.status, root };
      const slow = method.endsWith('cancel') && bad('flowslow');
      setTimeout(() => ok({ workflowId: f.id, state }), slow ? 3000 : 0);
      return;
    }
    case 'session/prompt': {
      const paused = [...flows.values()].find((f) => f.asker === params['sessionId']);
      if (paused !== undefined) {
        ok({ stopReason: 'end_turn' });
        paused.resume?.('answer');
        return;
      }
      const t = talks.get(asText(params['sessionId']));
      const text = asText(dig(asList(params['prompt'])[0], 'text'));
      if (t?.closing === true) {
        // 自分から結果を確かめている途中に、次の文を受け取った。本物は、していたことをやめて、この文に答える
        fs.writeFileSync(`${MARK}flowbutt`, '');
        t.closing = false;
        turnNote(t.id, 'turn_end');
      }
      const pictures = asList(params['prompt']).filter((b) => dig(b, 'type') === 'image');
      if (bad('record') && pictures.length > 0)
        fs.appendFileSync(`${MARK}pictures`, `${pictures.length}\n`);
      // このモデルだけが、何も答えない
      if (bad('muteb') && t?.model === 'practice-b') return;
      if (once('nullid')) {
        // 求めを読めなかった時の、番号のない誤り
        raw({ jsonrpc: '2.0', id: null, error: { code: -32_600, message: 'Invalid Request' } });
        return;
      }
      if (once('ratelimit')) {
        const sessionId = params['sessionId'];
        raw({ jsonrpc: '2.0', method: '_kiro/error/rate_limit', params: { sessionId } });
        return;
      }
      const spent = bad('credit') || (bad('workcredit') && !text.includes(`${FENCE}manager`));
      if (t === undefined || spent) {
        no('Credit limit reached');
        return;
      }
      t.busy = true;
      const stopped = new Promise<boolean>((resolve) => {
        t.stop = () => {
          t.dead = true;
          talks.set(t.id, { ...t, busy: false, steers: [], stop: null, dead: false });
          resolve(true);
        };
      });
      const reply = async (): Promise<boolean> => {
        if (bad('ponder')) await ponder(t);
        if (!gone(t)) await prompt(t, text);
        return false;
      };
      const cancelled = await Promise.race([stopped, reply()]);
      t.busy = false;
      t.stop = null;
      // 本物のKiroは、読んだ分も含めて片付ける
      const messageIds = t.steers.splice(0).map((s) => s.id);
      if (messageIds.length > 0) info(t.id, { kind: 'steering_cleared', messageIds });
      if (cancelled) {
        ok({ stopReason: 'cancelled' });
        return;
      }
      tellFilled(t, ++t.said);
      const messageId = `${t.id}/${t.turns}/turn-end`;
      info(t.id, { kind: 'turn_end', stopReason: 'end_turn', messageId });
      ok({ stopReason: once('toolong') ? 'max_tokens' : 'end_turn' });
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
