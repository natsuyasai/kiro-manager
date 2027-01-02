// @画面 のシナリオの手順。人が見るものと押すものだけを使って動かし、確かめる。
import { homeId } from '../../../src/shared/places.ts';
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test';
import { FIXED, FIXED_IDS } from '../../../src/shared/fixed.ts';
import type { FixedId } from '../../../src/shared/fixed.ts';
import { newNotices, seenIn } from '../../../src/shared/notices.ts';
import type { Shown } from '../../../src/shared/notices.ts';
import { GOOD_KEY, ORIGIN } from '../../support/browser.ts';
import { KIND_LIST, KINDS, RANGE_NAMES, RANGES } from '../../../src/shared/range.ts';
import { LEAD_TITLE } from '../../../src/shared/states.ts';
import { trustNamed } from '../../support/trust.ts';
import type {
  ActorView,
  DeletePreview,
  Finish,
  Found,
  FlowRun,
  FlowStep,
  Job,
  KiroChat,
  LeadStep,
  Leftover,
  Mark,
  Message,
  OrderWay,
  Plan,
  Question,
  ReplyTo,
  RequestItem,
  SubTalk,
  TalkView,
  TaskView,
  ToolView,
  Turn,
} from '../../../src/shared/types.ts';
import { HOLD_MS } from '../../../src/ui/chat/PermitCard.tsx';
import {
  ADVICE,
  ago,
  area,
  ask,
  calls,
  check,
  deletion,
  look,
  MODELS,
  place,
  plainArea,
  project,
  task,
  turn,
  view,
} from '../../support/fixtures.tsx';
import type { Steps } from '../steps.ts';
import { addAsk, addTask, JSON_FILE, now, RESET, said, YAML } from './screen-world.tsx';
import type { ScreenWorld } from './screen-world.tsx';
import { terminalSteps } from './terminal.steps.tsx';

const COMPOSER = 'メインセッションに依頼や指示を入力';
const SLOW = { timeout: 4000 };
const done = {
  status: 'done',
  summary: '配送日を足しました。',
  question: '',
  options: [],
} as const;

const seen = (e: Element): boolean => {
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && e.checkVisibility({ visibilityProperty: true });
};

/** その文が、見える形で出ている */
const shows = (root: Element, text: string): boolean =>
  [...root.querySelectorAll('*')].some(
    (e) =>
      e.textContent.includes(text) &&
      ![...e.children].some((c) => c.textContent.includes(text)) &&
      seen(e),
  );

const isShown = async (root: () => Element, text: string): Promise<void> =>
  await waitFor(() => {
    if (!shows(root(), text)) throw new Error(`「${text}」が出ていません`);
  }, SLOW);

const one = (selector: string): HTMLElement => {
  const e = document.querySelector<HTMLElement>(selector);
  if (e === null) throw new Error(`${selector} がありません`);
  return e;
};
const stepNames = (state: 'done' | 'now'): (string | null | undefined)[] =>
  [...document.querySelectorAll(`.setup > .${state} .step-name`)].map((e) => e.textContent);
const levelOf = (row: Element): number => Number(row.getAttribute('aria-level'));
const titleOf = (row: Element): string => row.querySelector('.title')?.textContent ?? '';
const log = (): HTMLElement => one('.messages');
const pane = (): HTMLElement => one('.pane');
const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.turn')];
const cardOf = (text: string): HTMLElement => {
  const card = cards().find((c) => c.textContent.includes(text));
  if (card === undefined) throw new Error(`「${text}」のカードがありません`);
  return card;
};
const button = (w: ScreenWorld, name: string): HTMLElement =>
  w.canvas.getByRole('button', { name });
const composer = (w: ScreenWorld): HTMLElement => w.canvas.getByLabelText(COMPOSER);
const press = async (w: ScreenWorld, name: string): Promise<void> => {
  await userEvent.click(await w.canvas.findByRole('button', { name }, SLOW));
};
const pressable = async (w: ScreenWorld, name: string): Promise<HTMLElement> => {
  const b = await w.canvas.findByRole('button', { name }, SLOW);
  await waitFor(() => expect(b).toBeEnabled(), SLOW);
  return b;
};
const sent = (op: string): unknown[] =>
  calls.mock.calls.filter(([o]) => o === op).map(([, args]) => args);
const writes = (): string[] =>
  calls.mock.calls
    .map(([op]) => op)
    .filter((op) => op !== 'setPane' && op !== 'setTree' && op !== 'setTheme' && op !== 'setSeen');
const idOf = (title: string): string => {
  const id = cards().find((c) => c.textContent.includes(title))?.dataset['of'];
  return id ?? 't1';
};

/** カードの見出しが、会話の見える範囲にあり、キーボードの位置もそこにある */
const onCard = async (card: () => HTMLElement, focused = true): Promise<void> =>
  await waitFor(() => {
    const heading = card().querySelector('[data-turn]');
    if (heading === null) throw new Error('見出しがありません');
    const [box, at] = [log().getBoundingClientRect(), heading.getBoundingClientRect()];
    void expect(at.top).toBeGreaterThanOrEqual(box.top - 1);
    void expect(at.bottom).toBeLessThanOrEqual(box.bottom + 1);
    if (focused) void expect(heading).toHaveFocus();
  }, SLOW);

const open = async (w: ScreenWorld, name: string): Promise<void> => {
  const list = within(await w.canvas.findByRole('region', { name: 'プロジェクト' }));
  await userEvent.click(await list.findByRole('button', { name: new RegExp(`^${name}`) }, SLOW));
  await w.canvas.findByRole('main', { name: 'メインセッション' });
};

const proposal = (o: Partial<TaskView> = {}): Partial<TaskView> => ({
  state: 'proposed',
  area: null,
  begun: false,
  since: ago(20),
  ...o,
});

const talk = (count: number, from = 1000): ReturnType<typeof said>[] =>
  Array.from({ length: count }, (_, i) =>
    said({
      id: `long${i}`,
      text: `${i + 1}つ目の返事です。\n${'長い文です。'.repeat(20)}`,
      at: ago(from - i * 10),
    }),
  );

/** 作業のセッションの発言 */
const from = (id: string): Pick<Message, 'who' | 'to' | 'task'> => ({
  who: id,
  to: 'manager',
  task: id,
});
const laters = (): string[] =>
  [...pane().querySelectorAll('.later .lines')].map((e) => e.textContent);
const finder = (): HTMLElement =>
  screen.getByRole('combobox', { name: 'プロジェクトをまたいで検索' });
const found = (): HTMLElement[] =>
  within(screen.getByRole('listbox', { name: '検索の結果' })).queryAllByRole('option');
const older = (m: Message, i: number): Message => ({ ...m, id: `older${i}` });
/** ファイルを選ぶ窓で選んだのと同じことをする */
const attachFile = async (w: ScreenWorld, name: string, size: number): Promise<void> => {
  await w.canvas.findByLabelText(COMPOSER);
  const input = one('.composer input[type="file"]');
  await userEvent.upload(input, new File([new Uint8Array(size)], name));
};
const carrying = (files: readonly File[], text = ''): DataTransfer => {
  const data = new DataTransfer();
  for (const f of files) data.items.add(f);
  if (text !== '') data.setData('text/plain', text);
  return data;
};
const drag = async (type: string, file: File): Promise<void> => {
  const dataTransfer = carrying([file]);
  await fireEvent(log(), new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
};
const picture = async (): Promise<File> => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 200 });
  const pen = canvas.getContext('2d');
  if (pen !== null) {
    pen.fillStyle = '#2857c5';
    pen.fillRect(0, 0, 320, 200);
  }
  const blob = await new Promise<Blob | null>((next) => {
    canvas.toBlob(next);
  });
  return new File([blob ?? ''], 'image.png', { type: 'image/png' });
};
const paste = async (w: ScreenWorld, files: readonly File[], text = ''): Promise<void> => {
  const box = await w.canvas.findByLabelText(COMPOSER);
  box.focus();
  const clipboardData = carrying(files, text);
  await fireEvent(
    box,
    new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
  );
};
/** いちばん新しい発言まで見たことが伝わるまで待つ */
const sawAll = async (w: ScreenWorld): Promise<void> => {
  await waitFor(() => expect(sent('setSeen')).not.toEqual([]), SLOW);
  const { msgs } = await w.client.view('j1');
  const last = msgs.at(-1)?.id;
  await waitFor(() => expect(sent('setSeen').at(-1)).toEqual({ project: 'j1', id: last }), SLOW);
};
/** 見えている所より下に残っている長さ */
const leftBelow = (box: HTMLElement): number => box.scrollHeight - box.scrollTop - box.clientHeight;

const composing = async (w: ScreenWorld, text: string, more: KeyboardEventInit): Promise<void> => {
  const box = composer(w);
  await userEvent.type(box, text);
  const enter = async (init: KeyboardEventInit): Promise<void> => {
    const base = { key: 'Enter', bubbles: true, cancelable: true, ...more };
    await fireEvent(box, new KeyboardEvent('keydown', { ...base, ...init }));
  };
  await fireEvent.compositionStart(box);
  await enter({ isComposing: true, keyCode: 229 });
  await fireEvent.compositionEnd(box, { data: text });
  // 確定の後に、変換に使ったEnterが届くブラウザーがある
  await enter({ isComposing: false, keyCode: 229 });
};

/** 長いツリー、会話、差分 */
const longView = (w: ScreenWorld): void => {
  const files = ['a.js', 'b.js', 'c.js'].map((file) => ({
    file,
    add: 1,
    del: 1,
    origin: 'kiro' as const,
    undone: false,
  }));
  const jobs = Array.from({ length: 40 }, (_, i) => ({ id: `k${i + 1}`, title: `${i + 1}つ目` }));
  const work = jobs.map((j, i) =>
    task({
      id: `t${i + 1}`,
      job: j.id,
      title: `${j.title}の作業`,
      state: 'check',
      report: { ...done, options: [] },
      check: check({ files }),
    }),
  );
  const lines = Array.from({ length: 80 }, (_, i) => `${i % 2 === 0 ? '-' : '+'}行 ${i}`);
  w.client.text = `@@ -1,40 +1,40 @@\n${lines.join('\n')}\n`;
  const more = Array.from({ length: 40 }, (_, i) => place({ id: `x${i}`, name: `場${i + 1}` }));
  w.client.change((v) => ({
    ...view({
      msgs: talk(40),
      tasks: work,
      projects: [project({ jobs }), ...v.projects.slice(1)],
      places: [place(), ...more],
    }),
    turns: [turn({ id: 't1', job: 'k1', since: ago(20) })],
  }));
};

/** 手順の文では、改行を「⏎」と書く */
const lines = (text: string): string => text.replaceAll('⏎', '\n');
const replies = (w: ScreenWorld, text: string): void =>
  w.client.change((v) => ({ ...v, msgs: [...v.msgs, said({ text: lines(text) })] }));
/** メインセッションが、まだ書いている途中 */
const writing = (w: ScreenWorld, live: string): void =>
  w.client.change((v) => ({
    ...v,
    main: { live, tools: [], quiet: 0, use: null, stepUses: [] },
    projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, main: 'running' } : p)),
  }));
/** Kiroが黙っている */
const silent = (w: ScreenWorld, quiet: number, o: Partial<ActorView> = {}): void => {
  const main: ActorView = {
    live: '',
    tools: [],
    quiet,
    stage: 'reply',
    use: null,
    stepUses: [],
    ...o,
  };
  w.client.change((v) => ({
    ...v,
    models: { kiro: MODELS },
    main,
    projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, main: 'running' } : p)),
  }));
};
const acting = (session: string): ActorView => ({
  live: '',
  tools: [],
  quiet: 0,
  use: null,
  stepUses: [],
  session,
});
const musing = (w: ScreenWorld, text: string): void => {
  w.client.thoughts.set('th1', text);
  w.client.change((v) => ({
    ...v,
    main: { ...acting('s1'), thought: { id: 'th1', size: text.length } },
    projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, main: 'running' } : p)),
  }));
};
/** 任せた時刻と、終わった時刻。かかった時間を確かめるため、1回だけ決める */
const SUB_AT = ago(100);
const SUB_END = new Date(Date.parse(SUB_AT) + 40_000).toISOString();
/** 任せたサブエージェント。すること、操作、返事は、いつも同じ */
const subOf = (name: string, status: string, over: Partial<SubTalk> = {}): ToolView => ({
  id: `sub-${name}`,
  title: `サブエージェント「${name}」`,
  status,
  sub: {
    name,
    ask: '注文の一覧の作りを調べる',
    text: '部品を探しています。',
    marks: [{ pos: 0, tool: { id: `r-${name}`, title: 'src/orderRow.js', status: 'completed' } }],
    answer: '',
    at: SUB_AT,
    ...over,
  },
});
const GATHERED = { answer: '一覧は1つの部品です。', ended: SUB_END };
/** テストを動かしている途中 */
const testing = (name: string, command: string, status: string): SubTalk['marks'] => [
  { pos: 0, tool: { id: `c-${name}`, title: command, status } },
];
const subBox = (name: string): HTMLElement => {
  const all = [...document.querySelectorAll<HTMLElement>(`summary[data-sub="${name}"]`)];
  const box = all.findLast(seen)?.parentElement;
  if (box === null || box === undefined) throw new Error(`「${name}」がありません`);
  return box;
};
const thoughtIn = (root: HTMLElement, title: string): HTMLDetailsElement => {
  const all = [...root.querySelectorAll<HTMLDetailsElement>('details.thought')];
  const found = all.findLast((d) => d.querySelector('summary')?.textContent === title);
  if (found === undefined) throw new Error(`「${title}」がありません`);
  return found;
};
const mainChat = (
  w: ScreenWorld,
  id: string,
  filled: number | null,
  more: Partial<KiroChat> = {},
): void => {
  if (w.copying) clipboard(async (copied) => await Promise.resolve(void w.copied.push(copied)));
  w.client.change((v) => ({
    ...v,
    main: acting(id),
    projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, chat: { id, filled, ...more } } : p)),
  }));
};
const mainBack = (w: ScreenWorld, more: Partial<ActorView>): void => {
  mainChat(w, '3f0c2a7e-main', 12);
  w.client.change((v) => ({ ...v, main: { ...acting('3f0c2a7e-main'), ...more } }));
};
const modelId = (name: string): string => MODELS.find((m) => m.name === name)?.id ?? '?';
/** 会話の中の、最後の返答 */
const replyIn = (root: HTMLElement): HTMLElement => {
  const last = [...root.querySelectorAll<HTMLElement>('.reply')].at(-1);
  if (last === undefined) throw new Error('返答がありません');
  return last;
};
const reply = (): HTMLElement => replyIn(log());
const linkOf = async (name: string): Promise<HTMLElement> =>
  await waitFor(() => {
    const link = within(reply())
      .getAllByRole('link')
      .find((a) => a.firstChild?.textContent === name);
    if (link === undefined) throw new Error(`リンク「${name}」がありません`);
    return link;
  }, SLOW);
const hasTable = async (root: () => HTMLElement, names: string[]): Promise<void> =>
  await waitFor(() => {
    const heads = within(within(root()).getByRole('table')).getAllByRole('columnheader');
    void expect(heads.map((h) => h.textContent)).toEqual(names);
  }, SLOW);
const clipboard = (write: (text: string) => Promise<void>): void => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: write },
  });
};
/** 枠より広い表とコード */
const WIDE = [
  `| ${Array.from({ length: 12 }, (_, i) => `とても長い列の名前${i}`).join(' | ')} |`,
  `|${'---|'.repeat(12)}`,
  `| ${Array.from({ length: 12 }, (_, i) => `値${i}`).join(' | ')} |`,
  '',
  '```',
  `const a = '${'long '.repeat(60)}';`,
  '```',
].join('\n');

const pages = { light: 'rgb(255, 255, 255)', dark: 'rgb(23, 25, 30)' };

const PLAN = [
  { id: 'read', title: '今の画面を調べる', what: '一覧の作りを読む。', changes: false },
  { id: 'edit', title: '画面を直す', what: '配送日の列を足す。', changes: true },
  { id: 'review', title: '見直す', what: '変更を読み直す。', changes: false },
];

const ALL_DONE = ['completed', 'completed', 'completed'] as const;
/** ワークフローの動いている作業。1つ目の段は40秒かかり、2つ目の段が動いている */
function flowTask(
  title: string,
  {
    state = 'running',
    states = ['completed', 'running'],
    command = 'npm test',
    asking = false,
    question = '',
    side = false,
    lead = false,
    heard = 5,
    answer,
  }: {
    state?: FlowRun['state'];
    states?: readonly FlowStep['state'][];
    command?: string;
    asking?: boolean;
    question?: string;
    side?: boolean;
    /** 計画の段の前に、段取りの段が済んでいる */
    lead?: boolean;
    /** 最後の知らせからの秒数 */
    heard?: number;
    /** 様子を聞いた答え。聞いていなければ省く */
    answer?: FlowRun['state'] | null;
  } = {},
): Partial<TaskView> {
  const planned = PLAN.map((p, i): FlowStep => ({
    id: p.id,
    title: p.title,
    agent: 'wf-coder',
    state: states[i] ?? 'pending',
    ...((states[i] ?? 'pending') === 'pending' ? {} : { at: ago(300 - i * 50) }),
    ...(states[i] === 'completed' ? { ended: ago(260 - i * 50) } : {}),
    ...(side && i > 0 ? { side: { id: 'both', lane: i - 1 } } : {}),
  }));
  const first: FlowStep = {
    id: 'arrange',
    title: LEAD_TITLE,
    agent: 'wf-coder',
    state: 'completed',
    lead: true,
    extra: false,
    at: ago(330),
    ended: ago(310),
  };
  const steps = lead ? [first, ...planned] : planned;
  // 時刻を別々に決めると、間の1ミリ秒で「4分59秒」になることがあるので、始めた時刻から数える
  const at = ago(300);
  const ended =
    state === 'running' || state === 'paused'
      ? ''
      : new Date(Date.parse(at) + 300_000).toISOString();
  const base = { id: 'wf1', name: 'x', question, asker: '', at };
  const quiet = heard > 100;
  const tool = { id: 'c1', title: command, status: quiet ? 'completed' : 'in_progress' };
  const talks = steps
    .filter((s) => s.state === 'running' || s.state === 'paused')
    .map((s) => ({
      id: s.id,
      title: s.title,
      state: s.state,
      text: '列を足しています。',
      marks: [{ pos: 0, tool }],
      heard: ago(heard),
      ...(asking ? { asking } : {}),
    }));
  const sign = {
    heard: ago(heard),
    ...(answer === undefined ? {} : { asked: { at: ago(20), state: answer } }),
  };
  return {
    title,
    state: 'running',
    flow: { approved: false, run: { ...base, ended, state, steps } },
    talk: { ...talkOf(''), canCut: false, steps: talks, flow: sign },
  };
}
const flowLine = (title: string): HTMLElement => {
  const all = [...document.querySelectorAll<HTMLElement>('.flow-line')];
  const line = all.find((e) => e.textContent.includes(title));
  if (line === undefined) throw new Error(`ワークフロー「${title}」がありません`);
  return line;
};
const flowStep = (title: string): HTMLElement => {
  const all = [...document.querySelectorAll<HTMLElement>('.flow-step')];
  const step = all.find((e) => e.querySelector('b')?.textContent === title);
  if (step === undefined) throw new Error(`段「${title}」がありません`);
  return step;
};

const three = (w: ScreenWorld): void => {
  w.client.change((v) => ({ ...v, msgs: talk(60) }));
  for (const [i, name] of ['1つ目', '2つ目', '3つ目'].entries()) {
    const o = { id: `t${i + 1}`, title: `${name}の作業`, since: ago(850 - i * 200) };
    addTask(w.client, { ...proposal(o), state: 'stopped', why: '途中で終了しました' }, true);
  }
};

const choosePart = async (w: ScreenWorld, name: string): Promise<void> => {
  await userEvent.click(await w.canvas.findByRole('tab', { name }, SLOW));
  await w.canvas.findByRole('tabpanel', { name });
};
const openSettings = async (w: ScreenWorld, part: string): Promise<void> => {
  await press(w, 'アプリ設定');
  await w.canvas.findByRole('heading', { level: 1, name: 'アプリ設定' });
  await choosePart(w, part);
};
/** 前に許可して、オンにしてある */
const notifying = (w: ScreenWorld): void => {
  w.browser.permission = 'granted';
  w.browser.stored.set('kiro-manager-notify', 'on');
  w.window.move(true);
};
const newAsk = (w: ScreenWorld, command: string): void => {
  addTask(w.client, { asking: true });
  addAsk(w.client, ask({ command, title: command, at: now() }));
};
const finishText = (job: string, text: string): Finish => ({ job, text, at: ago(30) });
const finishOther = (w: ScreenWorld): void => {
  const finish = turn({
    id: 'j2-finish-k2',
    kind: 'finish',
    calm: true,
    job: 'k2',
    project: 'j2',
    projectName: '調べもの',
    task: null,
    label: '依頼の完了',
    title: '調べ終わりました。',
  });
  w.client.change((v) => ({
    ...v,
    projects: v.projects.map((p) =>
      p.id === 'j2' ? { ...p, finishes: [finishText('k2', '調べ終わりました。')] } : p,
    ),
    turns: [...v.turns, finish],
  }));
};
const requestItem = (o: Partial<RequestItem>): RequestItem => ({
  id: 'k1',
  project: 'j1',
  projectName: 'ECサイト',
  title: '',
  state: 'run',
  doing: [],
  result: '',
  files: 0,
  merges: 0,
  at: ago(30),
  ...o,
});
/** 「A」「B」のように並べて書いた文 */
const each = (texts: string): string[] => texts.split('」「');
/** 会話のカードの中の、回答の選択肢 */
const choices = (): HTMLInputElement[] => [
  ...document.querySelectorAll<HTMLInputElement>('.turn input[type="radio"]'),
];
const stopped = (w: ScreenWorld, id: string, title: string, why: string): void => {
  addTask(w.client, { id, title, state: 'stopped', why, since: now() });
  const card = turn({
    id,
    task: id,
    job: 'k1',
    label: '停止中',
    title: `backend: ${title}`,
    since: now(),
  });
  w.client.change((v) => ({ ...v, turns: [...v.turns, card] }));
};
const last = (w: ScreenWorld): Shown => {
  const shown = w.browser.arrived.at(-1);
  if (shown === undefined) throw new Error('通知が届いていません');
  return shown;
};
/** 届かないことを確かめるために待つ */
const aWhile = async (): Promise<void> => {
  await new Promise((next) => {
    setTimeout(next, 300);
  });
};

/** 送信する全文のうち、その文のある部分 */
/** アプリ設定の「セッションへの指示」で、アプリが入れる部分を開く */
const openFixed = async (w: ScreenWorld): Promise<void> => {
  await openSettings(w, 'セッションへの指示');
  await userEvent.click(
    await w.canvas.findByText('アプリが入れる部分を書き換える（変更は非推奨）'),
  );
  await w.canvas.findByLabelText('書き換える部分');
};
const fixedId = (name: string): FixedId => {
  const id = FIXED_IDS.find((i) => FIXED[i].kind === 'main' && FIXED[i].name === name);
  if (id === undefined) throw new Error(`アプリが入れる部分にありません: ${name}`);
  return id;
};
const partOf = (text: string): HTMLElement => {
  const part = [...document.querySelectorAll<HTMLElement>('.whole > li')].find((e) =>
    e.textContent.includes(text),
  );
  if (part === undefined) throw new Error(`「${text}」が全文にありません`);
  return part;
};

const PLAN_TITLES = ['配送日のAPI契約を決める', '注文APIに配送日を足す', '画面に出す'];

const leadStep = (o: Partial<LeadStep> = {}): LeadStep => ({
  id: 's1',
  place: 'l1',
  look: null,
  kind: 'work',
  title: '注文APIに配送日を足す',
  what: 'APIが配送日を返すようにする。',
  task: null,
  ...o,
});
const leadPlan = (o: Partial<Plan> = {}): Plan => ({
  id: 'n1',
  project: 'j1',
  job: 'k1',
  goal: '注文に配送日を足す',
  steps: PLAN_TITLES.map((title, i) =>
    leadStep({ id: `s${i + 1}`, title, kind: i === 0 ? 'agree' : 'work' }),
  ),
  state: 'proposed',
  adds: null,
  pause: null,
  used: 0,
  max: 34,
  since: ago(20),
  at: ago(20),
  ...o,
});
/** 計画と、答えを待つなら、そのカード */
const showPlan = (w: ScreenWorld, plan: Plan): void => {
  const waits = plan.state === 'proposed' || plan.state === 'paused';
  const label = plan.state === 'paused' ? '計画の一時停止' : '計画の承認';
  const card = turn({
    id: plan.id,
    kind: 'plan',
    job: 'k1',
    task: null,
    label,
    title: plan.goal,
    since: plan.since,
  });
  // 依頼の題名は、初めの計画の題名になる
  const titled = (j: Job): Job => (j.id === 'k1' ? { ...j, title: plan.goal } : j);
  w.client.change((v) => ({
    ...v,
    projects: v.projects.map((p) => ({ ...p, jobs: (p.jobs ?? []).map(titled) })),
    plans: [plan],
    turns: waits ? [card] : [],
  }));
};
/** 1つ目が終わり、2つ目が実行中で、3つ目はまだの計画 */
const midway = (w: ScreenWorld, goal: string, o: Partial<Plan> = {}): void => {
  const [first = '', second = ''] = PLAN_TITLES;
  const led = { plan: 'n1', led: true };
  addTask(w.client, { id: 't8', title: first, kind: 'agree', state: 'done', ...led });
  addTask(w.client, { id: 't9', title: second, ...led });
  const plan = leadPlan({ goal, state: 'active', used: 3, ...o });
  const steps = plan.steps.map((s, i) => ({ ...s, task: ['t8', 't9'][i] ?? null }));
  showPlan(w, { ...plan, steps });
};
const quietly = (text: string, i: number): Message =>
  said({ who: 'manager', to: 'main', text, quiet: true, at: ago(60 - i) });

/** 最後に選んだものが、そのまま届く */
const told = async (place: string | null, model: string, effort: string): Promise<void> =>
  await waitFor(
    () => expect(sent('setPick').at(-1)).toEqual({ project: 'j1', place, model, effort }),
    SLOW,
  );
const losing = (file: string): DeletePreview =>
  deletion({
    copies: [
      {
        dir: 'C:\\Users\\me\\kw\\f1-a',
        place: 'backend',
        branch: 'kiro/f1-a',
        merged: false,
        dirty: [file],
        ignored: [],
        loose: 0,
        why: '',
      },
    ],
  });
const shelve = (w: ScreenWorld, name: string, left: Leftover[] | null): void =>
  w.client.change((v) => ({ ...v, shelf: [{ id: 'j8', name, dir: 'C:\\work\\old', left }] }));

// 作業中の会話
const talkOf = (text: string, ...marks: Mark[]): TalkView => ({
  text,
  marks,
  steps: [],
  steers: null,
  canCut: true,
});
const talkTo = (w: ScreenWorld, next: (talk: TalkView) => TalkView): void =>
  w.client.change((v) => ({
    ...v,
    tasks: v.tasks.map((t) =>
      t.id === 't1' && t.talk !== null ? { ...t, talk: next(t.talk) } : t,
    ),
  }));
/** 送った指示が、応答の今の所に入る */
const ordered = (w: ScreenWorld, text: string, way: OrderWay): void => {
  const m = said({ who: 'user', to: 't1', text, way });
  w.client.change((v) => ({ ...v, msgs: [...v.msgs, m] }));
  talkTo(w, (talk) => ({ ...talk, marks: [...talk.marks, { pos: talk.text.length, note: m.id }] }));
};
const paneLog = (): HTMLElement => one('.pane [role="log"]');

// 複数の依頼
const FIRST = '注文に配送日を足す';
const SECOND = '打ち合わせメモをまとめる';
const jobIdOf = (title: string): string => (title === SECOND ? 'k2' : 'k1');
/** 開いているプロジェクトの依頼を、題名のとおりに2つにする */
const twoRequests = (w: ScreenWorld, other = SECOND): void =>
  w.client.change((v) => ({
    ...v,
    projects: v.projects.map((p) =>
      p.id === 'j1'
        ? {
            ...p,
            jobs: [
              { id: 'k1', title: FIRST },
              { id: 'k2', title: other },
            ],
          }
        : p,
    ),
  }));
const memoPlan = (): Plan =>
  leadPlan({
    id: 'n2',
    job: 'k2',
    goal: SECOND,
    steps: [leadStep({ id: 's9', place: 'l2', title: SECOND })],
  });
const addPlan = (w: ScreenWorld, plan: Plan): void => {
  const { id, job = 'k1', goal, since } = plan;
  const card = turn({ id, kind: 'plan', job, task: null, label: '計画の承認', title: goal, since });
  w.client.change((v) => ({ ...v, plans: [...v.plans, plan], turns: [...v.turns, card] }));
};
/** メインセッションが出す、依頼ごとのカード */
const mainCard = (kind: 'question' | 'finish', job: string, title: string): Turn =>
  turn({
    id: `j1-${kind}-${job}`,
    kind,
    job,
    task: null,
    title,
    since: ago(30),
    ...(kind === 'finish' ? { calm: true } : {}),
  });
const askedIn = (id: string, job: string, text: string): Question => ({
  id,
  job,
  text,
  options: ['はい', 'いいえ'],
});

// 発言への返信
const add = (w: ScreenWorld, ...msgs: Message[]): void =>
  w.client.change((v) => ({ ...v, msgs: [...v.msgs, ...msgs] }));
/** 会話の中の、その文のある発言。いちばん新しいもの */
const saidIn = (text: string): HTMLElement => {
  const hit = [...log().querySelectorAll<HTMLElement>('li[id^="msg-"]')].findLast((e) =>
    // 返信に付いた、元の発言の写しは数えない
    [...e.children].some((c) => !c.matches('.original') && c.textContent.includes(text)),
  );
  if (hit === undefined) throw new Error(`発言「${text}」がありません`);
  return hit;
};
const replyButton = (root: HTMLElement): HTMLElement =>
  within(root).getByRole('button', { name: /^返信: / });
const barIn = (root: HTMLElement): HTMLElement => {
  const e = root.querySelector<HTMLElement>('.say-bar');
  if (e === null) throw new Error('ボタンがありません');
  return e;
};
/** 透明で押せない間は、見えていないと数える */
const barSeen = (root: HTMLElement): boolean =>
  seen(barIn(root)) && getComputedStyle(barIn(root)).opacity === '1';
/** 人と同じに、発言に合わせてから、出たボタンを押す */
const reach = async (find: () => HTMLElement): Promise<HTMLElement> => {
  const root = await waitFor(find, SLOW);
  await userEvent.hover(root);
  await waitFor(() => expect(barSeen(find())).toBe(true), SLOW);
  return find();
};
const choose = async (find: () => HTMLElement): Promise<void> =>
  await userEvent.click(replyButton(await reach(find)));
const LONG = '長い返事の1行目です。';
/** 発言の上下の端の片方を、会話の見えている所に合わせる */
const scrollTo = async (end: 'start' | 'end'): Promise<void> => {
  const e = await waitFor(() => saidIn(LONG), SLOW);
  e.scrollIntoView({ block: end });
  await reach(() => saidIn(LONG));
};
/** 発言の文だけの場所。横のボタンは含まない */
const wordsAt = (text: string): DOMRect => {
  const e = saidIn(text).querySelector('.reply');
  if (e === null) throw new Error(`「${text}」の文がありません`);
  return e.getBoundingClientRect();
};
const original = (reply: string): HTMLElement => {
  const e = saidIn(reply).querySelector<HTMLElement>('.original');
  if (e === null) throw new Error(`「${reply}」に、元の発言が付いていません`);
  return e;
};
const band = (): HTMLElement => one('.composer .replying');
const replyOf = (id: string, text: string, who: ReplyTo['who'], at = ago(600)): ReplyTo => ({
  id,
  at,
  who,
  text,
});
const myReply = (text: string, reply: ReplyTo): Message =>
  said({ who: 'user', to: 'main', text, reply });

const noteRow = (text: string): HTMLElement => {
  const row = [...document.querySelectorAll<HTMLElement>('.note-row')].find((e) =>
    e.textContent.includes(text),
  );
  if (row === undefined) throw new Error(`記憶「${text}」がありません`);
  return row;
};
/** 案の中の、操作の種類の行 */
const adviceRow = (kind: string): HTMLElement => {
  const box = screen.getByRole('region', { name: 'Kiroの案' });
  const row = within(box).getByLabelText(kind).closest('li');
  if (row === null) throw new Error(`「${kind}」の行がありません`);
  return row;
};
async function consult(w: ScreenWorld): Promise<void> {
  await press(w, 'Kiroに相談して決める');
  await userEvent.type(
    await w.canvas.findByLabelText('どう進めたいか、何が心配か'),
    '整理は任せたい',
  );
  await press(w, '相談する');
}
const openProject = async (
  w: ScreenWorld,
  name: string,
  part = '任せ方と自動承認',
): Promise<void> => {
  await open(w, name);
  await press(w, 'プロジェクト設定');
  await choosePart(w, part);
};
/** 右の一覧の、作業の行 */
const workRow = (title: string): HTMLElement => {
  const all = [...document.querySelectorAll<HTMLElement>('.pane [data-work]')].filter((e) =>
    (e.querySelector('.work-name')?.textContent ?? '').startsWith(title),
  );
  const row = all.find(seen) ?? all[0];
  if (row === undefined) throw new Error(`一覧に「${title}」がありません`);
  return row;
};
/** 作業を並べたり、たたんだりするボタン */
const twistOf = (title: string): HTMLElement =>
  within(boxOf(title)).getByRole('button', { name: `${title}の作業` });
const pickWork = async (title: string): Promise<void> => {
  await waitFor(() => pane(), SLOW);
  const here = (): boolean =>
    [...document.querySelectorAll('.pane .work-name')].some((e) => e.textContent.startsWith(title));
  // ほかのものを開いていれば、一覧へ戻ってから選ぶ
  for (let i = 0; i < 2 && !here(); i++) {
    const back = document.querySelector('.pane .back');
    if (back !== null) await userEvent.click(back);
  }
  const row = await waitFor(() => workRow(title), SLOW);
  await expect(seen(row)).toBe(true);
  await userEvent.click(row);
};
const treeRow = (title: string): Element => {
  const row = [...document.querySelectorAll('[role="treeitem"]')].find((r) => titleOf(r) === title);
  if (row === undefined) throw new Error(`「${title}」の行がありません`);
  return row;
};
const boxOf = (title: string): HTMLElement => within(pane()).getByRole('region', { name: title });

/** 計画のない依頼が1つだけ */
const soleRequest = (w: ScreenWorld, title: string, o: Partial<TaskView>): void => {
  w.client.change((v) => ({
    ...v,
    projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, jobs: [{ id: 'k1', title }] } : p)),
  }));
  addTask(w.client, { title: `${title}の作業`, ...o });
};
/** 上下の中心がほぼ同じ高さ */
const inLine = (a: Element, b: Element): boolean => {
  const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
  return Math.abs(x.top + x.height / 2 - y.top - y.height / 2) < 14;
};

export const screenSteps: Steps<ScreenWorld> = {
  ...terminalSteps,
  // 点検で見つけた分
  '作業「{}」が、「{}」という理由で順番を待っている': (w, title, why) =>
    addTask(w.client, { title, state: 'queued', begun: false, area: null, why }),
  '計画のない依頼「{}」と「{}」の作業が、どちらも実行中': (w, first, second) => {
    twoRequests(w);
    addTask(w.client, { id: 't8', title: `${first}の作業`, job: 'k1' });
    addTask(w.client, { id: 't9', title: `${second}の作業`, job: 'k2' });
  },
  '計画のない依頼「{}」の作業が実行中': (w, title) => soleRequest(w, title, {}),
  '計画のない依頼「{}」の作業が、順番を待っている': (w, title) =>
    soleRequest(w, title, { state: 'queued', begun: false, area: null, why: '順番です。' }),
  '会話が長く、依頼「{}」が「{}」、依頼「{}」が「{}」と、別々の時に質問している': (
    w,
    _one,
    first,
    _two,
    second,
  ) => {
    twoRequests(w);
    w.client.change((v) => ({
      ...v,
      msgs: talk(60),
      projects: v.projects.map((p) =>
        p.id === 'j1'
          ? { ...p, question: askedIn('q1', 'k1', first), more: [askedIn('q2', 'k2', second)] }
          : p,
      ),
      turns: [
        { ...mainCard('question', 'k1', first), since: ago(850) },
        { ...mainCard('question', 'k2', second), since: ago(500) },
      ],
    }));
  },
  '「{}」のカードが見えていて、そこにキーボードの位置がある': async (_w, text) =>
    await onCard(() => cardOf(text)),
  '依頼「{}」は一時停止していて、作業「{}」も止まっている': (w, goal, title) => {
    const why = 'あなたが停止しました';
    twoRequests(w);
    midway(w, goal, { state: 'paused', pause: { by: 'stop', why } });
    addTask(w.client, {
      id: 't9',
      title,
      plan: 'n1',
      led: true,
      state: 'stopped',
      paused: true,
      why,
    });
    addPlan(w, memoPlan());
  },
  '「{}」のカードの「{}」は、作業名と同じ行にある': async (_w, title, name) =>
    await waitFor(() => {
      const card = cardOf(title);
      const [head, end] = [
        card.querySelector('.meta b'),
        within(card).getByRole('button', { name }),
      ];
      void expect(head === null ? false : inLine(head, end)).toBe(true);
    }, SLOW),
  '送信が届くまでに、少し時間がかかる': (w) => {
    w.client.slow = 400;
  },
  'Enterを押し、すぐに「{}」と書き足す': async (w, text) => {
    await userEvent.type(composer(w), `{Enter}${text}`);
  },
  'アプリは、「{}」という理由で終了を断る': (w, why) => {
    w.noQuit = why;
  },
  '既定のフォルダが、ほかの画面で「{}」に変わる': (w, root) =>
    w.client.change((v) => ({ ...v, settings: { ...v.settings, root } })),
  '同時に実行する数「{}」だけが、アプリに伝わる': async (_w, n) =>
    await waitFor(() => expect(sent('setSettings')).toEqual([{ max: Number(n) }]), SLOW),
  '終わった作業「{}」の作業用コピーと、メインセッションの成果物「{}」のバックアップがある': (
    w,
    work,
    own,
  ) => {
    addTask(w.client, { title: work, state: 'done' });
    addTask(w.client, {
      id: 't2',
      title: own,
      state: 'done',
      own: true,
      place: homeId('j1'),
      area: 'f2',
    });
    w.client.change((v) => ({
      ...v,
      areas: [area(), area({ id: 'f2', place: homeId('j1'), mode: 'plain', branch: '' })],
    }));
  },
  '作業用コピーと変更前のバックアップは、1つも残っていない': (w) =>
    w.client.change((v) => ({ ...v, areas: [] })),
  '不要なデータの一覧は「{}」になる': async (w, names) =>
    await waitFor(() => {
      const box = w.canvas.getByRole('region', { name: '不要なデータの削除' });
      const all = [...box.querySelectorAll('li [data-what]')].map((e) => e.textContent);
      void expect(all.join('、')).toBe(names);
    }, SLOW),
  '長い名前のワークスペースが並ぶプロジェクト「{}」で、長い題名の依頼が2つ進んでいる': async (
    w,
    name,
  ) => {
    twoRequests(w);
    midway(w, FIRST);
    addPlan(w, memoPlan());
    w.client.change((v) => ({
      ...v,
      msgs: talk(30),
      projects: v.projects.map((p) => ({ ...p, skipPlan: true })),
      places: ['注文を受け付けるサーバー', '管理画面とお客様の画面', '社内の打ち合わせのメモ'].map(
        (n, i) => ({ ...place(), id: `l${i + 1}`, name: n }),
      ),
    }));
    await open(w, name);
  },
  '上の帯の中は、互いに重なっていない': async () =>
    await waitFor(() => {
      const parts = [
        ...document.querySelectorAll('.bar nav > .tab, .bar .theme, .bar > .button, .bar .badge'),
      ]
        .filter(seen)
        .map((e) => e.getBoundingClientRect())
        .toSorted((a, b) => a.left - b.left);
      void expect(parts.length).toBeGreaterThan(5);
      for (const [i, b] of parts.entries())
        if (i > 0) void expect(parts[i - 1]?.right).toBeLessThanOrEqual(b.left + 1);
    }, SLOW),
  '会話の上の見出しは、互いに重なっていない': async () => {
    await waitFor(() => {
      const parts = [...document.querySelectorAll('.talk-top > :not(.far)')].filter(seen);
      for (const [i, part] of parts.entries()) {
        void expect(part.scrollWidth - part.clientWidth <= 1 || part.matches('.one-line')).toBe(
          true,
        );
        const next = parts[i + 1];
        if (next === undefined) continue;
        const [a, b] = [part.getBoundingClientRect(), next.getBoundingClientRect()];
        void expect(a.right).toBeLessThanOrEqual(b.left + 1);
      }
    }, SLOW);
  },
  '「{}」は、自動承認のスイッチと同じ行にある': async (w, name) =>
    await waitFor(() => {
      void expect(inLine(one('.composer .switch'), button(w, name))).toBe(true);
    }, SLOW),
  '会話は、画面の3分の1より高く見えている': async () =>
    await waitFor(() => expect(log().clientHeight).toBeGreaterThan(window.innerHeight / 3), SLOW),

  // 複数の依頼
  '依頼「{}」は手順の2つ目が実行中で、依頼「{}」は計画の承認を待っている': (w, goal) => {
    twoRequests(w);
    midway(w, goal);
    addPlan(w, memoPlan());
  },
  '依頼「{}」は一時停止していて、依頼「{}」は計画の承認を待っている': (w, goal) => {
    twoRequests(w);
    midway(w, goal, { state: 'paused', pause: { by: 'stop', why: 'あなたが停止しました' } });
    addPlan(w, memoPlan());
  },
  '依頼「{}」と「{}」は、どちらも停止したまま': (w, goal) => {
    twoRequests(w);
    const halted = { state: 'paused', pause: { by: 'stop', why: 'あなたが停止しました' } } as const;
    midway(w, goal, halted);
    addPlan(w, { ...memoPlan(), ...halted });
  },
  'すべての再開が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('resumeAll')).toEqual([{ project: 'j1' }])),
  '入力欄の上で、「{}」と「{}」は同じ行にある': async (_w, ...texts) =>
    await waitFor(() => {
      const foot = one('.foot-rows');
      const [a, b] = texts.map((t) => {
        const row = [...foot.children].find((e) => e.textContent.includes(t));
        if (row === undefined) throw new Error(`「${t}」がありません`);
        return row.getBoundingClientRect();
      });
      void expect(Math.abs((a?.top ?? 0) - (b?.top ?? 99))).toBeLessThan(8);
    }, SLOW),
  '終わった依頼が{}件ある': (w, n) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1'
          ? {
              ...p,
              jobs: Array.from({ length: Number(n) }, (_, i) => ({
                id: `old${i}`,
                title: `終わった依頼${i}`,
                result: '終わりました。',
                over: ago(9000 - i),
              })),
            }
          : p,
      ),
    })),
  '詳細に、終わった依頼が{}件並んでいる': async (_w, n) =>
    await waitFor(
      () => expect(pane().querySelectorAll('.works .plain > li')).toHaveLength(Number(n)),
      SLOW,
    ),
  '作業「{}」が、マージを待っている': (w, title) =>
    addTask(w.client, { title, state: 'ready', check: check() }, true),
  '詳細に、動いている印はない': async () =>
    await waitFor(() => expect(pane().querySelector('.mark.run')).toBeNull(), SLOW),
  'コマンド「{}」を拒否した記録と、コマンド「{}」を許可した記録が届く': (w, no, yes) =>
    w.client.change((v) => ({
      ...v,
      msgs: [
        ...v.msgs,
        ...[
          `作業「1」のコマンドを拒否しました: ${no}`,
          `作業「2」のコマンドを許可しました: ${yes}`,
        ].map((text) => said({ who: 'manager', to: 'main', text, asked: now() })),
      ],
    })),
  '「{}」の記録の印は、{}の印になっている': async (_w, text, kind) => {
    await isShown(log, text);
    const line = [...log().querySelectorAll('.event')].find((e) => e.textContent.includes(text));
    const mark = kind === '拒否' ? '.mark.ng' : '.mark.done';
    await expect(line?.querySelector('.mark') ?? null).toBe(line?.querySelector(mark) ?? undefined);
  },
  '依頼「{}」と「{}」が、どちらも計画の承認を待っている': (w, goal) => {
    twoRequests(w);
    showPlan(w, leadPlan({ goal }));
    addPlan(w, memoPlan());
  },
  '依頼「{}」が「{}」、依頼「{}」が「{}」と質問している': (w, _one, first, _two, second) => {
    twoRequests(w);
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1'
          ? { ...p, question: askedIn('q1', 'k1', first), more: [askedIn('q2', 'k2', second)] }
          : p,
      ),
      turns: [mainCard('question', 'k1', first), mainCard('question', 'k2', second)],
    }));
  },
  '依頼「{}」と「{}」が、どちらも完了を報告している': (w, ...titles) => {
    twoRequests(w);
    const texts = titles.map((t) => `${t}: 終わりました。`);
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1'
          ? { ...p, finishes: texts.map((text, i) => finishText(`k${i + 1}`, text)) }
          : p,
      ),
      turns: texts.map((text, i) => mainCard('finish', `k${i + 1}`, text)),
    }));
  },
  '依頼「{}」は手順の2つ目が実行中で、依頼「{}」は終わっている': (w, goal, other) => {
    twoRequests(w, other);
    midway(w, goal);
    addTask(w.client, { id: 't5', job: 'k2', title: other, state: 'done' });
  },
  '任せ方を、1つずつの確認に変えている': (w) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, pace: 'each' as const } : p)),
    })),
  '詳細の依頼は「{}」になる': async (_w, rows) =>
    await waitFor(() => {
      const all = [...document.querySelectorAll('.pane .work-box')].map(
        (e) => `${e.querySelector('b')?.textContent}: ${e.querySelector('.chip')?.textContent}`,
      );
      void expect(all.join('、')).toBe(rows);
    }, SLOW),
  '入力欄の上に、「{}」と出ている': async (_w, text) =>
    await waitFor(() => expect(one('.strip')).toHaveTextContent(text), SLOW),
  '依頼「{}」だけの停止が、アプリに伝わる': async (_w, title) => {
    const want = [{ project: 'j1', job: jobIdOf(title) }];
    await waitFor(() => expect(sent('stopRequest')).toEqual(want));
    await expect(sent('stopAll')).toEqual([]);
  },
  '送り先に「{}」を選ぶ': async (w, name) => {
    await userEvent.selectOptions(await w.canvas.findByLabelText('送り先', {}, SLOW), name);
  },
  '「{}」が、送り先を決めずに送信される': async (_w, text) =>
    await waitFor(() => {
      const [say] = sent('say') as Record<string, unknown>[];
      void expect(say).toMatchObject({ project: 'j1', text });
      void expect([say?.['job'], say?.['fresh']]).toEqual([undefined, undefined]);
    }),
  '「{}」が、依頼「{}」への指示として送信される': async (_w, text, title) =>
    await waitFor(() =>
      expect(sent('say')).toEqual([expect.objectContaining({ text, job: jobIdOf(title) })]),
    ),
  '「{}」のカードに、依頼「{}」と書いてある': async (_w, text, title) =>
    await waitFor(() => expect(cardOf(text)).toHaveTextContent(`依頼「${title}」`), SLOW),
  '「{}」のカードで、「{}」と回答する': async (_w, text, answer) => {
    const card = within(cardOf(text));
    await userEvent.click(card.getByRole('radio', { name: answer }));
    await userEvent.click(card.getByRole('button', { name: '回答を送信' }));
  },
  '依頼「{}」の質問への回答「{}」だけが送信される': async (_w, _title, answer) =>
    await waitFor(() =>
      expect(sent('say')).toEqual([
        { project: 'j1', question: 'q2', text: expect.stringContaining(`への回答: ${answer}`) },
      ]),
    ),
  '依頼「{}」の完了の報告を、確認済みにする': async (_w, title) => {
    const card = await waitFor(() => cardOf(title), SLOW);
    await userEvent.click(within(card).getByRole('button', { name: '確認済みにする' }));
  },
  '依頼「{}」の確認だけが、アプリに伝わる': async (_w, title) =>
    await waitFor(() =>
      expect(sent('keepGoing')).toEqual([{ project: 'j1', job: jobIdOf(title) }]),
    ),
  '詳細の依頼「{}」に、「{}」と出ている': async (_w, title, text) =>
    await waitFor(() => {
      if (!shows(boxOf(title), text)) throw new Error(`「${text}」が出ていません`);
    }, SLOW),
  '詳細の「{}」は、たたんである': async (_w, title) =>
    await waitFor(() => {
      const fold = within(pane()).getByText(title).closest('details');
      void expect(fold?.open).toBe(false);
    }, SLOW),

  // 発言への返信
  'メインセッションが、依頼「{}」について「{}」と話している': (w, title, text) =>
    add(w, said({ id: 'r1', text, job: jobIdOf(title), at: ago(60) })),
  'メインセッションが、どの依頼とも決めずに「{}」と話している': (w, text) =>
    add(w, said({ id: 'r2', text, at: ago(50) })),
  '終わった依頼「{}」について、メインセッションが「{}」と話している': (w, title, text) => {
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, jobs: [...(p.jobs ?? []), { id: 'k3', title, over: ago(90) }] } : p,
      ),
    }));
    add(w, said({ id: 'r3', text, job: 'k3', at: ago(90) }));
  },
  '会話が長く、いちばん下に、いちばん上の発言への返信「{}」がある': (w, text) =>
    w.client.change((v) => ({
      ...v,
      msgs: [
        said({ id: 'first', text: '初めの返事です。', at: ago(2000) }),
        ...talk(60),
        myReply(text, replyOf('first', '初めの返事です。', 'main')),
      ],
    })),
  'たたんだ記録「{}」への返信「{}」がある': (w, record, text) => {
    const records = [record, '調べています。', '調べ終わりました。'].map((t, i) => ({
      ...quietly(t, i),
      id: `q${i}`,
    }));
    add(w, ...records, myReply(text, replyOf('q0', record, 'manager')));
  },
  '確認済みにした完了の報告への返信「{}」がある': (w, text) => {
    const at = ago(300);
    const over = '依頼「READMEを直す」の完了を確認済みにしました: 直しました。';
    const record = said({ id: 'f1', who: 'manager', to: 'main', text: over, asked: at });
    add(w, record, myReply(text, replyOf('j1-finish-k3', '依頼の完了: 直しました。', 'card', at)));
  },
  '表示していない古い発言「{}」への返信「{}」がある': (w, old, text) =>
    add(w, myReply(text, replyOf('m0', old, 'user'))),
  '「{}」に返信する': async (_w, text) => await choose(() => saidIn(text)),
  '「{}」のカードに返信する': async (_w, text) => await choose(() => cardOf(text)),
  '「{}」にマウスを合わせる': async (w, text) => {
    const found = await waitFor(() => saidIn(text), SLOW);
    w.words = found.querySelector('.reply')?.getBoundingClientRect() ?? null;
    await userEvent.hover(found);
  },
  '「{}」のボタンへ、マウスを動かす': async (_w, text) =>
    await userEvent.hover(replyButton(saidIn(text))),
  マウスを会話の外へ動かす: async () => await userEvent.unhover(one('.sayable[data-near]')),
  '「{}」のボタンは、まだ見えていない': async (_w, text) =>
    await waitFor(() => expect(barSeen(saidIn(text))).toBe(false), SLOW),
  '「{}」のボタンが見えている': async (_w, text) =>
    await waitFor(() => expect(barSeen(saidIn(text))).toBe(true), SLOW),
  '「{}」のカードの返信のボタンが見えている': async (_w, text) => {
    await waitFor(() => expect(barSeen(cardOf(text))).toBe(true), SLOW);
    await expect(seen(replyButton(cardOf(text)))).toBe(true);
  },
  '「{}」の横に、「返信」と「コピー」のボタンと時刻が見えている': async (_w, text) => {
    const row = await reach(() => saidIn(text));
    const [words, at] = [wordsAt(text), barIn(row).getBoundingClientRect()];
    await expect(seen(within(row).getByRole('button', { name: /^コピー: / }))).toBe(true);
    await expect(at.left).toBeGreaterThanOrEqual(words.right);
    await expect(at.left - words.right).toBeLessThan(24);
    const time = row.querySelector('time');
    await expect(time?.getBoundingClientRect().left).toBeGreaterThanOrEqual(at.right);
    await expect(time === null ? '' : getComputedStyle(time).opacity).toBe('1');
  },
  'ボタンは、「{}」の文に重ならず、文も動いていない': async (w, text) => {
    const now = wordsAt(text);
    await expect([now.left, now.top, now.width]).toEqual([
      w.words?.left,
      w.words?.top,
      w.words?.width,
    ]);
    await expect(barIn(saidIn(text)).getBoundingClientRect().left).toBeGreaterThan(now.right);
  },
  '自分が「{}」と送信してある': (w, text) => add(w, said({ who: 'user', to: 'main', text })),
  '「{}」の左に、ボタンが見えている': async (_w, text) => {
    const row = await reach(() => saidIn(text));
    const at = barIn(row).getBoundingClientRect();
    await expect(at.right).toBeLessThanOrEqual(row.getBoundingClientRect().left);
    await expect(at.left).toBeGreaterThanOrEqual(log().getBoundingClientRect().left);
  },
  'メインセッションが、画面に入りきらない長い返事をしている': (w) => {
    const rest = Array.from({ length: 80 }, (_, i) => `${i + 2}行目です。`);
    add(w, said({ text: [LONG, ...rest].join('\n\n') }));
  },
  '長い返事の初めを表示して、マウスを合わせる': async () => await scrollTo('start'),
  '長い返事の終わりを表示して、マウスを合わせる': async () => await scrollTo('end'),
  '長い返事のボタンは、会話の見えている所にある': async () =>
    await waitFor(() => {
      const [box, at] = [log(), barIn(saidIn(LONG))].map((e) => e.getBoundingClientRect());
      void expect(at?.top).toBeGreaterThanOrEqual(box?.top ?? 0);
      void expect(at?.bottom).toBeLessThanOrEqual(box?.bottom ?? 0);
    }, SLOW),
  '「{}」の文をコピーする': async (w, text) => {
    if (w.copying) clipboard(async (copied) => await Promise.resolve(void w.copied.push(copied)));
    const row = await reach(() => saidIn(text));
    await userEvent.click(within(row).getByRole('button', { name: /^コピー: / }));
  },
  '「{}」がコピーされ、「{}」と分かる': async (w, text, told) => {
    await isShown(() => saidIn(text), told);
    await expect(w.copied).toEqual([text]);
  },
  そのままEnterを押す: async () => await userEvent.keyboard('{Enter}'),
  '「{}」のメニューから、「{}」へ進む': async (_w, text, item) => {
    const row = await reach(() => saidIn(text));
    await userEvent.click(within(row).getByRole('button', { name: /^メニュー: / }));
    await userEvent.click(await screen.findByRole('menuitem', { name: item }));
  },
  '詳細の依頼「{}」に、キーボードの位置がある': async (_w, title) =>
    await waitFor(
      () => expect(within(pane()).getByRole('region', { name: title })).toHaveFocus(),
      SLOW,
    ),
  '「{}」に、メニューのボタンはない': async (_w, text) => {
    const row = await reach(() => saidIn(text));
    await expect(within(row).queryByRole('button', { name: /^メニュー: / })).toBeNull();
  },
  入力欄でEscを押す: async () => await userEvent.keyboard('{Escape}'),
  '入力欄の中に、返信先「{}」が出ている': async (_w, text) =>
    await waitFor(() => {
      void expect(band()).toHaveTextContent('返信先');
      void expect(band()).toHaveTextContent(text);
      void expect(seen(band())).toBe(true);
    }, SLOW),
  返信先は出ていない: async () =>
    await waitFor(() => expect(document.querySelector('.replying')).toBeNull(), SLOW),
  '送り先は「{}」に決まっている': async (w, title) => {
    await waitFor(() => expect(one('.composer .send-to')).toHaveTextContent(`送り先 ${title}`));
    await expect(w.canvas.queryByLabelText('送り先')).toBeNull();
  },
  '「{}」が、「{}」への返信として、依頼「{}」に送信される': async (_w, text, to, title) => {
    const { id } = saidIn(to);
    const reply = id.replace('msg-', '');
    await waitFor(() =>
      expect(sent('say')).toEqual([{ project: 'j1', text, job: jobIdOf(title), reply }]),
    );
  },
  '「{}」が、計画「{}」のカードへの返信として送信される': async (_w, text, goal) =>
    await waitFor(() =>
      expect(sent('say')).toEqual([{ project: 'j1', text, job: jobIdOf(goal), reply: 'n2' }]),
    ),
  '返信「{}」に、元の発言「{}」が付いている': async (_w, reply, text) =>
    await waitFor(() => expect(original(reply)).toHaveTextContent(text), SLOW),
  '返信「{}」の、元の発言を押す': async (_w, reply) =>
    await userEvent.click(await waitFor(() => original(reply), SLOW)),
  '発言「{}」が見えていて、そこにキーボードの位置がある': async (_w, text) =>
    await waitFor(() => {
      const [box, at] = [log(), saidIn(text)].map((e) => e.getBoundingClientRect());
      void expect(saidIn(text)).toHaveFocus();
      void expect(at?.top).toBeGreaterThanOrEqual((box?.top ?? 0) - 1);
      void expect(at?.top).toBeLessThan(box?.bottom ?? 0);
      void expect(seen(saidIn(text))).toBe(true);
    }, SLOW),
  '返信「{}」の元の発言は押せず、「{}」と書いてある': async (_w, reply, text) => {
    await expect(original(reply).tagName).toBe('P');
    await expect(original(reply)).toHaveTextContent(text);
  },
  '会話の記録からTabを押し、いちばん新しい発言の返信のボタンへ移る': async () => {
    await waitFor(() => cardOf(SECOND), SLOW);
    const all = [...log().querySelectorAll<HTMLElement>('.say-reply')];
    // Tabで止まるのは、会話の中で1つの発言だけ
    await expect(all.filter((b) => b.tabIndex === 0)).toEqual([all.at(-1)]);
    log().focus();
    await userEvent.tab();
    await expect(all.at(-1)).toHaveFocus();
  },
  '上の矢印キーで、「{}」の返信のボタンまで戻る': async (_w, text) => {
    const wanted = replyButton(saidIn(text));
    for (let i = 0; i < 20 && document.activeElement !== wanted; i++)
      await userEvent.keyboard('{ArrowUp}');
    await expect(wanted).toHaveFocus();
  },
  '日本語の変換中に、Escを押す': async (w) => {
    const init = { key: 'Escape', bubbles: true, cancelable: true, isComposing: true };
    await fireEvent(composer(w), new KeyboardEvent('keydown', init));
  },
  '計画「{}」が、ほかの画面で承認される': (w, goal) =>
    w.client.change((v) => {
      const plan = v.plans.find((p) => p.goal === goal);
      const asked = plan?.since ?? '';
      const text = `計画「${goal}」を承認しました。`;
      return {
        ...v,
        plans: v.plans.map((p) => (p === plan ? { ...p, state: 'active' as const } : p)),
        turns: v.turns.filter((t) => t.id !== plan?.id),
        msgs: [...v.msgs, said({ who: 'manager', to: 'main', text, asked, job: 'k2' })],
      };
    }),
  '「{}」の返信のボタンは、画面の中に見えていて、指で押せる大きさがある': async (_w, text) => {
    const at = (await waitFor(() => replyButton(saidIn(text)), SLOW)).getBoundingClientRect();
    await expect(barSeen(saidIn(text))).toBe(true);
    await expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(24);
    await expect(at.left).toBeGreaterThanOrEqual(0);
    await expect(at.right).toBeLessThanOrEqual(window.innerWidth);
  },
  '「{}」のボタンが、画面の中に見えている': async (w, name) => {
    const at = button(w, name).getBoundingClientRect();
    await expect(at.width).toBeGreaterThan(0);
    await expect(at.bottom).toBeLessThanOrEqual(window.innerHeight);
    await expect(at.right).toBeLessThanOrEqual(window.innerWidth);
  },

  // 記憶と指示
  'プロジェクト「{}」の設定を開いている': async (w, name) => await openProject(w, name),
  'プロジェクト「{}」の設定で、「{}」の項目にいる': openProject,
  'プロジェクト「{}」に、自分の指示から「{}」、作業から「{}」という記憶がある': async (
    w,
    name,
    told,
    learned,
  ) => {
    const memory = [
      { id: 'm1', text: told, from: 'user' as const, at: ago(600) },
      { id: 'm2', text: learned, from: 'work' as const, at: ago(300) },
    ];
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, memory } : p)),
    }));
    await openProject(w, name, '指示と記憶');
  },
  '記憶「{}」に、「{}」と書いてある': async (_w, text, from) =>
    await waitFor(() => expect(noteRow(text)).toHaveTextContent(from), SLOW),
  '「{}」を「{}」に書き換える': async (w, label, text) => {
    const box = await w.canvas.findByLabelText(label);
    await userEvent.clear(box);
    await userEvent.type(box, text);
  },
  'プロジェクトの指示「{}」が、アプリに伝わる': async (_w, text) =>
    await waitFor(() => expect(sent('setProjectGuide')).toEqual([{ project: 'j1', text }])),
  '記憶「{}」の内容「{}」が、アプリに伝わる': async (_w, id, text) =>
    await waitFor(() => expect(sent('setNote')).toEqual([{ project: 'j1', id, text }])),
  '新しい記憶「{}」が、アプリに伝わる': async (_w, text) =>
    await waitFor(() => expect(sent('setNote')).toEqual([{ project: 'j1', id: null, text }])),
  '記憶「{}」を削除することが、アプリに伝わる': async (_w, id) =>
    await waitFor(() => expect(sent('dropNote')).toEqual([{ project: 'j1', id }])),

  // 計画
  'メインセッションが、計画「{}」を出している': (w, goal) => showPlan(w, leadPlan({ goal })),
  'メインセッションが、進行中の計画への追加「{}」を出している': (w, goal) =>
    showPlan(w, leadPlan({ goal, adds: 'n0' })),
  'メインセッションが、初めて使うフォルダでの計画「{}」を出している': (w, goal) =>
    showPlan(w, leadPlan({ goal, steps: [leadStep({ title: goal, place: null, look: look() })] })),
  'メインセッションが、プロジェクトのフォルダでの計画「{}」を出している': (w, goal) =>
    showPlan(w, leadPlan({ goal, steps: [leadStep({ title: goal, place: homeId('j1') })] })),
  '同時に実行する作業の数「{}」が、アプリに伝わる': async (_w, n) =>
    await waitFor(() => expect(sent('setSettings')).toMatchObject([{ max: Number(n) }])),
  '計画が「{}」に入れ替わる': (w, goal) => showPlan(w, leadPlan({ id: 'n2', goal })),
  '計画のカードに、手順「{}」と、ワークスペース「{}」がある': async (_w, title, name) =>
    await waitFor(() => {
      const row = [...cardOf('この計画で進めますか？').querySelectorAll('.steps > li')].find((li) =>
        li.textContent.includes(title),
      );
      void expect(row).toHaveTextContent(name);
    }, SLOW),
  '計画の承認が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('approvePlan')).toEqual([{ id: 'n1', places: [], flows: [] }])),
  '計画の承認と、フォルダ「{}」の使用の許可が、アプリに伝わる': async (_w, dir) =>
    await waitFor(() =>
      expect(sent('approvePlan')).toEqual([
        {
          id: 'n1',
          flows: [],
          places: [expect.objectContaining({ dir, prepare: 'npm ci', test: 'npm test' })],
        },
      ]),
    ),
  '手順「{}」だけをワークフローで進める承認が、アプリに伝わる': async (_w, title) => {
    const id = `s${PLAN_TITLES.indexOf(title) + 1}`;
    await waitFor(() =>
      expect(sent('approvePlan')).toEqual([{ id: 'n1', places: [], flows: [id] }]),
    );
  },
  '「{}」が、計画「注文に配送日を足す」への返事として送信される': async (_w, text) =>
    await waitFor(() => expect(sent('say')).toEqual([{ project: 'j1', text, plan: 'n1' }])),
  '計画の中止が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('dropPlan')).toEqual([{ id: 'n1' }])),
  '計画の再開が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('resumePlan')).toEqual([{ id: 'n1' }])),
  'すべての停止が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('stopAll')).toEqual([{ project: 'j1' }])),
  '計画「{}」の、1つ目が終わり、2つ目が実行中': (w, goal) => midway(w, goal),
  '計画「{}」が、「{}」という理由で一時停止している': (w, goal, why) =>
    midway(w, goal, { state: 'paused', pause: { by: 'stop', why } }),
  '入力欄の上に、計画「{}」と「{}」が出る': async (_w, goal, count) =>
    await waitFor(() => {
      void expect(one('.strip')).toHaveTextContent(goal);
      void expect(one('.strip')).toHaveTextContent(count);
    }, SLOW),
  '「{}」の手順を、入力欄の上から開く': async (w, title) => {
    const strip = within(await w.canvas.findByRole('region', { name: '進行中の依頼' }, SLOW));
    await userEvent.click(strip.getByRole('button', { name: new RegExp(`^${title}`) }));
    await waitFor(() => expect(boxOf(title)).toHaveFocus(), SLOW);
  },
  '計画の手順は「{}」': async (_w, states) =>
    await waitFor(() => {
      const marks = [...document.querySelectorAll('.pane [data-step]')].map((e) => e.textContent);
      void expect(marks).toEqual(states.split('、'));
    }, SLOW),
  'メインセッションが、利用者に聞かずに「{}」「{}」「{}」と進めている': (w, ...texts) =>
    w.client.change((v) => ({ ...v, msgs: [...v.msgs, ...texts.map(quietly)] })),
  '作業「{}」で、コマンド「{}」「{}」を許可した間に、「{}」と進んでいる': (
    w,
    title,
    a,
    b,
    text,
  ) => {
    const yes = (command: string, at: string): Message => {
      const line = `作業「${title}」のコマンドを許可しました: ${command}`;
      return said({ who: 'manager', to: 'main', text: line, asked: at, at });
    };
    const now = said({ who: 'manager', to: 'main', text, quiet: true, at: ago(20) });
    w.client.change((v) => ({ ...v, msgs: [...v.msgs, yes(a, ago(30)), now, yes(b, ago(10))] }));
  },
  '会話の出来事は「{}」の1行になる': async (_w, text) =>
    await waitFor(() => {
      const shown = [...log().querySelectorAll('ol > .event')].filter(
        (e) => e.closest('details') === null && e.querySelector('details') === null,
      );
      void expect(shown.map((e) => e.querySelector('.lines')?.textContent)).toEqual([
        expect.stringContaining(text),
      ]);
    }, SLOW),
  'メインセッションが、手順が{}つある計画「{}」を出している': (w, count, goal) => {
    const steps = Array.from({ length: Number(count) }, (_, i) =>
      leadStep({ id: `s${i}`, title: `${i + 1}つ目の手順`, what: 'ファイルを読み、直す。' }),
    );
    addPlan(w, leadPlan({ goal, steps }));
  },
  '「{}」が、会話の見える範囲にある': async (w, name) =>
    await waitFor(() => {
      const b = button(w, name).getBoundingClientRect();
      const box = log().getBoundingClientRect();
      void expect(b.top).toBeGreaterThan(box.top);
      void expect(b.bottom).toBeLessThanOrEqual(box.bottom);
    }, SLOW),
  進行中の依頼の一覧を開く: async (w) =>
    await userEvent.click(
      await w.canvas.findByRole('button', { name: /^進行中の依頼 \d+件$/ }, SLOW),
    ),
  '会話のカードに、「{}」と出ている': async (_w, text) =>
    await isShown(() => one('.talk .turn'), text),
  '会話に、「{}」が増える': async (_w, text) => await isShown(log, text),
  '前に読んでいた所が、見えたままになっている': async () => {
    // 足した分だけ、上に送れるようになる。いちばん上には移らない
    await waitFor(() => expect(log().scrollTop).toBeGreaterThan(100), SLOW);
    await expect(shows(log(), '1つ目の返事です。')).toBe(true);
  },
  '詳細に、「{}」は出ていない': async (_w, text) =>
    await waitFor(() => expect(shows(pane(), text)).toBe(false), SLOW),
  '会話に「{}」は、まだ見えていない': async (_w, text) => {
    const line = [...log().querySelectorAll('details')].find((d) => d.textContent.includes(text));
    await expect(line?.open).toBe(false);
  },
  '計画が終わり、作業「{}」がマージを待っている': (w, title) => {
    addTask(w.client, { title, state: 'ready', led: true, plan: 'n1', check: check() });
    const card = turn({
      id: 'j1-finish-k1',
      kind: 'finish',
      calm: true,
      job: 'k1',
      task: null,
      title: '終わりました。',
      since: ago(30),
    });
    w.client.change((v) => ({
      ...v,
      plans: [leadPlan({ state: 'done' })],
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, finishes: [finishText('k1', '終わりました。')] } : p,
      ),
      turns: [card],
    }));
  },
  '「{}」の変更は、まだマージされていない': (w, place) => {
    w.unmerged = [{ place, base: 'main' }];
  },
  '完了の報告に、「{}」と書いてある': async (_w, texts) => {
    for (const text of each(texts)) await isShown(() => cardOf('終わりました。'), text);
  },
  '依頼のマージ済みが、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('mergedAll')).toEqual([{ project: 'j1', job: 'k1', sure: false }]),
    ),
  '確かめた後の、作業1件のマージ済みが、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('merged').at(-1)).toEqual({ id: 't1', sure: true })),
  '確かめた後のマージ済みが、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('mergedAll').at(-1)).toEqual({ project: 'j1', job: 'k1', sure: true }),
    ),
  'メインセッションに任せた作業「{}」が、結果の確認まで進んでいる': (w, title) =>
    addTask(w.client, { title, state: 'check', led: true, check: check() }),
  確認が必要なカードはない: async () => await expect(cards()).toEqual([]),
  'メインセッションが、依頼「{}」で「{}」を作っている': (w, title, file) => {
    const files = [{ file, add: 3, del: 0, origin: 'kiro' as const, undone: false }];
    const own = { id: 't7', title, own: true, place: null, area: 'f7', state: 'done' as const };
    const made = task({ ...own, check: check({ test: null, log: [], files }) });
    const kept = area({ id: 'f7', place: '', mode: 'plain', dir: project().dir, branch: '' });
    w.client.change((v) => ({ ...v, tasks: [...v.tasks, made], areas: [...v.areas, kept] }));
  },
  // 本物と同じように、成果物の記録には、依頼と同じ題名が付く
  'その依頼で、メインセッションが「{}」を作っている': (w, file) => {
    const files = [{ file, add: 3, del: 0, origin: 'kiro' as const, undone: false }];
    const kept = area({ id: 'f7', place: '', mode: 'plain', dir: project().dir, branch: '' });
    w.client.change((v) => {
      const job = v.projects.find((p) => p.id === 'j1')?.jobs?.at(-1);
      const own = { id: 't7', title: job?.title ?? '', job: job?.id ?? '', own: true };
      const made = task({
        ...own,
        place: null,
        area: 'f7',
        state: 'done',
        check: check({ test: null, log: [], files }),
      });
      return { ...v, tasks: [...v.tasks, made], areas: [...v.areas, kept] };
    });
  },

  // 進み具合の一覧
  '詳細の一覧で「{}」を選ぶ': async (_w, title) => await pickWork(title),
  '詳細の一覧で、完了したものを開いて「{}」を選ぶ': async (_w, title) => {
    const row = await waitFor(() => workRow(title), SLOW);
    await expect(seen(row)).toBe(false);
    await userEvent.click(within(pane()).getByText(/^完了 \d+件$/));
    const box = row.closest('.work-box');
    if (!seen(workRow(title)) && box !== null)
      await userEvent.click(box.querySelector('.work-twist') ?? box);
    await pickWork(title);
  },
  '一覧のまとまりは、上から「{}」になっている': async (_w, names) =>
    await waitFor(() => {
      const heads = [...document.querySelectorAll('.work-group > :is(h3, summary)')];
      void expect(heads.map((e) => e.textContent)).toEqual(each(names));
    }, SLOW),
  '会話の相手は「{}」になっている': async (w, name) => {
    const box = await w.canvas.findByLabelText<HTMLSelectElement>('会話の相手', {}, SLOW);
    await waitFor(() =>
      expect(box.selectedOptions[0]?.textContent).toMatch(new RegExp(`^${name}`)),
    );
  },
  '計画は、まだ承認していない': async () => await expect(sent('approvePlan')).toEqual([]),
  '一覧の「{}」に、「{}」と出ている': async (_w, title, text) =>
    await isShown(() => workRow(title), text),
  '一覧の「{}」に、キーボードの位置がある': async (_w, title) =>
    await waitFor(() => {
      void expect(workRow(title)).toHaveFocus();
      void expect(seen(workRow(title))).toBe(true);
    }, SLOW),
  '一覧の初めの行に、キーボードの位置がある': async () =>
    await waitFor(() => expect(one('.works :is(summary, [data-work])')).toHaveFocus(), SLOW),
  'Shift＋F6を押す': async () => await userEvent.keyboard('{Shift>}{F6}{/Shift}'),
  '下の矢印キーを2回押し、Enterを押す': async () =>
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}'),
  '詳細の依頼「{}」をたたむ': async (_w, title) => {
    await userEvent.click(await waitFor(() => twistOf(title), SLOW));
    await expect(twistOf(title)).toHaveAttribute('aria-expanded', 'false');
  },
  '詳細の依頼「{}」を開く': async (_w, title) => {
    await userEvent.click(await waitFor(() => twistOf(title), SLOW));
    await expect(twistOf(title)).toHaveAttribute('aria-expanded', 'true');
  },
  '詳細の依頼「{}」に、「{}」は出ていない': async (_w, title, text) =>
    await waitFor(() => expect(shows(boxOf(title), text)).toBe(false), SLOW),
  '詳細の依頼「{}」の手順は、どれも「{}」と書いてある': async (_w, title, place) => {
    const tags = [...boxOf(title).querySelectorAll('.tag')].map((e) => e.textContent);
    await expect(tags).toEqual([place, place, place]);
  },
  '依頼の記録がない作業「{}」と「{}」が、完了している': (w, ...titles) => {
    for (const [i, title] of titles.entries())
      addTask(w.client, { id: `old${i}`, job: '昔', title, state: 'done' });
  },
  '停止した作業「{}」、続行できない作業「{}」、マージを待つ作業「{}」、完了した作業「{}」がある': (
    w,
    ...titles
  ) => {
    const states = ['stopped', 'blocked', 'ready', 'done'] as const;
    for (const [i, title] of titles.entries())
      addTask(w.client, { id: `s${i}`, job: '昔', title, state: states[i] ?? 'done' }, i < 2);
  },
  '終わった依頼「{}」に、「{}」という結果がある': (w, title, result) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, jobs: [{ id: 'k3', title, result, over: ago(90) }] } : p,
      ),
    })),
  'ツリーの「{}」は、「{}」と読み上げられる': async (_w, title, text) =>
    await waitFor(() => expect(treeRow(title)).toHaveAccessibleName(`${title} ${text}`), SLOW),
  '左のツリーに、「{}」の行はない': async (w, title) => {
    await expect(w.canvas.queryByRole('treeitem', { name: new RegExp(title) })).toBeNull();
  },
  '詳細の「{}」を押す': async (_w, name) =>
    await userEvent.click(await within(pane()).findByRole('button', { name }, SLOW)),
  '任せ方「{}」が、アプリに伝わる': async (_w, name) =>
    await waitFor(() =>
      expect(sent('setTrust')).toEqual([{ project: 'j1', trust: trustNamed(name) }]),
    ),
  '任せ方は「{}」が選ばれている': async (w, name) =>
    await waitFor(() => expect(w.canvas.getByRole('radio', { name })).toBeChecked(), SLOW),
  '前の版で、1つずつ確認する進め方と、計画の承認を省く設定の両方にしていた': (w) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, pace: 'each' as const, skipPlan: true } : p,
      ),
    })),

  // 自動承認の範囲
  '範囲「{}」を選ぶ': async (w, name) =>
    await userEvent.click(await w.canvas.findByRole('radio', { name }, SLOW)),
  '範囲「{}」が選ばれている': async (w, name) =>
    await waitFor(() => expect(w.canvas.getByRole('radio', { name })).toBeChecked(), SLOW),
  '範囲は、まだアプリに伝わっていない': async () => await expect(sent('setRange')).toEqual([]),
  '「{}」に「{}」がある': async (_w, term, text) => {
    const dialog = await screen.findByRole('dialog');
    const row = within(dialog).getByText(term).closest('div');
    await expect(row).toHaveTextContent(text);
  },
  '範囲「{}」が、確かめた印と一緒に、アプリに伝わる': async (_w, name) => {
    const hit = RANGE_NAMES.find((n) => RANGES[n].name === name) ?? 'known';
    const want = { project: 'j1', range: RANGES[hit].range, rules: [], sure: true };
    await waitFor(() => expect(sent('setRange')).toEqual([want]));
  },
  '「{}」だけを「拒否」にした範囲が、アプリに伝わる': async (_w, name) => {
    const kind = KIND_LIST.find((k) => KINDS[k].name === name) ?? 'delete';
    const range = { ...RANGES.known.range, [kind]: 'deny' as const };
    await waitFor(() =>
      expect(sent('setRange')).toEqual([{ project: 'j1', range, rules: [], sure: false }]),
    );
  },
  '「{}」では、「{}」だけを選べる': async (w, label, names) => {
    const box = await w.canvas.findByLabelText(label);
    const all = within(box)
      .getAllByRole('option')
      .map((o) => o.textContent);
    await expect(all).toEqual(names.split('、'));
  },
  '範囲を「{}」にして、自動承認をオンにしている': async (w, name) => {
    const hit = RANGE_NAMES.find((n) => RANGES[n].name === name) ?? 'known';
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, auto: true, range: RANGES[hit].range } : p,
      ),
    }));
    await open(w, 'ECサイト');
  },

  // 許可のルール
  'アプリ全体に、ルール「許可 コマンド {}」がある': async (w, pattern) => {
    const rule = { ...RESET, id: 'r1', effect: 'allow' as const, match: [pattern] };
    w.client.change((v) => ({ ...v, ruleSet: { rules: [rule], sources: [] } }));
    await openSettings(w, '許可のルール');
  },
  '効果「{}」を選ぶ': async (_w, name) =>
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('radio', { name })),
  'プロジェクト「{}」のルール「拒否 コマンド {}」が、アプリに伝わる': async (_w, _name, pattern) =>
    await waitFor(() =>
      expect(sent('saveRule')).toEqual([
        {
          project: 'j1',
          id: null,
          rule: { capability: 'shell', effect: 'deny', match: [pattern], exclude: [] },
          sure: false,
        },
      ]),
    ),
  'アプリ全体の、確かめたルール「許可 コマンド {}」が、アプリに伝わる': async (_w, pattern) =>
    await waitFor(() =>
      expect(sent('saveRule').at(-1)).toEqual({
        project: null,
        id: null,
        rule: { capability: 'shell', effect: 'allow', match: [pattern], exclude: [] },
        sure: true,
      }),
    ),
  '「{}」とルールの欄に表示される': async (w, text) =>
    await waitFor(
      () => expect(w.canvas.getByRole('region', { name: '許可のルール' })).toHaveTextContent(text),
      SLOW,
    ),
  'permissions.yamlが見つかる': (w) => {
    w.found = { file: YAML, state: 'new', pushes: false };
  },
  '読めないpermissions.yamlが見つかる': (w) => {
    w.found = { file: YAML, state: 'new', pushes: false };
    w.preview = {
      ...w.preview,
      bad: '2番目のルールに、知らない項目「efect」があります',
      rules: [],
    };
  },
  'プッシュを許しているpermissions.yamlが見つかる': (w) => {
    w.found = { file: YAML, state: 'same', pushes: true };
  },
  まだ取り込んでいない: async () => await expect(sent('importRules')).toEqual([]),
  '取り込みが、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('importRules')).toEqual([{ project: null, file: YAML, stamp: 's1' }]),
    ),
  取り込むボタンはない: async () =>
    await expect(
      within(await screen.findByRole('dialog')).queryByRole('button', { name: /取り込む/ }),
    ).toBeNull(),

  // モデルとエフォート
  'モデルの一覧があるプロジェクト「{}」を開いている': async (w, name) => {
    w.client.change((v) => ({ ...v, models: { kiro: MODELS } }));
    await open(w, name);
  },
  'モデルの一覧を読み込めないプロジェクト「{}」を開いている': async (w, name) => {
    w.noModels = 'モデルの一覧を受け取れませんでした';
    await open(w, name);
  },
  '選んだモデル「{}」が一覧にないプロジェクト「{}」を開いている': async (w, model, name) => {
    w.client.change((v) => ({
      ...v,
      models: { kiro: MODELS },
      projects: v.projects.map((p) => ({ ...p, pick: { model, effort: '' } })),
    }));
    await open(w, name);
  },
  '「{}」のエフォート「{}」で動いた作業「{}」がある': (w, name, effort, title) => {
    const model = MODELS.find((m) => m.name === name)?.id ?? '';
    addTask(w.client, { title, state: 'question', used: { model, name, effort } }, true);
  },
  'モデルの一覧があり、アプリ設定を開いている': async (w) => {
    w.client.change((v) => ({ ...v, models: { kiro: MODELS } }));
    await openSettings(w, 'ツールとモデル');
  },
  'モデルの一覧にAutoがなく、アプリ設定を開いている': async (w) => {
    w.client.change((v) => ({ ...v, models: { kiro: MODELS.filter((m) => m.id !== 'auto') } }));
    await openSettings(w, 'ツールとモデル');
  },
  '「{}」に「{}」と出ている': async (w, label, text) =>
    await waitFor(() => expect(w.canvas.getByLabelText(label)).toHaveDisplayValue(text), SLOW),
  '既定として、モデル「{}」とエフォート「{}」が、アプリに伝わる': async (_w, model, effort) =>
    await waitFor(
      () => expect(sent('setStandard').at(-1)).toEqual({ tool: 'kiro', model, effort }),
      SLOW,
    ),
  'Claude Codeの既定として、モデル「{}」とエフォート「{}」が、アプリに伝わる': async (
    _w,
    model,
    effort,
  ) =>
    await waitFor(
      () =>
        expect(sent('setStandard').at(-1)).toEqual({
          tool: 'claude',
          model,
          effort: effort === '指定しない' ? '' : effort,
        }),
      SLOW,
    ),
  'Claude Codeのモデルの一覧がある': (w) =>
    w.client.change((v) => ({
      ...v,
      models: {
        ...v.models,
        claude: [
          { id: 'opus', name: 'Opus', rate: null, levels: ['low', 'medium', 'high'], standard: '' },
          { id: 'haiku', name: 'Haiku', rate: null, levels: [], standard: '' },
        ],
      },
    })),
  '「{}」の選択に、「{}」はない': async (w, label, name) => {
    const box = await w.canvas.findByLabelText(label);
    await expect(within(box).queryByRole('option', { name })).toBeNull();
  },
  'settings.jsonが見つかる': (w) => {
    w.found = { file: JSON_FILE, state: 'new', pushes: false };
    w.preview = {
      ...w.preview,
      file: JSON_FILE,
      unusable: [{ text: 'allow mcp__github__*', why: 'このアプリは、MCPを使いません' }],
    };
  },
  'settings.jsonの取り込みが、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('importRules')).toEqual([{ project: null, file: JSON_FILE, stamp: 's1' }]),
    ),
  '「{}」の選択を「{}」に変える': async (w, label, name) => {
    const box = await w.canvas.findByLabelText(label);
    await waitFor(() => expect(box).toBeEnabled(), SLOW);
    await userEvent.selectOptions(box, name);
  },
  '「{}」は選べない': async (w, label) =>
    await waitFor(() => expect(w.canvas.getByLabelText(label)).toBeDisabled(), SLOW),
  '「{}」を選べるようになる': async (w, label) =>
    await waitFor(() => expect(w.canvas.getByLabelText(label)).toBeEnabled(), SLOW),
  'メインセッションのモデル「{}」とエフォート「」が、アプリに伝わる': async (_w, model) =>
    await told(null, model, ''),
  'メインセッションのモデル「b」とエフォート「low」が、アプリに伝わる': async () =>
    await told(null, 'b', 'low'),
  'ワークスペース「{}」のモデル「{}」とエフォート「」が、アプリに伝わる': async (_w, at, model) =>
    await told(at, model, ''),
  '{}、{}、{}のモデルが、それぞれの欄に並ぶ': async (w, ...names) => {
    for (const name of names) {
      await expect(await w.canvas.findByLabelText(`${name}のモデル`)).toBeVisible();
      await expect(w.canvas.getByLabelText(`${name}のエフォート`)).toBeVisible();
    }
  },

  // セッションへの指示
  '基本の指示を「{}」に書き換えてあり、アプリ設定を開いている': async (w, text) => {
    w.guides.rewrite(text);
    await openSettings(w, 'セッションへの指示');
  },
  '前の版で基本の指示を「{}」に書き換えてあり、アプリ設定を開いている': async (w, text) => {
    w.guides.rewrite(text, true);
    await openSettings(w, 'セッションへの指示');
  },
  '「{}」を開く': async (w, name) => await userEvent.click(await w.canvas.findByText(name)),
  '「{}」は、変更が非推奨の部分にある': async (_w, text) =>
    await expect(partOf(text)).toHaveTextContent('変更は非推奨'),
  '「{}」は、ふつうに変更できる部分にある': async (_w, text) =>
    await expect(partOf(text)).not.toHaveTextContent('変更は非推奨'),

  // アプリが入れる部分
  'アプリ設定の「セッションへの指示」で、アプリが入れる部分を開いている': async (w) =>
    await openFixed(w),
  '役割の説明を「{}」に書き換えてあり、アプリが入れる部分を開いている': async (w, text) => {
    w.guides.rewriteFixed('main-role', text);
    await openFixed(w);
  },
  '前の版で役割の説明を「{}」に書き換えてあり、アプリが入れる部分を開いている': async (w, text) => {
    w.guides.rewriteFixed('main-role', text, true);
    await openFixed(w);
  },
  '変えた時に起こることとして「{}」と表示される': async (_w, text) =>
    await waitFor(() => expect(one('[data-risk]')).toHaveTextContent(text), SLOW),
  'この部分で増えた行として「{}」と表示される': async (w, text) =>
    await expect(await w.canvas.findByRole('list', { name: '増えた行' })).toHaveTextContent(text),
  '書き換える部分を「{}」にする': async (w, name) =>
    await userEvent.selectOptions(await w.canvas.findByLabelText('書き換える部分'), name),
  '「{}」の文「{}」が、アプリに伝わる': async (_w, name, text) =>
    await waitFor(() => expect(sent('setFixed')).toEqual([{ id: fixedId(name), text }])),
  '「{}」を初めの内容に戻すことが、アプリに伝わる': async (_w, name) =>
    await waitFor(() => expect(sent('setFixed')).toEqual([{ id: fixedId(name), text: null }])),
  '「{}」は、書き換えていると分かる': async (w, name) => {
    const select = await w.canvas.findByLabelText('書き換える部分');
    await waitFor(
      () =>
        expect(within(select).getByRole('option', { selected: true })).toHaveTextContent(
          `${name}（書き換えています）`,
        ),
      SLOW,
    );
  },

  // 指示の書き換えの相談
  '案で増える行として「{}」と表示される': async (w, text) => {
    const plan = within(await w.canvas.findByRole('region', { name: 'Kiroの案' }, SLOW));
    await expect(plan.getByRole('list', { name: '増える行' })).toHaveTextContent(text);
  },
  '「{}」の終わりに「{}」と入っている': async (w, label, text) => {
    const field = await w.canvas.findByLabelText<HTMLTextAreaElement>(label);
    await waitFor(() => expect(field.value.endsWith(`\n${text}`)).toBe(true), SLOW);
  },
  '書き換えは、まだアプリに伝わっていない': async () => await expect(sent('setFixed')).toEqual([]),
  'アプリ設定の「セッションへの指示」で、ツールの書き換えの案が読み取れなかった': async (w) => {
    w.client.badAdvice = true;
    await openFixed(w);
    await press(w, 'Kiroに相談して案を作る');
    await userEvent.type(await w.canvas.findByLabelText('どう変えたいか'), '英語で答えさせたい');
    await press(w, '相談する');
  },
  'プロジェクトがない状態で、アプリ設定の「セッションへの指示」のアプリが入れる部分を開いている':
    async (w) => {
      w.client.change((v) => ({
        ...v,
        msgs: [],
        places: [],
        treePlaces: [],
        areas: [],
        projects: [],
      }));
      await openFixed(w);
    },
  'メインセッションの指示として、基本「{}」、追加「短く答える。」が、アプリに伝わる': async (
    _w,
    base,
  ) => await expect(sent('setGuide')).toEqual([{ kind: 'main', base, extra: '短く答える。' }]),
  'メインセッションの指示として、基本「{}」だけが、アプリに伝わる': async (_w, base) =>
    await expect(sent('setGuide')).toEqual([{ kind: 'main', base, extra: '' }]),
  '全文の「{}」を「{}」にする': async (w, label, name) =>
    await userEvent.selectOptions(await w.canvas.findByLabelText(label), name),
  '「{}」の指示を選ぶ': async (w, name) =>
    await userEvent.click(await w.canvas.findByRole('tab', { name })),
  '「{}」は空': async (w, label) =>
    await expect(await w.canvas.findByLabelText(label)).toHaveValue(''),
  '「{}」に、{}文字を貼り付ける': async (w, label, count) => {
    const box = await w.canvas.findByLabelText(label);
    box.focus();
    await userEvent.paste('長'.repeat(Number(count)));
  },
  '「{}」の誤りとして「{}」と分かる': async (w, label, why) => {
    const box = await w.canvas.findByLabelText(label);
    await waitFor(() => expect(box).toHaveAccessibleDescription(new RegExp(why)), SLOW);
    await expect(box).toBeInvalid();
  },

  // インストールと接続
  'アプリ設定の「{}」を開いている': openSettings,
  '設定の項目「{}」を選ぶ': choosePart,
  'キーボードの「→」で、次の設定の項目へ移る': async () => await userEvent.keyboard('{ArrowRight}'),
  '設定には、「{}」の中だけが出ている': async (w, name) =>
    await waitFor(() => {
      // 項目の中にも、切り替えの枠がある（セッションへの指示の、送信する相手）。項目の枠だけを数える
      const shown = w.canvas.getAllByRole('tabpanel').filter((p) => p.matches('.group'));
      void expect(shown).toEqual([w.canvas.getByRole('tabpanel', { name })]);
      void expect(w.canvas.getByRole('tab', { name, selected: true })).toBeVisible();
    }, SLOW),
  'インストールできるブラウザーで、アプリ設定を開いている': async (w) => {
    w.shell.become('ready');
    await openSettings(w, '通知とインストール');
  },
  'アプリを、Linuxで動かしている': (w) => w.client.change((v) => ({ ...v, windows: false })),
  'アプリをLinuxで動かしていて、プロジェクト「{}」を開いている': async (w, name) => {
    w.client.change((v) => ({ ...v, windows: false }));
    await open(w, name);
  },
  '今回だけのアドレスで、アプリ設定を開いている': async (w) => {
    w.client.change((v) => ({ ...v, temporary: true }));
    await openSettings(w, '通知とインストール');
  },
  'ブラウザーのインストールの確認が、1回だけ開く': async (w) =>
    await waitFor(() => expect(w.shell.installs).toBe(1)),
  '前に起動した時の鍵のまま、画面を開いている': async (w) => {
    await w.canvas.findByRole('button', { name: 'アプリ設定' });
    w.client.refusal = 401;
    w.shell.onTaken = () => {
      w.client.refusal = null;
    };
    w.client.change((v) => v);
  },
  '正しいURLを貼り付けて、「{}」を押す': async (w, name) => {
    const box = await w.canvas.findByLabelText('コンソールウィンドウに表示されたURL');
    await userEvent.clear(box);
    await userEvent.type(box, `${ORIGIN}/#k=${GOOD_KEY}`);
    await press(w, name);
  },
  '別の画面が、新しい鍵を受け取る': (w) => {
    w.client.refusal = null;
    w.shell.newKey();
  },
  '「{}」のページが使える': async (w, name) => {
    await waitFor(() => expect(document.querySelector('.lost')).toBeNull(), SLOW);
    await press(w, name);
    await expect(button(w, name)).toHaveAttribute('aria-current', 'page');
  },
  アプリが新しい版に入れ替わる: (w) => {
    w.client.refusal = 426;
    w.client.change((v) => v);
  },
  画面が読み込み直される: async (w) => await expect(w.shell.reloads).toBe(1),
  'インストールしたウィンドウを開いたまま、タブでもアプリを開いている': (w) => w.shell.openWindow(),
  タブが閉じられる: async (w) => await expect(w.shell.closes).toBe(1),
  '「{}」のボタンがある': async (w, name) =>
    await expect(await w.canvas.findByRole('button', { name })).toBeVisible(),
  '「{}」のボタンはない': async (w, name) =>
    await waitFor(() => expect(w.canvas.queryByRole('button', { name })).toBeNull(), SLOW),

  // デスクトップ通知
  'ブラウザーに、通知の許可をまだ求めていない': async (w) => await expect(w.browser.asked).toBe(0),
  'ブラウザーに、通知の許可を1回だけ求めている': async (w) =>
    await waitFor(() => expect(w.browser.asked).toBe(1)),
  'ブラウザーで通知がブロックされていて、アプリ設定を開いている': async (w) => {
    w.browser.permission = 'denied';
    w.window.move(true);
    await openSettings(w, '通知とインストール');
  },
  '通知がオンで、プロジェクト「{}」を開いている': async (w, name) => {
    notifying(w);
    await open(w, name);
  },
  '通知がオンで、アプリ設定を開いている': async (w) => {
    notifying(w);
    await openSettings(w, '通知とインストール');
  },
  'もう1つのタブでも、同じアプリを開いている': async (w) => {
    const other = w.browser.window();
    other.front = false;
    const notifier = other.notifier();
    let before = await w.client.view('');
    void (async () => {
      const next = await w.client.view('', before.rev);
      await notifier.announce(newNotices(seenIn(before), next));
      before = next;
    })();
  },
  '利用者が、ほかのウィンドウへ移る': (w) => w.window.move(false),
  '見ていない会話に、コマンド「{}」の許可が届く': (w, command) => newAsk(w, command),
  '「調べもの」の依頼が完了する': finishOther,
  '作業「{}」が、報告まで終わる': async (w, title) => {
    // 実行中の様子が、画面に届いてから終わる
    await waitFor(() => expect(document.body.textContent).toContain(title), SLOW);
    w.client.change((v) => ({
      ...v,
      tasks: v.tasks.map((t) => (t.title === title ? { ...t, state: 'done' as const } : t)),
      tree: v.tree.map((t) => (t.title === title ? { ...t, state: 'done' as const } : t)),
    }));
  },
  '作業「{}」が、「{}」という理由で停止する': (w, title, why) => stopped(w, 't2', title, why),
  '3つの作業が、同時に止まる': (w) => {
    for (const n of [1, 2, 3]) stopped(w, `t${n}`, `${n}つ目の作業`, '途中で終了しました');
  },
  'アプリの終了で、作業が止まる': (w) => {
    w.client.change((v) => ({ ...v, closing: true }));
    stopped(w, 't1', '一覧を直す', 'アプリを終了しました');
  },
  'その許可に、ほかの画面で答える': (w) => w.client.change((v) => ({ ...v, asks: [], turns: [] })),
  その通知を押す: (w) => w.window.press(last(w)),
  '「{}」にチェックを入れる': async (w, name) => {
    await userEvent.click(await w.canvas.findByRole('checkbox', { name }));
  },
  '通知「{}」が届く': async (w, title) =>
    await waitFor(() => expect(last(w).title).toBe(title), SLOW),
  '通知の文は「{}」だけ': async (w, text) => {
    const { title, body } = last(w);
    await expect({ title, body }).toEqual({ title: '許可待ち', body: text });
  },
  '通知の文に、作業の名前もある': async (w) =>
    await expect(last(w).body).toBe('ECサイト: 注文APIに配送日を足す'),
  '届いた通知は、全部で1つだけ': async (w) => {
    await aWhile();
    await expect(w.browser.arrived).toHaveLength(1);
  },
  通知は届かない: async (w) => {
    await aWhile();
    await expect(w.browser.arrived).toEqual([]);
  },
  出ている通知はない: async (w) => await waitFor(() => expect(w.browser.out).toEqual([]), SLOW),

  // 開く
  'プロジェクト「{}」を開いている': async (w, name) => await open(w, name),
  '自動承認がオンのプロジェクト「{}」を開いている': async (w, name) => {
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.name === name ? { ...p, auto: true } : p)),
    }));
    await open(w, name);
  },
  '計画も任せているプロジェクト「{}」を開いている': async (w, name) => {
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.name === name ? { ...p, skipPlan: true } : p)),
    }));
    await open(w, name);
  },
  '自動承認を残す設定「{}」が、アプリに伝わる': async (_w, on) =>
    await waitFor(() =>
      expect(sent('setAutoKeep')).toEqual([{ project: 'j1', on: on === 'オン' }]),
    ),
  '「{}」のスイッチに、キーボードの位置がある': async (w, name) =>
    await waitFor(
      () => expect(w.canvas.getByRole('switch', { name: new RegExp(`^${name}`) })).toHaveFocus(),
      SLOW,
    ),
  '「{}」のスイッチは、もう出ていない': async (w, name) =>
    await waitFor(() => expect(w.canvas.queryByRole('switch', { name })).toBeNull()),
  '送信キーを「Ctrl＋Enter」にして、プロジェクト「{}」を開いている': async (w, name) => {
    w.client.change((v) => ({ ...v, settings: { ...v.settings, sendKey: 'ctrl-enter' } }));
    await open(w, name);
  },
  まだ何も依頼していないアプリを開いている: (w) => {
    w.client.change((v) => ({
      ...v,
      msgs: [],
      places: [],
      treePlaces: [],
      projects: [project({ name: 'マイプロジェクト', started: false, jobs: [] })],
    }));
  },
  'まだ何も依頼していない「{}」の会話を開いている': async (w, name) => {
    w.client.change((v) => ({
      ...v,
      msgs: [],
      places: [],
      treePlaces: [],
      projects: [project({ name, started: false, jobs: [] })],
    }));
    await open(w, name);
  },
  プロジェクトが1つもないアプリを開いている: (w) => {
    w.client.change((v) => ({
      ...v,
      msgs: [],
      places: [],
      treePlaces: [],
      areas: [],
      projects: [],
    }));
  },
  '練習モードのアプリで、プロジェクト「{}」を開いている': async (w, name) => {
    w.client.change((v) => ({
      ...v,
      practice: true,
      msgs: [],
      examples: ['注文に配送日を足してください。', 'メモをまとめてください。'],
      projects: v.projects.map((p) => ({ ...p, started: false })),
    }));
    await open(w, name);
  },
  '「ECサイト」と「調べもの」に、確認が必要なものが1つずつある': (w) => {
    addTask(w.client, { ...proposal({ title: '一覧を直す' }), state: 'stopped' }, true);
    const text = 'どこまで調べますか？';
    const other = { project: 'j2', projectName: '調べもの', task: null, title: text };
    const card = turn({ id: 'j2-question-q2', kind: 'question', job: 'k2', ...other });
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j2'
          ? {
              ...p,
              jobs: [{ id: 'k2', title: '在庫を調べる' }],
              question: askedIn('q2', 'k2', text),
            }
          : p,
      ),
      turns: [...v.turns, card],
    }));
  },
  '「ECサイト」の依頼「{}」が進み、「調べもの」の依頼「{}」が、見ていない間に終わっている': (
    w,
    now,
    over,
  ) => {
    finishOther(w);
    w.client.change((v) => ({
      ...v,
      requests: [
        requestItem({ title: now, steps: { all: 3, over: 1 }, doing: ['注文APIに配送日を足す'] }),
        requestItem({
          id: 'k2',
          project: 'j2',
          projectName: '調べもの',
          title: over,
          state: 'done',
          report: 'j2-finish-k2',
          result: '調べ終わりました。',
        }),
      ],
    }));
  },
  '「ECサイト」の依頼「{}」で、確認を待っている': (w, title) => {
    addTask(w.client, { ...proposal({ title: '一覧を直す' }), state: 'stopped' }, true);
    w.client.change((v) => ({
      ...v,
      turns: v.turns.map((t) => ({ ...t, job: 'k1' })),
      requests: [requestItem({ title, state: 'you' })],
    }));
  },
  'ホームの一覧「{}」に、「{}」と出ている': async (w, name, texts) => {
    const list = await w.canvas.findByRole('region', { name }, SLOW);
    for (const text of each(texts)) await isShown(() => list, text);
  },
  'ホームの一覧「{}」で、「{}」を選ぶ': async (w, name, title) => {
    const list = within(await w.canvas.findByRole('region', { name }, SLOW));
    await userEvent.click(await list.findByRole('button', { name: new RegExp(title) }));
  },
  'ツリーも会話も詳細も長いプロジェクト「{}」を開いている': async (w, name) => {
    longView(w);
    await open(w, name);
    if (window.innerWidth < 1100) return;
    await pickWork('1つ目の作業');
    const right = within(pane());
    await right.findByRole('heading', { name: '1つ目の作業' });
    for (const d of pane().querySelectorAll('details')) d.open = true;
    await waitFor(() => expect(right.getAllByRole('table')).toHaveLength(3), SLOW);
  },

  // 構成と手順
  '構成の図の「{}」に、「{}」と出ている': async (w, name, text) =>
    await waitFor(() => {
      const box = w.canvas.getByRole('figure', { name: '構成の図' });
      const part = box.querySelector(`[data-box="${name}"]`);
      if (part === null) throw new Error(`図に「${name}」がありません`);
      void expect(shows(part, text)).toBe(true);
    }, SLOW),
  '構成の図の「{}」に、「{}」とは出ていない': async (w, name, text) => {
    const box = await w.canvas.findByRole('figure', { name: '構成の図' }, SLOW);
    const part = box.querySelector(`[data-box="${name}"]`);
    if (part === null) throw new Error(`図に「${name}」がありません`);
    await expect(shows(part, text)).toBe(false);
  },
  '窓の構成の図に、「{}」と出ている': async (w, text) =>
    await waitFor(() => {
      const dialog = within(w.canvas.getByRole('dialog'));
      void expect(shows(dialog.getByRole('figure', { name: '構成の図' }), text)).toBe(true);
    }, SLOW),
  '構成の図で「{}」を選ぶ': async (w, name) => {
    const box = within(await w.canvas.findByRole('figure', { name: '構成の図' }));
    await userEvent.click(box.getByRole('button', { name: new RegExp(`^${name}`) }));
  },
  'ツリーの「{}」の下に、「{}」が並ぶ': async (w, parent, names) =>
    await waitFor(() => {
      const rows = w.canvas.getAllByRole('treeitem');
      const at = rows.findIndex((r) => titleOf(r) === parent);
      const top = rows[at];
      if (top === undefined) throw new Error(`「${parent}」の行がありません`);
      const after = rows.slice(at + 1);
      const end = after.findIndex((r) => levelOf(r) <= levelOf(top));
      const inside = end === -1 ? after : after.slice(0, end);
      const direct = inside.filter((r) => levelOf(r) === levelOf(top) + 1);
      void expect(direct.map((r) => titleOf(r))).toEqual(names.split('、'));
    }, SLOW),
  '依頼「{}」の作業が、「backend」と「打ち合わせメモ」に1つずつある': (w) => {
    addTask(w.client, { title: '注文APIに配送日を足す' });
    addTask(w.client, { id: 't2', place: 'l2', title: 'メモに決まったことを書く' });
  },
  '詳細の依頼「{}」に、2つの作業が並ぶ': async (_w, title) =>
    await waitFor(() => {
      const group = within(within(pane()).getByRole('region', { name: title }));
      const rows = group.getAllByRole('button').filter((b) => b.matches('.item.work'));
      void expect(rows.map((b) => b.textContent)).toEqual([
        expect.stringContaining('打ち合わせメモ'),
        expect.stringContaining('backend'),
      ]);
    }, SLOW),
  '「{}」のフォルダが、見つからなくなっている': (w, name) =>
    w.client.change((v) => ({
      ...v,
      places: v.places.map((p) =>
        p.name === name ? { ...p, disk: { found: false, kiro: false, claude: false } } : p,
      ),
    })),
  'プロジェクトのフォルダが、見つからなくなっている': (w) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, disk: { found: false, kiro: false, claude: false } } : p,
      ),
    })),
  '見つからないフォルダとして、「{}」と出ている': async (w, text) =>
    await waitFor(() => {
      const band = w.canvas.getByRole('region', { name: '見つからないフォルダ' });
      void expect(shows(band, text)).toBe(true);
    }, SLOW),
  '見つからないフォルダは、もう出ていない': async (w) =>
    await waitFor(
      () => expect(w.canvas.queryByRole('region', { name: '見つからないフォルダ' })).toBeNull(),
      SLOW,
    ),
  '選んだ場所は、記録と合わない': (w) => {
    w.move = {
      ...w.move,
      match: 'differs',
      notes: ['1つも見つかりません。'],
      along: [{ name: 'api', dir: String.raw`D:\other\api`, found: false }],
      stays: [],
    };
  },
  '付け直した後の図に、「{}」と出ている': async (w, text) =>
    await waitFor(() => {
      const map = w.canvas.getByRole('figure', { name: '付け直した後のフォルダ' });
      void expect(shows(map, text)).toBe(true);
    }, SLOW),
  'プロジェクトのフォルダを「{}」に付け直すことが、アプリに伝わる': async (_w, dir) =>
    await waitFor(() =>
      expect(sent('relink')).toEqual([{ project: 'j1', place: null, dir, sure: false }]),
    ),
  '別のフォルダと分かった上で「{}」に付け直すことが、アプリに伝わる': async (_w, dir) =>
    await waitFor(() =>
      expect(sent('relink')).toEqual([{ project: 'j1', place: null, dir, sure: true }]),
    ),
  'ワークスペース「{}」を「{}」に付け直すことが、アプリに伝わる': async (_w, _name, dir) =>
    await waitFor(() =>
      expect(sent('relink')).toEqual([{ project: 'j1', place: 'l1', dir, sure: false }]),
    ),
  'ワークスペースが{}個ある': (w, count) => {
    const places = Array.from({ length: Number(count) }, (_, i) =>
      place({ id: `l${i + 1}`, name: `service-${i + 1}`, dir: `C:\\work\\service-${i + 1}` }),
    );
    w.client.change((v) => ({ ...v, places, treePlaces: places }));
  },
  '終わった手順は「{}」': async (_w, name) =>
    await waitFor(() => expect(stepNames('done')).toEqual([name]), SLOW),
  '次にする手順は「{}」': async (_w, name) =>
    await waitFor(() => expect(stepNames('now')).toEqual([name]), SLOW),
  '作業「{}」が、実行中になる': (w, title) => addTask(w.client, { title }),
  '「{}」のページにいる': async (w, name) =>
    await waitFor(() => expect(button(w, name)).toHaveAttribute('aria-current', 'page'), SLOW),
  手順は出ていない: async () =>
    await waitFor(() => expect(document.querySelector('.setup')).toBeNull(), SLOW),
  'ホームの「{}」に、「{}」と出ている': async (w, name, text) => {
    const list = within(await w.canvas.findByRole('region', { name: 'プロジェクト' }));
    const row = list.getByRole('button', { name: new RegExp(`^${name}`) });
    await expect(row).toHaveTextContent(text);
  },

  // 自動承認の相談
  'プロジェクト「{}」の設定で、ツールの案を見ている': async (w, name) => {
    await openProject(w, name);
    await consult(w);
  },
  'プロジェクト「{}」の設定で、ツールの案が読み取れなかった': async (w, name) => {
    w.client.badAdvice = true;
    await openProject(w, name);
    await consult(w);
  },
  '案の「{}」は「{}」と表示される': async (_w, kind, shift) =>
    await waitFor(() => expect(adviceRow(kind)).toHaveTextContent(shift), SLOW),
  '例の「{}」は「{}」と表示される': async (w, command, effect) => {
    const all = await w.canvas.findByRole('list', { name: 'どう動くかの例' }, SLOW);
    await expect(within(all).getByText(command).closest('li')).toHaveTextContent(effect);
  },
  '「この案を使う」を押すまで、範囲は伝わらない': async () =>
    await expect(sent('setRange')).toEqual([]),
  '案の範囲とルールが、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('setRange')).toEqual([{ project: 'j1', ...ADVICE, sure: true }]),
    ),
  '案の「{}」を「{}」に変える': async (_w, kind, effect) =>
    await userEvent.selectOptions(within(adviceRow(kind)).getByRole('combobox'), effect),
  '案のルール「{}」を外す': async (w, rule) => await press(w, `外す: ${rule}`),
  '「{}」を「拒否」に直し、ルールのない案が、アプリに伝わる': async (_w, name) => {
    const kind = KIND_LIST.find((k) => KINDS[k].name === name) ?? 'push';
    const range = { ...ADVICE.range, [kind]: 'deny' as const };
    await waitFor(() =>
      expect(sent('setRange')).toEqual([{ project: 'j1', range, rules: [], sure: true }]),
    );
  },

  '「{}」を「拒否」に直した案が、続きの相談と一緒に伝わる': async (_w, name) => {
    const kind = KIND_LIST.find((k) => KINDS[k].name === name) ?? 'push';
    const range = { ...ADVICE.range, [kind]: 'deny' as const };
    await waitFor(() =>
      expect(sent('askAdvice').at(-1)).toMatchObject({ plan: { range, rules: ADVICE.rules } }),
    );
  },

  // 設定の分け方
  '設定の項目は「{}」になる': async (w, names) => {
    const tabs = within(await w.canvas.findByRole('tablist', { name: '設定の項目' }));
    await expect(tabs.getAllByRole('tab').map((t) => t.textContent)).toEqual(names.split('、'));
  },
  '「{}」の欄に、「{}」と出ている': async (w, name, text) =>
    await expect(await w.canvas.findByRole('region', { name })).toHaveTextContent(text),
  '「{}」の欄に、「{}」とは出ていない': async (w, name, text) =>
    await expect(await w.canvas.findByRole('region', { name })).not.toHaveTextContent(text),
  'ワークスペース「{}」の使用許可の取り消しが、アプリに伝わる': async (_w, id) =>
    await waitFor(() => expect(sent('removePlace')).toEqual([{ id }])),
  '許可の履歴に、表示していない古い記録が{}件ある': (w, count) =>
    w.client.change((v) => ({ ...v, permsLeft: Number(count) })),

  // 確認のカードからのルール
  'コマンド「{}」の確認が、会話に出ている': async (w, command) => {
    addTask(w.client, { asking: true });
    const wider = `${command.split(' ').slice(0, 2).join(' ')} *`;
    const learn = { parts: [{ exact: command, wider }], whole: false, bar: '' };
    addAsk(w.client, ask({ command, title: command, at: ago(12), learn }));
    await waitFor(() => cardOf(command));
  },
  '「{}」に印を付ける': async (w, name) =>
    await userEvent.click(await w.canvas.findByRole('checkbox', { name })),
  '「{}」の欄に「{}」と入っている': async (w, label, text) =>
    await expect(await w.canvas.findByLabelText(label)).toHaveValue(text),
  '「{}」の欄を「{}」に書き直す': async (w, label, text) => {
    const box = await w.canvas.findByLabelText(label);
    await userEvent.clear(box);
    await userEvent.type(box, text);
  },
  '「{}」も確認しなくなると表示される': async (_w, command) => {
    await isShown(() => document.body, 'ほかに、確認しなくなるコマンドの例');
    await isShown(() => document.body, command);
  },
  '書き方「{}」を、このプロジェクトのルールにして許可したことが、アプリに伝わる': async (
    _w,
    pattern,
  ) => {
    const learn = { patterns: [pattern], app: false, sure: false };
    await waitFor(() => expect(sent('permit')).toEqual([{ id: 'a1', yes: true, learn }]), SLOW);
  },
  '書き方「{}」を、確かめた印と一緒に、ルールにして許可したことが、アプリに伝わる': async (
    _w,
    pattern,
  ) => {
    const learn = { patterns: [pattern], app: false, sure: true };
    await waitFor(() => expect(sent('permit')).toEqual([{ id: 'a1', yes: true, learn }]), SLOW);
  },

  // 前提になる作業と確認
  '作業「{}」で、コマンド「{}」の許可が待っている': (w, title, command) => {
    addTask(w.client, { title, asking: true });
    addAsk(w.client, ask({ command, title: command, at: ago(12) }));
  },
  'コマンド「{}」の許可が待っている': async (w, command) => {
    addTask(w.client, { asking: true });
    addAsk(w.client, ask({ command, title: command, at: ago(12) }));
    await waitFor(() => cardOf(command));
  },
  'コマンド「{}」の許可も待っている': async (w, command) => {
    addAsk(w.client, ask({ id: 'a2', command, title: command, at: ago(6) }));
    await waitFor(() => cardOf(command));
  },
  'コマンド「{}」の許可に、ほかの画面で答えた直後に、残った「{}」を押す': async (
    w,
    command,
    name,
  ) => {
    // どちらのカードも、出てから時間がたち、押せるようになっている
    await waitFor(() => {
      const all = w.canvas.getAllByRole('button', { name });
      void expect(all).toHaveLength(2);
      for (const b of all) void expect(b).toBeEnabled();
    }, SLOW);
    w.client.change((v) => {
      const gone = v.asks.find((a) => a.command === command)?.id;
      return {
        ...v,
        asks: v.asks.filter((a) => a.id !== gone),
        turns: v.turns.filter((t) => t.id !== gone),
      };
    });
    const left = await waitFor(() => {
      const all = w.canvas.getAllByRole('button', { name });
      if (all.length !== 1) throw new Error('上のカードが、まだ消えていません');
      return all[0];
    }, SLOW);
    await expect(left).toBeDisabled();
    if (left !== undefined) await userEvent.click(left, { pointerEventsCheck: 0 });
  },
  'コマンド「{}」の許可が届く': async (w, command) => {
    newAsk(w, command);
    await waitFor(() => cardOf(command));
  },
  '答えると、すぐに次のコマンド「{}」の許可が届く': (w, command) => {
    w.client.next = ask({ id: 'a2', command, title: command, at: now() });
  },
  '作業「{}」の開始の提案が待っている': (w, title) => addTask(w.client, proposal({ title }), true),
  '初めて使うフォルダでの、作業「{}」の開始の提案が待っている': (w, title) =>
    addTask(w.client, proposal({ title, place: null, look: look() }), true),
  '作業「{}」が、「{}」と質問している': (w, title, question) => {
    const report = { ...done, status: 'question' as const, question };
    const options = ['2026-12-27', '12月27日'];
    addTask(w.client, { title, state: 'question', report: { ...report, options } }, true);
  },
  'メインセッションが、作業「{}」への回答に「{}」と提案する': (w, title, text) =>
    w.client.change((v) => ({
      ...v,
      tasks: v.tasks.map((t) => (t.title === title ? { ...t, proposal: text } : t)),
    })),
  '前の日に、メインセッションが「{}」と話している': (w, text) => {
    const m = said({ text, at: ago(48 * 3600) });
    w.client.change((v) => ({ ...v, msgs: [m, ...v.msgs] }));
  },
  '会話が長すぎて、古い{}件を省略している': (w, count) => {
    const n = Number(count);
    w.client.before = talk(n, 9000).map((m, i) => ({
      ...m,
      id: `old${i}`,
      text: `省略されていた${m.text}`,
    }));
    w.client.change((v) => ({ ...v, msgs: talk(60), older: n }));
  },
  'プロジェクトが{}個ある': (w, count) =>
    w.client.change((v) => ({
      ...v,
      projects: [
        ...v.projects.slice(0, 1),
        ...Array.from({ length: Number(count) - 1 }, (_, i) =>
          project({ id: `p${i + 2}`, name: `プロジェクト${i + 2}`, jobs: [] }),
        ),
      ],
    })),
  '作業「{}」の結果が、注意点「{}」付きで待っている': (w, title, note) =>
    addTask(
      w.client,
      {
        title,
        state: 'check',
        report: { ...done, options: [] },
        check: check({ notes: [note] }),
      },
      true,
    ),
  'Gitのないワークスペースの作業「{}」が、「{}」を変えて、結果の確認を待っている': (
    w,
    title,
    names,
  ) => {
    const files = each(names).map((file) => ({
      file,
      add: 2,
      del: 0,
      origin: 'kiro' as const,
      undone: false,
    }));
    w.client.change((v) => ({ ...v, areas: [...v.areas, plainArea({ id: 'f2' })] }));
    addTask(
      w.client,
      {
        id: 't2',
        place: 'l2',
        area: 'f2',
        title,
        state: 'check',
        report: { ...done, options: [] },
        check: check({ test: null, log: [], files }),
      },
      true,
    );
  },
  'そのうち「{}」は、元に戻してある': (w, file) =>
    w.client.change((v) => ({
      ...v,
      tasks: v.tasks.map((t) =>
        t.check === null
          ? t
          : {
              ...t,
              check: {
                ...t.check,
                files: t.check.files.map((f) => (f.file === file ? { ...f, undone: true } : f)),
              },
            },
      ),
    })),
  '作業「{}」の共通仕様が、承認を待っている': (w, title) =>
    addTask(
      w.client,
      {
        title,
        kind: 'agree',
        state: 'agree',
        report: { ...done, options: [] },
        check: check(),
      },
      true,
    ),
  '作業「{}」のワークフローの計画が、承認を待っている': (w, title) => {
    const report = { ...done, status: 'plan' as const, summary: '3段で進めます。', plan: PLAN };
    const flow = { approved: false, run: null };
    addTask(w.client, { title, state: 'plan', report: { ...report, options: [] }, flow }, true);
  },
  '作業「{}」のワークフローが、2つ目の段で「{}」を実行している': (w, title, command) =>
    addTask(w.client, flowTask(title, { command })),
  '作業「{}」の計画を承認し、ワークフローの始まりを待っている': (w, title) => {
    const report = { ...done, status: 'plan' as const, options: [], plan: PLAN };
    addTask(w.client, { title, report, flow: { approved: true, run: null } });
  },
  '作業「{}」のワークフローの2つ目の段が、許可を待っている': (w, title) => {
    addTask(w.client, { ...flowTask(title, { asking: true }), asking: true });
    addAsk(w.client, ask({ actor: 't1' }));
  },
  '作業「{}」のワークフローの2つ目の段が、「{}」と質問して止まっている': (w, title, question) => {
    const report = { ...done, status: 'question' as const, options: [], question };
    const o = flowTask(title, { state: 'paused', states: ['completed', 'paused'], question });
    addTask(w.client, { ...o, state: 'question', report }, true);
  },
  '作業「{}」のワークフローで、段取りの段が済み、計画の1つ目の段が動いている': (w, title) =>
    addTask(w.client, flowTask(title, { states: ['running'], lead: true })),
  '作業「{}」のワークフローで、「{}」と「{}」が並べて進んでいる': (w, title) =>
    addTask(w.client, flowTask(title, { states: ['completed', 'running', 'running'], side: true })),
  '作業「{}」のワークフローが、2つ目の段で3分黙っていて、様子を聞くと「{}」と答えている': (
    w,
    title,
  ) => addTask(w.client, flowTask(title, { heard: 180, answer: 'running' })),
  '作業「{}」のワークフローで、「{}」は進み、並べて進む「{}」は3分黙っている': (
    w,
    title,
    _one,
    two,
  ) => {
    addTask(w.client, flowTask(title, { states: ['completed', 'running', 'running'], side: true }));
    talkTo(w, (talk) => ({
      ...talk,
      steps: talk.steps.map((s) => (s.title === two ? { ...s, heard: ago(180) } : s)),
    }));
  },
  '作業「{}」のワークフローが、2つ目の段で3分黙っていて、様子を聞いても答えない': (w, title) =>
    addTask(w.client, flowTask(title, { heard: 180, answer: null })),
  '作業「{}」のワークフローが、すべて終わっている': (w, title) =>
    addTask(w.client, {
      ...flowTask(title, { state: 'completed', states: ALL_DONE }),
      state: 'done',
      talk: null,
    }),
  '作業「{}」のワークフローを、2つ目の段の途中で停止している': (w, title) => {
    const o = { ...flowTask(title, { state: 'aborted' }), state: 'stopped' as const, talk: null };
    addTask(w.client, { ...o, why: '停止しました' }, true);
  },
  '作業「{}」に、2.29の版で終わったワークフローの記録がある': (w, title) => {
    const o = flowTask(title, { state: 'completed', states: ALL_DONE });
    const run = o.flow?.run ?? null;
    if (run === null) throw new Error('ワークフローがありません');
    const steps = run.steps.map((s) => ({
      id: s.id,
      title: s.title,
      agent: s.agent,
      state: s.state,
    }));
    const flow = { approved: false, run: { ...run, steps } };
    addTask(w.client, { ...o, state: 'done', talk: null, flow });
  },
  '作業「{}」が、「{}」という理由で停止している': (w, title, why) =>
    addTask(w.client, { title, state: 'stopped', why }, true),
  '作業「{}」が実行中': (w, title) =>
    addTask(w.client, {
      title,
      act: {
        live: '',
        tools: [{ id: 'c1', title: 'node test.mjs', status: 'in_progress' }],
        quiet: 0,
        use: null,
        stepUses: [],
      },
      talk: talkOf('', {
        pos: 0,
        tool: { id: 'c1', title: 'node test.mjs', status: 'in_progress' },
      }),
    }),
  '作業「{}」が、返事「{}」、操作「{}」、返事「{}」と進んでいる': (w, title, a, command, b) =>
    addTask(w.client, {
      title,
      talk: talkOf(`${a}${b}\n\n\`\`\`report\n{ "v": 1, "key": "k`, {
        pos: a.length,
        tool: { id: 'c1', title: command, status: 'in_progress' },
      }),
    }),
  '作業「{}」も、返事「{}」と進んでいる': (w, title, text) =>
    addTask(w.client, { id: 't2', title, talk: talkOf(text) }),
  '作業「{}」の古い返事「{}」が、画面に届いていない': (w, _title, text) => {
    w.client.before = [said({ id: 'w0', who: 't1', to: 'manager', text, at: ago(5000) })];
    w.client.change((v) => ({ ...v, cut: { ...v.cut, tasks: ['t1'] } }));
  },
  '作業「{}」に、まだ読まれていない指示「{}」がある': (w, _title, text) => {
    ordered(w, text, 'sent');
  },
  '作業「{}」のツールが、途中の指示を受け取れない': (w, title) =>
    addTask(w.client, { title, talk: { ...talkOf('読んでいます。'), steers: false } }),
  '作業「{}」のワークフローで、段「{}」が、返事「{}」と進んでいる': (w, title, name, text) => {
    const { marks } = talkOf('');
    const step = { id: 's2', title: name, state: 'running' as const, text, marks };
    addTask(w.client, { title, talk: { ...talkOf(''), canCut: false, steps: [step] } });
  },
  '段「{}」が終わり、段「{}」が始まる': async (w, over, next) => {
    await waitFor(() => expect(pane()).toHaveTextContent(over), SLOW);
    talkTo(w, (talk) => ({
      ...talk,
      steps: [
        ...talk.steps.map((s) => ({ ...s, state: 'completed' as const })),
        { id: 's3', title: next, state: 'running', text: '', marks: [] },
      ],
    }));
  },
  '作業「{}」が、長い返事を書いている': (w, title) =>
    addTask(w.client, { title, talk: talkOf(lines(Array(300).fill('続きです。').join('／'))) }),
  '作業「{}」の返事が「{}」まで進む': (w, _title, text) =>
    talkTo(w, (talk) => ({ ...talk, text: `${talk.text.split('```')[0]}\n\n${text}` })),
  '送った指示「{}」を、ツールが受け取る': (w, text) => ordered(w, text, 'sent'),
  '送った指示「{}」を、ツールが読む': (w, text) =>
    w.client.change((v) => ({
      ...v,
      msgs: v.msgs.map((m) => (m.text === text ? { ...m, way: 'steer', got: now() } : m)),
    })),
  '作業「{}」が実行中で、ツールの返事「{}」と、許可したコマンド「{}」がある': (
    w,
    title,
    text,
    what,
  ) => {
    addTask(w.client, { title });
    const perm = { id: 'p1', project: 'j1', actor: 't1', what, files: [], yes: true, by: 'あなた' };
    w.client.change((v) => ({
      ...v,
      msgs: [...v.msgs, said({ who: 't1', to: 'manager', text: lines(text) })],
      perms: [{ ...perm, at: now() }],
    }));
  },
  '調査「{}」が、「{}」という結果で完了している': (w, title, result) =>
    addTask(w.client, {
      title,
      kind: 'research',
      state: 'done',
      area: null,
      result: lines(result),
    }),
  '会話に、作業「{}」が終わったという知らせがある': (w, title) => {
    addTask(w.client, { title, state: 'done' });
    const text = `作業「${title}」の変更とテストを検査しました。`;
    const m = said({ who: 'manager', to: 'main', text, task: 't1' });
    w.client.change((v) => ({ ...v, msgs: [...v.msgs, m] }));
  },
  'メインセッションが、「{}」と質問している': (w, text) => {
    const card = turn({
      id: 'j1-question-q1',
      kind: 'question',
      job: 'k1',
      task: null,
      title: text,
      since: ago(30),
    });
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1'
          ? { ...p, question: { id: 'q1', job: 'k1', text, options: ['API', '画面'] } }
          : p,
      ),
      turns: [card],
    }));
  },
  'メインセッションが、依頼が完了したと報告している': (w) => {
    const card = turn({
      id: 'j1-finish-k1',
      kind: 'finish',
      calm: true,
      job: 'k1',
      task: null,
      title: '終わりました。',
      since: ago(30),
    });
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, finishes: [finishText('k1', '終わりました。')] } : p,
      ),
      turns: [card],
    }));
  },
  'メインセッションが、依頼「{}」を進め始める': (w, title) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, main: 'running', jobs: [{ id: 'k1', title }] } : p,
      ),
    })),
  'メインセッションが応答中で、ツールから{}秒、何も届いていない': (w, n) => silent(w, Number(n)),
  'メインセッションが「{}」で応答中で、ツールから{}秒、何も届いていない': (w, name, n) =>
    silent(w, Number(n), { use: { model: modelId(name), name, effort: '' } }),
  'メインセッションがコマンドを実行中で、ツールから{}秒、何も届いていない': (w, n) =>
    silent(w, Number(n), { tools: [{ id: 'c1', title: 'npm test', status: 'in_progress' }] }),
  'メインセッションが、「{}」という理由で停止している': (w, why) =>
    w.client.change((v) => ({
      ...v,
      models: { kiro: MODELS },
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, main: 'stopped', mainWhy: why } : p,
      ),
      turns: [turn({ id: 'j1-main', kind: 'main', task: null, title: why })],
    })),
  '再開する時のモデルに「{}」を選ぶ': async (w, name) =>
    await userEvent.selectOptions(
      await w.canvas.findByLabelText('再開する時のモデル'),
      modelId(name),
    ),
  'まだ、何もアプリに伝わっていない': async () => await expect(writes()).toEqual([]),
  '同じモデルのままの再開が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('renewMain')).toEqual([{ project: 'j1' }])),
  'モデルを「{}」に変える再開が、アプリに伝わる': async (_w, model) =>
    await waitFor(() => expect(sent('renewMain')).toEqual([{ project: 'j1', model }])),
  '停止した後に、モデルを「{}」に変える再開が、アプリに伝わる': async (_w, model) =>
    await waitFor(() => expect(sent('resumeMain')).toEqual([{ project: 'j1', model }])),
  '作業「{}」が実行中で、3分以上ツールから応答がない': (w, title) =>
    addTask(w.client, { title, act: { live: '', tools: [], quiet: 200, use: null, stepUses: [] } }),
  会話が長い: async (w) => {
    w.client.change((v) => ({ ...v, msgs: talk(60) }));
    await waitFor(() => expect(log().scrollHeight).toBeGreaterThan(log().clientHeight + 300));
  },
  '会話が長く、3つの確認が、別々の時に起きて待っている': async (w) => {
    three(w);
    await waitFor(() => expect(cards()).toHaveLength(3));
  },
  '会話が長く、3つの確認が待っていて、許可の下の、2つ目のカードが途中まで見えている': async (w) => {
    w.client.change((v) => ({ ...v, msgs: talk(60) }));
    addTask(w.client, { title: '1つ目の作業', asking: true });
    addAsk(w.client, ask({ command: 'npm test', title: 'npm test', at: ago(40) }));
    for (const n of [2, 3]) {
      const o = { id: `t${n}`, title: `${n}つ目の作業`, since: ago(40 - n * 5) };
      addTask(w.client, proposal({ ...o, place: null, look: look() }), true);
    }
    await waitFor(() => expect(cards()).toHaveLength(3));
    log().scrollTop = cardOf('2つ目の作業').offsetTop - log().clientHeight + 60;
  },
  '自動承認の説明を読んだ後に、Gitのないワークスペースが増えた': (w) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => ({ ...p, autoTold: 'git' as const })),
    })),

  // 押す、選ぶ、入力する
  '「{}」を押す': async (w, name) => await press(w, name),
  '詳細の「{}」に切り替える': async (_w, name) => {
    await userEvent.click(await within(pane()).findByRole('tab', { name }, SLOW));
  },
  '会話の相手を「{}」に切り替える': async (w, name) =>
    await userEvent.selectOptions(await w.canvas.findByLabelText('会話の相手'), [
      await within(pane()).findByRole('option', { name: new RegExp(name) }),
    ]),
  '入力欄の上のワークフロー「{}」を押す': async (_w, title) =>
    await userEvent.click(await waitFor(() => flowLine(title), SLOW)),
  '入力欄の上の、作業中の「{}」を押す': async (_w, name) => {
    const row = await waitFor(() => one('.strip .running'), SLOW);
    await userEvent.click(within(row).getByRole('button', { name }));
  },
  '詳細の会話を、いちばん上まで戻す': async () => {
    paneLog().scrollTop = 0;
    await fireEvent.scroll(paneLog());
  },
  '下の端に見えている「{}」を押す': async (w, name) => {
    const b = await w.canvas.findByRole('button', { name }, SLOW);
    b.scrollIntoView({ block: 'end' });
    await userEvent.click(b);
  },
  '「{}」のスイッチを押す': async (w, name) => {
    await userEvent.click(w.canvas.getByRole('switch', { name: new RegExp(`^${name}`) }));
  },
  '「{}」を選ぶ': async (w, name) => {
    await userEvent.click(await w.canvas.findByRole('radio', { name }));
  },
  '「{}」に「{}」と入力する': async (w, label, text) => {
    await userEvent.type(await w.canvas.findByLabelText(label), text);
  },
  '「{}」に「{}」と入力し、Enterを押す': async (w, label, text) => {
    await userEvent.type(await w.canvas.findByLabelText(label), `${text}{Enter}`);
  },
  '「{}」に「{}」と入力してEnterを押し、すぐに「{}」と書き足す': async (w, label, text, more) => {
    await userEvent.type(await w.canvas.findByLabelText(label), `${text}{Enter}${more}`);
  },
  '押せるようになってから「{}」を押す': async (w, name) => {
    await userEvent.click(await pressable(w, name));
  },
  許可のボタンが押せるようになるまで待つ: async (w) => {
    await pressable(w, '今回だけ許可');
  },
  'すぐに、もう一度「{}」を押す': async (w, name) => {
    const again = button(w, name);
    await expect(again).toBeDisabled();
    await userEvent.click(again, { pointerEventsCheck: 0 });
  },
  '作業「{}」のカードで、「{}」を押す': async (_w, title, name) => {
    await userEvent.click(within(cardOf(title)).getByRole('button', { name }));
  },
  '会話の中の「{}」を押す': async (_w, name) => {
    await userEvent.click(await within(log()).findByRole('button', { name }));
  },
  '近くのフォルダの「{}」を選ぶ': async (w, name) => {
    const near = within(await w.canvas.findByRole('region', { name: '近くのフォルダ' }, SLOW));
    await userEvent.click(await near.findByRole('button', { name }));
  },
  '追加したワークスペースに「{}」と「{}」が並んでいる': async (w, one, two) =>
    await waitFor(() => {
      const dialog = within(w.canvas.getByRole('dialog'));
      const list = within(dialog.getByRole('list', { name: 'ワークスペースの一覧' }));
      const names = list.getAllByRole('listitem').map((li) => li.querySelector('b')?.textContent);
      void expect(names).toEqual([one, two]);
    }, SLOW),
  '「{}」と「{}」の2つの追加が、アプリに伝わる': async (_w, one, two) =>
    await waitFor(() =>
      expect(sent('addPlace')).toEqual([
        expect.objectContaining({ project: 'j9', dir: one }),
        expect.objectContaining({ project: 'j9', dir: two }),
      ]),
    ),
  'フォルダ「{}」の追加が、アプリに伝わる': async (_w, dir) =>
    await waitFor(() =>
      expect(sent('addPlace')).toEqual([expect.objectContaining({ project: 'j1', dir })]),
    ),
  'フォルダの追加は、まだアプリに伝わっていない': async () =>
    await expect(sent('addPlace')).toEqual([]),
  'フォルダ「{}」での「{}」というセッションの追加が、アプリに伝わる': async (_w, dir, goal) =>
    await waitFor(() =>
      expect(sent('newSession')).toEqual([
        expect.objectContaining({ place: null, goal, folder: expect.objectContaining({ dir }) }),
      ]),
    ),
  '一覧の「{}」を開く': async (w, name) => {
    const list = within(await w.canvas.findByRole('region', { name: 'フォルダの一覧' }));
    await userEvent.click(await list.findByRole('button', { name }, SLOW));
  },
  '「{}」が選ばれている': async (w, name) =>
    await expect(await w.canvas.findByRole('radio', { name })).toBeChecked(),
  'メニューの「{}」を選ぶ': async (w, name) => {
    await userEvent.click(await w.canvas.findByRole('menuitem', { name }));
  },
  '窓の「{}」を押す': async (w, name) => {
    const dialog = within(await w.canvas.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name }));
  },
  '窓のいちばん下のボタンは、「{}」だけ': async (w, name) => {
    const foot = within(await w.canvas.findByRole('dialog')).getByRole('group', {
      name: '窓の終わり',
    });
    const names = within(foot).getAllByRole('button');
    await expect(names.map((b) => b.textContent)).toEqual([name]);
  },
  '窓のいちばん下に、「{}」と出ている': async (w, text) =>
    await waitFor(() => {
      const foot = within(w.canvas.getByRole('dialog')).getByRole('group', { name: '窓の終わり' });
      void expect(foot.textContent).toContain(text);
    }, SLOW),
  '追加するフォルダの枠の中に、「{}」のボタンがある': async (w, name) => {
    const box = within(await w.canvas.findByRole('region', { name: '追加するフォルダ' }));
    await expect(await box.findByRole('button', { name }, SLOW)).toBeEnabled();
  },
  '窓の「{}」を、押せるようになってから押す': async (w, name) => {
    const dialog = within(await w.canvas.findByRole('dialog'));
    const go = dialog.getByRole('button', { name });
    await waitFor(() => expect(go).toBeEnabled(), SLOW);
    await userEvent.click(go);
  },
  '窓の「{}」に、「{}」と出ている': async (w, name, text) =>
    await waitFor(() => {
      const part = within(w.canvas.getByRole('dialog')).getByRole('region', { name });
      void expect(shows(part, text)).toBe(true);
    }, SLOW),
  まだ何も削除していない: async () =>
    await expect(sent('deleteProject').filter((a) => (a as { sure: boolean }).sure)).toEqual([]),
  'フォルダを残して削除したことが、アプリに伝わる': async () =>
    await expect(sent('deleteProject').at(-1)).toEqual({
      id: 'j1',
      sure: true,
      stamp: 'a:b',
      folder: false,
    }),
  'フォルダも一緒に削除したことが、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('deleteProject').at(-1)).toMatchObject({ sure: true, folder: true }),
    ),
  '作業用コピーに、コミットしていない「{}」がある': (w, file) => {
    w.client.loss = losing(file);
  },
  '削除しようとすると、内容が変わっている': (w) => {
    w.client.later = losing('大事なメモ.txt');
  },
  'プロジェクトのフォルダは、「{}」という理由で消せない': (w, why) => {
    w.client.loss = deletion({ folder: { dir: 'C:\\work\\shop', why, files: 0, names: [] } });
  },
  '前の版で一覧から外した「{}」がある': (w, name) => shelve(w, name, null),
  '「{}」の「{}」を、「{}」という理由で削除しきれていない': (w, name, dir, why) =>
    shelve(w, name, [{ dir, why }]),
  '「{}」を一覧に戻すことが、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('showProject')).toEqual([{ id: 'j8' }])),
  '左のツリーで「{}」を選ぶ': async (w, title) => {
    await userEvent.click(await w.canvas.findByRole('treeitem', { name: new RegExp(`^${title}`) }));
  },
  '依頼の例「{}」を選ぶ': async (w, text) => await press(w, text),
  '上の「{}」に、件数は出ていない': async (w, name) => {
    const tab = w.canvas.getByRole('button', { name: new RegExp(`^${name}`) });
    await expect(tab.textContent).toBe(name);
  },
  '「{}」と入力したまま、画面を読み込み直している': (_w, text) =>
    sessionStorage.setItem('km-draft:say:j1', text),
  画面を読み込み直す: async (w) => {
    const old = one('.app');
    w.reload();
    // 作り直した画面に、初めの内容が届くまで待つ
    await waitFor(() => {
      if (one('.app') === old) throw new Error('画面が、まだ作り直されていません');
      one('[role="tree"]');
    }, SLOW);
  },
  '読み込み直した後に出る、書きかけの文はない': async () =>
    await waitFor(() => expect(sessionStorage.getItem('km-draft:say:j1')).toBeNull()),
  ホームを開く: async (w) =>
    await userEvent.click(w.canvas.getByRole('button', { name: /^ホーム/ })),
  'ホームで、「{}」の確認を選ぶ': async (w, name) => {
    const list = within(w.canvas.getByRole('region', { name: '確認が必要なもの' }));
    await userEvent.click(list.getByRole('button', { name: new RegExp(name) }));
  },
  '詳細の「{}」を開く': async (_w, title) => {
    await userEvent.click(await within(pane()).findByText(title, {}, SLOW));
  },
  '入力欄に「{}」と入力する': async (w, text) => await userEvent.type(composer(w), text),
  '入力欄に「{}」と入力し、変換を確定するEnterを押す': async (w, text) =>
    await composing(w, text, {}),
  '入力欄に「{}」と入力し、変換を確定するCtrl＋Enterを押す': async (w, text) =>
    await composing(w, text, { ctrlKey: true }),
  Enterを押す: async (w) => {
    composer(w).focus();
    await userEvent.keyboard('{Enter}');
  },
  'Ctrl＋Enterを押す': async () => await userEvent.keyboard('{Control>}{Enter}{/Control}'),
  'Shift＋Enterを押し、「{}」と入力する': async (_w, text) =>
    await userEvent.keyboard(`{Shift>}{Enter}{/Shift}${text}`),
  'Enterを押し、「{}」と入力する': async (_w, text) => await userEvent.keyboard(`{Enter}${text}`),
  'Enterを押し、続けてCtrl＋Enterも押す': async () =>
    await userEvent.keyboard('{Enter}{Enter}{Control>}{Enter}{/Control}'),
  F6を押す: async () => await userEvent.keyboard('{F6}'),
  'Tabで「{}」まで進み、Enterを押す': async (w, name) => {
    const target = button(w, name);
    for (let i = 0; i < 8 && document.activeElement !== target; i++) await userEvent.tab();
    await expect(target).toHaveFocus();
    await userEvent.keyboard('{Enter}');
  },
  Escを押す: (w) => {
    // 本物のEscが起こすのと同じ知らせ
    w.canvas.getByRole('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
  },
  'Escを押し、続けてブラウザーが窓を閉じる': async (w) => {
    // 続けて押したEscは、ブラウザーが止めさせずに窓を閉じることがある
    const dialog = w.canvas.getByRole<HTMLDialogElement>('dialog');
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await isShown(() => document.body, '入力した内容は失われます');
    dialog.close();
  },
  会話を上まで戻して読む: async (w) => {
    await fireEvent.wheel(log(), { deltaY: -500 });
    log().scrollTop = 0;
    await waitFor(() => expect(log().scrollTop).toBe(0));
    // 送った知らせが画面に届くのを待つ
    await new Promise((next) => {
      requestAnimationFrame(() => requestAnimationFrame(next));
    });
    w.before = log().scrollTop;
  },
  '詳細の左端を、左へ60だけ引く': async (w) => {
    const edge = w.canvas.getByRole('separator', { name: '詳細の幅' });
    w.before = pane().getBoundingClientRect().width;
    const x = edge.getBoundingClientRect().left;
    // 作った知らせには本物のポインターがないので、つかんだことにする
    edge.setPointerCapture = () => undefined;
    edge.hasPointerCapture = () => true;
    await fireEvent.pointerDown(edge, { clientX: x });
    await fireEvent.pointerMove(edge, { clientX: x - 30 });
    await fireEvent.pointerMove(edge, { clientX: x - 60 });
    await fireEvent.pointerUp(edge, { clientX: x - 60 });
  },
  '詳細の左端を選び、右の矢印キーを押す': async (w) => {
    w.before = pane().getBoundingClientRect().width;
    w.canvas.getByRole('separator', { name: '詳細の幅' }).focus();
    await userEvent.keyboard('{ArrowRight}');
  },
  アプリとの接続が切れる: (w) => {
    w.client.lost = true;
    w.client.change((v) => v);
  },
  'アプリが戻り、「{}」を押す': async (w, name) => {
    w.client.lost = false;
    await press(w, name);
  },
  'テーマを、今と違うほうに変える': async (w) => {
    const dark = getComputedStyle(document.body).backgroundColor === pages.dark;
    w.before = dark ? 1 : 0;
    await userEvent.click(w.canvas.getByRole('radio', { name: dark ? 'ライト' : 'ダーク' }));
  },

  // 出ているもの
  '「{}」と表示される': async (_w, text) => await isShown(() => document.body, text),
  '「{}」は表示されない': async (_w, text) =>
    await waitFor(() => expect(shows(document.body, text)).toBe(false), SLOW),
  '「{}」という窓が開く': async (w, name) => {
    await expect(await w.canvas.findByRole('dialog', { name })).toBeVisible();
  },
  '作ったプロジェクトが一覧に出るまでに、少し時間がかかる': (w) => {
    w.client.delay = 150;
  },
  '「プロジェクト: {}」が開いている': async (w, name) =>
    await waitFor(
      () => expect(button(w, `プロジェクト: ${name}`)).toHaveAttribute('aria-current', 'page'),
      SLOW,
    ),
  窓は閉じている: async (w) =>
    await waitFor(() => expect(w.canvas.queryByRole('dialog')).toBeNull()),
  '「{}」という見出しのページが開く': async (w, name) => {
    await expect(await w.canvas.findByRole('heading', { level: 1, name })).toBeVisible();
  },
  '「{}」に「{}」と入っている': async (w, label, text) => {
    const field = await w.canvas.findByLabelText(label);
    // 送信が届いた後に決まる文もあるので、少し待つ
    await waitFor(() => expect(field).toHaveValue(text), SLOW);
  },
  '回答の選択肢は、上から「{}」の順に並ぶ': async (_w, names) =>
    await waitFor(() => {
      const shown = choices().map((r) =>
        (r.closest('label')?.textContent ?? '').replace('（メインセッションの提案）', ''),
      );
      void expect(shown).toEqual(each(names));
    }, SLOW),
  '回答の選択肢は、どれも選ばれていない': async () => {
    await expect(choices().map((r) => r.checked)).toEqual(choices().map(() => false));
  },
  '「{}」を選んだまま、「{}」という回答が残っている': async (w, choice, text) => {
    await expect(await w.canvas.findByRole('radio', { name: choice })).toBeChecked();
    await expect(await w.canvas.findByLabelText('入力する内容')).toHaveValue(text);
  },
  '「{}」の時刻に、日付も付いている': async (_w, text) =>
    await waitFor(() => {
      const line = [...document.querySelectorAll('.said')].find((e) =>
        e.textContent.includes(text),
      );
      void expect(line?.querySelector('time')?.textContent).toMatch(/^\d+\/\d+ \d+:\d\d$/);
    }, SLOW),
  'メニューの項目は、すべて画面の中に見えている': async (w) => {
    const items = await w.canvas.findAllByRole('menuitem');
    await expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      const r = item.getBoundingClientRect();
      await expect(r.top, item.textContent).toBeGreaterThanOrEqual(0);
      await expect(r.bottom, item.textContent).toBeLessThanOrEqual(window.innerHeight);
    }
  },
  '「{}」に、キーボードの位置がある': async (w, name) =>
    await waitFor(() => {
      const target = w.canvas.queryByRole('button', { name }) ?? w.canvas.getByLabelText(name);
      void expect(target).toHaveFocus();
    }),
  '「{}」は押せない': async (w, name) => await expect(button(w, name)).toBeDisabled(),
  '「{}」を押せるようになる': async (w, name) => {
    await pressable(w, name);
  },
  メインセッションの応答が終わる: (w) =>
    w.client.change((v) => ({
      ...v,
      main: null,
      projects: v.projects.map((p) => {
        if (p.id !== 'j1') return p;
        const { asideBar: _bar, ...rest } = p;
        return { ...rest, main: 'idle' };
      }),
    })),
  '「{}」のスイッチが{}になる': async (w, name, on) =>
    await waitFor(() => {
      const box = w.canvas.getByRole('switch', { name: new RegExp(`^${name}`) });
      void expect(box.getAttribute('aria-checked')).toBe(String(on === 'オン'));
    }),
  'カードに、作業名「{}」、ワークスペース「{}」、実行するフォルダが書いてある': async (
    _w,
    title,
    name,
  ) => {
    await waitFor(() => cardOf(title));
    const card = cardOf(title);
    for (const text of [title, name, '実行するフォルダ', String.raw`C:\Users\me\kw\f1-a3f2c1`])
      await expect(shows(card, text), text).toBe(true);
  },
  'カードは、「{}」という1行になる': async (_w, text) => {
    await waitFor(() => {
      const line = [...document.querySelectorAll('.chosen')].at(-1);
      void expect(line?.textContent).toContain(text);
      void expect(cards()).toHaveLength(0);
    }, SLOW);
  },
  '「{}」という1行が、作業「{}」のカードより上にある': async (_w, text, title) =>
    await waitFor(() => {
      const line = [...document.querySelectorAll('.chosen')].find((e) =>
        e.textContent.includes(text),
      );
      if (line === undefined) throw new Error('記録がありません');
      const above = line.compareDocumentPosition(cardOf(title));
      void expect(above & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }, SLOW),
  'コマンド「{}」のカードが、会話に出る': async (_w, command) =>
    await waitFor(() => void expect(shows(cardOf(command), command)).toBe(true), SLOW),
  'コマンド「{}」のカードが、会話に残っている': async (_w, command) =>
    await expect(shows(cardOf(command), command)).toBe(true),
  'カードは、起きた順に上から並んでいる': async () => {
    const names = cards().map((c) => /\dつ目/.exec(c.textContent)?.[0]);
    await expect(names).toEqual(['1つ目', '2つ目', '3つ目']);
    // カードの間には、その間にあった会話が入る
    await expect(cards()[0]?.nextElementSibling?.classList.contains('said')).toBe(true);
  },
  'いちばん古いカードが見えていて、そこにキーボードの位置がある': async () =>
    await onCard(() => cards()[0] ?? cardOf('カード')),
  '作業「{}」のカードが見えていて、そこにキーボードの位置がある': async (_w, title) =>
    await onCard(() => cardOf(title)),
  '作業「{}」のカードの「{}」が、見える所にある': async (_w, title, name) =>
    await waitFor(() => {
      const b = within(cardOf(title)).getByRole('button', { name }).getBoundingClientRect();
      const box = log().getBoundingClientRect();
      void expect(b.top).toBeGreaterThan(box.top);
      void expect(b.bottom).toBeLessThanOrEqual(box.bottom);
    }, SLOW),
  '作業「{}」のカードが見えている': async (_w, title) => await onCard(() => cardOf(title), false),
  '準備コマンド「{}」とテストコマンド「{}」が、開かなくても見える': async (_w, prepare, test) => {
    const card = cardOf('初めて使うフォルダ');
    await expect(shows(card, prepare)).toBe(true);
    await expect(shows(card, test)).toBe(true);
  },
  '変わったファイル「{}」が、カードに出ている': async (_w, file) =>
    await expect(shows(cardOf(file), file)).toBe(true),
  '会話に、自分の文として「{}」が残る': async (_w, text) =>
    await waitFor(() => {
      void expect([...document.querySelectorAll('.me')].at(-1)?.textContent).toContain(text);
      void expect(cards()).toHaveLength(0);
    }),
  '会話は、読んでいた所のまま': async (w) => await expect(log().scrollTop).toBe(w.before),
  '入力欄に「{}」が残り、キーボードの位置も入力欄のまま': async (w, text) => {
    await expect(composer(w)).toHaveValue(text);
    await expect(composer(w)).toHaveFocus();
  },
  '入力欄に「{}」と入っている': async (w, text) =>
    await waitFor(() => expect(composer(w)).toHaveValue(text)),
  入力欄は空になる: async (w) => await waitFor(() => expect(composer(w)).toHaveValue('')),
  '入力欄に、キーボードの位置がある': async (w) =>
    await waitFor(() => expect(composer(w)).toHaveFocus()),
  '入力欄の上のワークフロー「{}」に、「{}」と「{}」が出ている': async (_w, title, one, two) => {
    await isShown(() => flowLine(title), one);
    await isShown(() => flowLine(title), two);
  },
  '入力欄の上に、ワークフローは出ていない': async () => {
    await waitFor(() => one('.composer'), SLOW);
    await expect(document.querySelector('.flow-line')).toBeNull();
  },
  'ワークフローの図の段は、上から「{}」「{}」「{}」になっている': async (_w, ...labels) =>
    await waitFor(
      () =>
        expect(
          [...document.querySelectorAll('.flow-step .look')].map((e) => e.textContent),
        ).toEqual(labels),
      SLOW,
    ),
  '図の段「{}」に、「{}」と「{}」が出ている': async (_w, title, one, two) => {
    await isShown(() => flowStep(title), one);
    await isShown(() => flowStep(title), two);
  },
  'ワークフローの図に、「{}」とは出ていない': async (_w, text) => {
    await waitFor(() => expect(document.querySelector('.flow-map')).not.toBeNull(), SLOW);
    await expect(document.querySelector('.flow-map')).not.toHaveTextContent(text);
  },
  '図の段に、かかった時間は出ていない': async () => {
    for (const e of document.querySelectorAll('.flow-step'))
      await expect(e).not.toHaveTextContent('かかった時間');
  },
  '図の段「{}」と「{}」は、同じ高さに横に並んでいる': async (_w, one, two) => {
    const [a, b] = await waitFor(
      () => [flowStep(one), flowStep(two)].map((e) => e.getBoundingClientRect()),
      SLOW,
    );
    await expect(Math.abs((a?.top ?? 0) - (b?.top ?? 99))).toBeLessThan(2);
    await expect(b?.left ?? 0).toBeGreaterThanOrEqual(a?.right ?? Infinity);
  },
  '詳細に、「{}」と出ている': async (_w, text) => await isShown(pane, text),
  '詳細に、変更の前後の行が出ている': async () => {
    await isShown(pane, 'name: o.name };');
    await isShown(pane, 'deliveryDate: o.deliveryDate ?? null };');
  },
  '差分の一覧の「{}」に、「{}」と出ている': async (_w, file, text) =>
    await isShown(() => {
      const row = [...pane().querySelectorAll('.files .file > summary')].find(
        (e) => e.querySelector('.name')?.textContent === file,
      );
      if (row === undefined) throw new Error(`差分の一覧に「${file}」がありません`);
      return row;
    }, text),
  '詳細では、「{}」が選ばれている': async (_w, name) =>
    await waitFor(
      () => expect(within(pane()).getByRole('tab', { name, selected: true })).toBeVisible(),
      SLOW,
    ),
  '詳細の見出しに、今の状態になってからの長さが出ている': async () =>
    await waitFor(() => {
      const when = one('.pane .pane-head .meta .when');
      void expect(when.textContent).toMatch(/前$/);
      void expect(seen(when)).toBe(true);
    }, SLOW),
  '詳細の見出しに、種類「{}」が付いている': async (_w, kind) =>
    await waitFor(() => expect(one('.pane .pane-top .kind').textContent).toBe(kind), SLOW),
  詳細は出ていない: async () =>
    await waitFor(() => expect(document.querySelector('.pane')).toBeNull()),
  '詳細が、画面の幅いっぱいに出る': async () =>
    await waitFor(() =>
      expect(pane().getBoundingClientRect().width).toBeGreaterThan(window.innerWidth - 2),
    ),
  '詳細の幅が、60広がる': async (w) =>
    await waitFor(() => {
      const wider = pane().getBoundingClientRect().width - w.before;
      void expect(Math.abs(wider - 60)).toBeLessThan(8);
    }),
  '詳細の幅が、少し狭くなる': async (w) =>
    await waitFor(() => expect(pane().getBoundingClientRect().width).toBeLessThan(w.before - 10)),
  '会話も、中央に出たままになっている': async (w) => {
    const main = w.canvas.getByRole('main', { name: 'メインセッション' });
    await expect(main).toBeVisible();
    const box = composer(w).getBoundingClientRect();
    await expect(main.contains(document.elementFromPoint(box.x + 5, box.y + 5))).toBe(true);
  },
  'プロジェクト「{}」の会話が開き、そのカードが出ている': async (w, name) => {
    await waitFor(() => expect(shows(one('.talk-top'), name)).toBe(true), SLOW);
    await expect(await w.canvas.findByRole('main', { name: 'メインセッション' })).toBeVisible();
    await waitFor(() => expect(cards()).toHaveLength(1), SLOW);
  },
  ツリーは出ていない: async () =>
    await waitFor(() => expect(seen(one('[role="tree"]'))).toBe(false)),
  ツリーが出ている: async () =>
    await waitFor(() => expect(seen(one('[role="tree"]'))).toBe(true), SLOW),
  '会話が、画面の左の端から始まる': async (w) =>
    await waitFor(() =>
      expect(
        w.canvas.getByRole('main', { name: 'メインセッション' }).getBoundingClientRect().left,
      ).toBeLessThan(2),
    ),
  'Ctrl＋Bを押す': async () => await userEvent.keyboard('{Control>}b{/Control}'),
  '前に、プロジェクト一覧を閉じてある': (w) =>
    w.client.change((v) => ({ ...v, settings: { ...v.settings, tree: false } })),
  'プロジェクト一覧を閉じたことが、アプリに記録される': async () =>
    await waitFor(() => expect(sent('setTree')).toEqual([{ open: false }])),
  'プロジェクト一覧を開いたことが、アプリに記録される': async () =>
    await waitFor(() => expect(sent('setTree').slice(-1)).toEqual([{ open: true }])),
  'プロジェクト一覧の開き方は、アプリに記録されていない': async () =>
    await expect(sent('setTree')).toEqual([]),
  '「{}」のボタンに、「{}」という印が付く': async (w, name, text) =>
    await waitFor(() => {
      const b = button(w, name);
      void expect(b.querySelector('.news')).not.toBeNull();
      void expect(b).toHaveAccessibleDescription(text);
    }, SLOW),
  '「{}」のボタンに、知らせの印はない': async (w, name) =>
    await waitFor(() => expect(button(w, name).querySelector('.news')).toBeNull()),

  // アプリに伝わったこと
  まだ何も操作していない: async () => await expect(writes()).toEqual([]),
  まだ送信していない: async () => await expect(sent('say')).toEqual([]),
  'メインセッションには、何も送信していない': async () => await expect(sent('say')).toEqual([]),
  '「{}」を許可したことが、アプリに伝わる': async () =>
    await expect(sent('permit')).toEqual([{ id: 'a1', yes: true }]),
  'コマンド「{}」は、まだ許可していない': async () => {
    await new Promise((next) => {
      setTimeout(next, HOLD_MS / 4);
    });
    await expect(sent('permit')).toEqual([{ id: 'a1', yes: true }]);
  },
  'ワークフローを使って開始することが、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('approveStart')).toEqual([expect.objectContaining({ flow: true })]),
    ),
  'ワークフローを使わずに開始することが、アプリに伝わる': async () => {
    await waitFor(() => expect(sent('approveStart')).toHaveLength(1));
    await expect(sent('approveStart')).not.toEqual([expect.objectContaining({ flow: true })]);
  },
  '計画のカードに、段「{}」と、ファイルを変更する印がある': async (w, step) => {
    const list = within(await w.canvas.findByRole('list', { name: 'ワークフローの計画' }));
    const item = list.getByText(step).closest('li');
    await expect(item).toHaveTextContent('ファイルを変更');
  },
  '確認と許可の進め方に、「{}」はあり、「{}」はない': async (w, one, other) => {
    await userEvent.click(await w.canvas.findByText('確認と許可の進め方'));
    const rules = within(await w.canvas.findByRole('region', { name: '確認と許可の進め方' }));
    await expect(rules.getByText(one)).toBeVisible();
    await expect(rules.queryByText(other)).toBeNull();
  },
  'メッセージ「{}」だけが送信される': async (_w, text) => {
    await waitFor(() => expect(sent('say')).toEqual([{ project: 'j1', text }]));
    await expect(writes()).toEqual(['say']);
  },
  '「{}」が、新しい依頼として送信される': async (_w, text) =>
    await waitFor(() => expect(sent('say')).toEqual([{ project: 'j1', text, fresh: true }])),
  '「{}」と「{}」の2行が、1つのメッセージとして送信される': async (_w, first, second) =>
    await waitFor(() =>
      expect(sent('say')).toEqual([{ project: 'j1', text: `${first}\n${second}` }]),
    ),
  '詳細の会話に、「{}」、「{}」、「{}」が、この順に並ぶ': async (_w, ...wanted) =>
    await waitFor(() => {
      const all = paneLog().textContent;
      const at = wanted.map((text) => all.indexOf(text));
      void expect(at).not.toContain(-1);
      void expect(at).toEqual(at.toSorted((a, b) => a - b));
    }, SLOW),
  '詳細の会話に、報告の枠は出ていない': async () =>
    await expect(paneLog().textContent).not.toContain('"key"'),
  '「{}」は出ていない': async (w, name) =>
    await expect(w.canvas.queryByRole('button', { name })).toBeNull(),
  '詳細に、会話「{}」が開く': async (_w, title) => {
    await waitFor(() => paneLog(), SLOW);
    await expect(within(pane()).getByRole('heading', { name: title })).toBeVisible();
  },
  '詳細の会話は、いちばん下が見えている': async () =>
    await waitFor(() => {
      const { scrollHeight, scrollTop, clientHeight } = paneLog();
      void expect(scrollHeight).toBeGreaterThan(clientHeight + 100);
      void expect(scrollHeight - scrollTop - clientHeight).toBeLessThan(3);
    }, SLOW),
  '詳細の会話は、いちばん上のまま': async () => {
    await isShown(pane, '続きです。');
    await expect(paneLog().textContent).toContain('直し終わりました。');
    await expect(paneLog().scrollTop).toBe(0);
  },
  '詳細の入力欄が、画面の中に見えている': async (w) => {
    const box = (
      await w.canvas.findByLabelText('このセッションに指示を入力')
    ).getBoundingClientRect();
    await expect(box.top).toBeGreaterThan(paneLog().getBoundingClientRect().bottom - 1);
    await expect(box.bottom).toBeLessThan(window.innerHeight + 1);
  },
  '作業「{}」の操作を止めて渡すことが、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('cut')).toEqual([{ id: 't1' }])),
  '段「{}」に「{}」が送信される': async (_w, _name, text) =>
    await waitFor(() => expect(sent('tell')).toEqual([{ id: 't1', text, step: 's2' }])),
  '作業「{}」に「{}」が送信される': async (w, title, text) => {
    const { tasks } = await w.client.view('');
    const id = tasks.find((t) => t.title === title)?.id;
    await waitFor(() => expect(sent('tell')).toEqual([{ id, text }]));
  },
  '作業「{}」の停止が、アプリに伝わる': async (_w, title) =>
    await waitFor(() => expect(sent('stop')).toEqual([{ id: idOf(title) }])),
  '作業「{}」の「{}」を元に戻すことが、アプリに伝わる': async (_w, _title, names) =>
    await waitFor(
      () => expect(sent('undo')).toEqual([{ id: 't2', files: each(names), force: false }]),
      SLOW,
    ),
  '作業「{}」の中止が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('dropTask')).toEqual([{ id: 't1' }])),
  '送信キー「Ctrl＋Enter」が、アプリに記録される': async () =>
    await waitFor(() => expect(sent('setSettings')).toEqual([{ sendKey: 'ctrl-enter' }])),
  '変えた後の幅が、アプリに記録される': async () =>
    await waitFor(() => {
      const { width } = pane().getBoundingClientRect();
      const [last] = sent('setPane').slice(-1);
      void expect(last).toEqual({ width: expect.closeTo(width, -1) });
    }),
  '表示名「{}」のプロジェクトの作成が、アプリに伝わる': async (_w, name) =>
    await waitFor(() =>
      expect(sent('newProject')).toEqual([{ name, folder: expect.stringMatching(/./) }]),
    ),
  '「{}」での「{}」というセッションの追加が、アプリに伝わる': async (_w, _place, goal) =>
    await waitFor(() =>
      expect(sent('newSession')).toEqual([
        expect.objectContaining({ project: 'j1', place: 'l1', kind: 'work', goal }),
      ]),
    ),
  '既定のフォルダの中の「{}」に作ることが、アプリに伝わる': async (_w, name) =>
    await waitFor(() => expect(sent('newProject')).toEqual([{ name, folder: name }])),
  'フォルダ「{}」に作ることが、アプリに伝わる': async (_w, dir) =>
    await waitFor(() =>
      expect(sent('newProject')).toEqual([expect.objectContaining({ name: '店', dir })]),
    ),
  '既定のフォルダ「{}」が、アプリに伝わる': async (_w, root) =>
    await waitFor(() => expect(sent('setSettings')).toEqual([{ root }])),
  '新しい表示名「{}」が、アプリに伝わる': async (_w, name) =>
    await waitFor(() => expect(sent('renameProject')).toEqual([{ id: 'j1', name }])),
  '選んだテーマが、アプリに記録される': async (w) => {
    const theme = w.before === 1 ? 'light' : 'dark';
    await expect(sent('setTheme')).toEqual([{ theme }]);
    // 次の見本のために、元のテーマへ戻す
    document.documentElement.dataset['theme'] = w.before === 1 ? 'dark' : 'light';
  },
  '画面の背景が、選んだテーマの色になる': async (w) =>
    await waitFor(() =>
      expect(getComputedStyle(document.body).backgroundColor).toBe(
        w.before === 1 ? pages.light : pages.dark,
      ),
    ),

  // 画面の大きさ
  '画面の全体は、スクロールしない': async () => {
    const page = document.documentElement;
    await expect(page.scrollHeight).toBe(page.clientHeight);
    await expect(one('.app').getBoundingClientRect().height).toBe(window.innerHeight);
  },
  'カードの上の作業の名前「{}」は、2行までに収まっている': async (_w, title) =>
    await waitFor(() => {
      const name = [...document.querySelectorAll<HTMLElement>('.turn > .meta > b')].find(
        (b) => b.textContent === title,
      );
      if (name === undefined) throw new Error(`「${title}」の名前が見つかりません`);
      const line = Number.parseFloat(getComputedStyle(name).lineHeight);
      void expect(name.getBoundingClientRect().height).toBeLessThanOrEqual(line * 2 + 2);
    }, SLOW),
  '会話のカードは、会話の幅に収まっている': async () =>
    await waitFor(() => {
      const box = log().getBoundingClientRect();
      const all = [...document.querySelectorAll('.turn .card')];
      void expect(all.length).toBeGreaterThan(0);
      for (const card of all) {
        void expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
        void expect(card.getBoundingClientRect().right).toBeLessThanOrEqual(box.right + 1);
      }
    }, SLOW),
  画面は横にはみ出していない: async () => {
    const page = document.documentElement;
    await expect(page.scrollWidth).toBeLessThanOrEqual(page.clientWidth);
  },
  'ツリー、会話、詳細は、それぞれ終わりまでスクロールできる': async () => {
    for (const name of ['.list', '.messages', '.pane-scroll']) {
      const box = one(name);
      await expect(box.scrollHeight, name).toBeGreaterThan(box.clientHeight);
      box.scrollTop = box.scrollHeight;
      await waitFor(() => expect(box.scrollTop).toBeGreaterThan(0));
      // 終わりの余白は、最後の中身の下の分だけにする
      const [last] = [...box.children].slice(-1);
      const gap = box.getBoundingClientRect().bottom - (last?.getBoundingClientRect().bottom ?? 0);
      await expect(gap, name).toBeLessThan(40);
    }
    await expect(document.documentElement.scrollTop).toBe(0);
  },
  '会話は、読める高さで見えている': async () =>
    await expect(log().getBoundingClientRect().height).toBeGreaterThan(110),
  '入力欄と「送信」は、いつも見えている': async (w) => {
    for (const e of [
      composer(w),
      within(one('.talk-foot')).getByRole('button', { name: '送信' }),
    ]) {
      const r = e.getBoundingClientRect();
      await expect(r.top).toBeGreaterThan(0);
      await expect(r.bottom).toBeLessThanOrEqual(window.innerHeight);
    }
  },
  'ボタンは、指で押せる大きさになっている': async (w) => {
    for (const b of w.canvas.getAllByRole('button'))
      await expect(b.getBoundingClientRect().height, b.textContent).toBeGreaterThanOrEqual(28);
  },

  // サブエージェント
  '作業「{}」が、サブエージェント「{}」を終え、「{}」で「{}」を実行している': (
    w,
    title,
    done,
    now1,
    command,
  ) =>
    addTask(w.client, {
      title,
      talk: talkOf(
        '分けて調べます。',
        { pos: 8, tool: subOf(done, 'completed', GATHERED) },
        {
          pos: 8,
          tool: subOf(now1, 'in_progress', { marks: testing(now1, command, 'in_progress') }),
        },
      ),
    }),
  '作業「{}」のサブエージェント「{}」が、「{}」の許可を待っている': (w, title, name, command) =>
    addTask(w.client, {
      title,
      talk: talkOf('', {
        pos: 0,
        tool: subOf(name, 'in_progress', {
          marks: testing(name, command, 'pending'),
          asking: true,
        }),
      }),
    }),
  '作業「{}」の応答が終わり、記録に残る': (w) =>
    w.client.change((v) => {
      const { talk: t } = v.tasks.find((x) => x.id === 't1') ?? {};
      const { text = '', marks = [] } = t ?? {};
      return {
        ...v,
        msgs: [...v.msgs, said({ who: 't1', to: 'manager', text, marks })],
        tasks: v.tasks.map((x) => (x.id === 't1' ? { ...x, talk: talkOf('') } : x)),
      };
    }),
  'メインセッションが、サブエージェント「{}」に任せている': (w, name) =>
    w.client.change((v) => ({
      ...v,
      main: { ...acting('s1'), subs: [subOf(name, 'in_progress')] },
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, main: 'running' } : p)),
    })),
  'メインセッションの応答が終わり、返事「{}」が届く': (w, text) =>
    w.client.change((v) => {
      const marks = (v.main?.subs ?? []).map((t) => ({
        pos: 0,
        tool: subOf(t.sub?.name ?? '', 'completed', GATHERED),
      }));
      return {
        ...v,
        main: null,
        msgs: [...v.msgs, said({ text, marks })],
        projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, main: 'idle' } : p)),
      };
    }),
  'サブエージェント「{}」に、「{}」と「{}」が出ている': async (_w, name, ...texts) => {
    for (const text of texts) await isShown(() => subBox(name), text);
  },
  'サブエージェント「{}」は、閉じている': async (_w, name) =>
    await expect(subBox(name)).not.toHaveAttribute('open'),
  'サブエージェント「{}」を押す': async (_w, name) => {
    await waitFor(() => subBox(name), SLOW);
    await userEvent.click(within(subBox(name)).getByText(name));
  },

  // 考えた内容
  'メインセッションの返事「{}」に、考えた内容「{}」がある': (w, text, thought) => {
    w.client.thoughts.set('th1', thought);
    w.client.change((v) => ({ ...v, msgs: [...v.msgs, said({ text, thought: 'th1' })] }));
  },
  'メインセッションが「{}」と考えている': (w, text) => musing(w, text),
  '考えている内容が「{}」まで進む': (w, more) =>
    musing(w, `${w.client.thoughts.get('th1') ?? ''}\n${more}`),
  '考え終わって、返事「{}」が届く': (w, text) =>
    w.client.change((v) => ({
      ...v,
      main: null,
      msgs: [...v.msgs, said({ text, thought: 'th1' })],
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, main: 'idle' } : p)),
    })),
  '会話が長く、メインセッションが長い内容を考えている': async (w) => {
    w.client.change((v) => ({ ...v, msgs: talk(60) }));
    musing(w, Array(80).fill('考えています。').join('\n'));
    await waitFor(() => expect(log().scrollHeight).toBeGreaterThan(log().clientHeight + 300));
  },
  '考えた内容の付いた長い返事が、2つ続けて届く': async (w) => {
    await waitFor(() => expect(leftBelow(log())).toBeLessThan(3), SLOW);
    for (const n of [1, 2]) {
      const text = `${n}つ目の長い返事です。\n\n${Array(12).fill('返事の続きです。').join('\n\n')}`;
      w.client.thoughts.set(`th-${n}`, '先に一覧を読む。');
      w.client.change((v) => ({
        ...v,
        msgs: [...v.msgs, said({ id: `new${n}`, text, thought: `th-${n}` })],
      }));
      await isShown(log, `${n}つ目の長い返事です。`);
    }
  },
  // ファイルの一覧
  '作業「{}」が「{}」を、後から作業「{}」が「{}」を変えて終わっている': (w, ...all) => {
    const [first = '', one1 = '', second = '', two = ''] = all;
    for (const [id, title, file, min] of [
      ['t21', first, one1, 60],
      ['t22', second, two, 5],
    ] as const) {
      const files = [{ file, add: 1, del: 0, origin: 'kiro' as const, undone: false }];
      addTask(w.client, { id, title, state: 'done', check: check({ files, at: ago(min) }) });
    }
  },
  'ファイル「{}」を渡している': (w, name) =>
    add(w, said({ who: 'user', to: 'main', text: '見て', files: [{ id: 'f1', name, size: 900 }] })),
  '詳細の「{}」に、上から「{}」が並ぶ': async (_w, name, names) =>
    await waitFor(() => {
      const list = within(pane()).getByRole('region', { name });
      const shown = [...list.querySelectorAll('.file-name')].map((e) => e.textContent);
      void expect(shown).toEqual(names.split('、'));
    }, SLOW),
  '詳細の一覧で、ファイル「{}」を選ぶ': async (_w, name) =>
    await userEvent.click(
      await within(pane()).findByRole('button', { name: new RegExp(name) }, SLOW),
    ),
  '窓の「パスをコピー」を押すと、「{}」がコピーされる': async (w, path) => {
    clipboard(async (copied) => await Promise.resolve(void w.copied.push(copied)));
    const dialog = within(await w.canvas.findByRole('dialog'));
    await userEvent.click(await dialog.findByRole('button', { name: 'パスをコピー' }, SLOW));
    await waitFor(() => expect(w.copied).toEqual([path]), SLOW);
  },
  '「{}」の窓に、見出し「{}」が整って出る': async (_w, name, title) => {
    const dialog = within(await screen.findByRole('dialog', { name }, SLOW));
    await expect(await dialog.findByRole('heading', { name: title }, SLOW)).toBeVisible();
  },
  // 後でやること
  '後でやることに「{}」と「{}」がある': (w, ...texts) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1'
          ? { ...p, later: texts.map((text, i) => ({ id: `w${i}`, text, at: now() })) }
          : p,
      ),
    })),
  '後でやることは「{}」になる': async (_w, text) =>
    await waitFor(() => expect(laters()).toEqual([text]), SLOW),
  '後でやることは、1つもない': async () => await waitFor(() => expect(laters()).toEqual([]), SLOW),
  '「{}」を始めたことが、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('startLater')).toHaveLength(1), SLOW),
  // 検索
  '会話が長く、初めのほうに「{}」という返事がある': async (w, text) => {
    w.client.change((v) => ({
      ...v,
      msgs: talk(60).map((m, i) => (i === 3 ? { ...m, id: 'wanted', text } : m)),
    }));
    await waitFor(() => expect(leftBelow(log())).toBeLessThan(3), SLOW);
  },
  '会話に、「返事です」を含む発言が{}件ある': (w, count) =>
    w.client.change((v) => ({ ...v, msgs: talk(Number(count)) })),
  '会話が長く、画面に届いていない古い会話に「{}」という返事がある': async (w, text) => {
    w.client.before = [said({ id: 'wanted', text, at: ago(5000) }), ...talk(10, 4000).map(older)];
    w.client.change((v) => ({ ...v, msgs: talk(60), older: 11 }));
    await waitFor(() => expect(leftBelow(log())).toBeLessThan(3), SLOW);
  },
  '検索には出るが、会話の記録にはもうない発言「{}」がある': (w, text) => {
    w.client.before = [said({ id: 'gone', text, at: ago(5000) })];
  },
  '検索に出る記憶「{}」がある': (w, text) => {
    const note: Found = {
      kind: 'note',
      id: 'm1',
      project: 'j1',
      projectName: 'ECサイト',
      text,
      at: '',
    };
    w.client.find = async () => await Promise.resolve({ items: [note], cut: [] });
  },
  'Ctrl＋Kを押す': async () => {
    await userEvent.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: '検索' }, SLOW);
  },
  '左の「検索」を押す': async (w) => await press(w, '検索'),
  '検索に「{}」と入力する': async (_w, text) => {
    await userEvent.type(finder(), text);
    await waitFor(() => {
      const some = found().length > 0;
      if (!some && screen.queryByText(/に一致するものはありません/) === null)
        throw new Error('結果が届いていません');
    }, SLOW);
  },
  '検索の結果に、「{}」の「{}」がある': async (_w, kind, text) => {
    const group = await screen.findByRole('group', { name: kind }, SLOW);
    await expect(group).toHaveTextContent(text);
  },
  'Enterで、初めの結果を開く': async () => {
    finder().focus();
    await userEvent.keyboard('{Enter}');
  },
  '会話の「{}」が見えていて、そこにキーボードの位置がある': async (_w, text) =>
    await waitFor(() => {
      const box = log().getBoundingClientRect();
      const line = one('#msg-wanted');
      const at = line.getBoundingClientRect();
      void expect(line).toHaveTextContent(text);
      void expect(line).toHaveFocus();
      void expect(at.top).toBeGreaterThanOrEqual(box.top);
      void expect(at.top).toBeLessThan(box.bottom);
    }, SLOW),
  '検索の結果の「{}」を選ぶ': async (_w, text) =>
    await userEvent.click(await screen.findByRole('option', { name: new RegExp(text) }, SLOW)),
  '右の詳細に、作業「{}」が開く': async (_w, title) =>
    await waitFor(
      () => expect(within(pane()).getByRole('heading', { name: title })).toBeVisible(),
      SLOW,
    ),
  下の矢印キーを押す: async () => await userEvent.keyboard('{ArrowDown}'),
  '検索の結果の{}件目が選ばれている': async (_w, n) =>
    await waitFor(() =>
      expect(found().map((o) => o.getAttribute('aria-selected'))[Number(n) - 1]).toBe('true'),
    ),
  '検索の窓は閉じ、入力欄に「{}」が残っている': async (w, text) => {
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);
    await expect(composer(w)).toHaveValue(text);
    await expect(composer(w)).toHaveFocus();
  },
  '「{}」に、「{}」が「{}」と書いてある': async (w, name, key, does) => {
    const part = within(await w.canvas.findByRole('region', { name }, SLOW));
    const line = part.getByText(key.replace('＋', '+')).closest('div');
    await expect(line).toHaveTextContent(does);
  },
  // ファイルを渡す
  'ファイル「{}」を選んで添付する': async (w, name) => await attachFile(w, name, 10),
  '{}MBのファイル「{}」を選んで添付する': async (w, mb, name) =>
    await attachFile(w, name, Number(mb) * 1024 * 1024),
  '入力欄に、画像だけを貼り付ける': async (w) => await paste(w, [await picture()]),
  '入力欄に、文「{}」と画像の両方を持つ内容を貼り付ける': async (w, text) =>
    await paste(w, [await picture()], text),
  '入力欄に、添付「{}」がある': async (_w, name) =>
    await waitFor(() => expect(one('.composer .attached')).toHaveTextContent(name), SLOW),
  '入力欄に、添付「{}」の画像が見える': async (w, name) => {
    const image = await within(one('.composer')).findByRole('img', { name }, SLOW);
    await waitFor(() => expect(image).toBeVisible());
    await expect(w.client.handed).toHaveLength(1);
  },
  '入力欄に、添付はない': async () =>
    await waitFor(() => expect(document.querySelector('.composer .attached')).toBeNull(), SLOW),
  '「{}」が、添付1件と一緒に送信される': async (_w, text) =>
    await waitFor(
      () => expect(sent('say').at(-1)).toEqual({ project: 'j1', text, files: ['f1'] }),
      SLOW,
    ),
  '会話の「{}」に、画像「{}」が見える': async (_w, text, name) =>
    await waitFor(() => {
      const mine = [...log().querySelectorAll('.me')].find((e) => e.textContent.includes(text));
      if (!(mine instanceof HTMLElement)) throw new Error(`「${text}」がありません`);
      void expect(within(mine).getByRole('img', { name })).toBeVisible();
    }, SLOW),
  '会話の画像「{}」を押す': async (_w, name) =>
    await userEvent.click(within(log()).getByRole('button', { name: `画像を拡大: ${name}` })),
  '「{}」の窓に、画像が大きく出る': async (_w, name) => {
    const dialog = within(await screen.findByRole('dialog', { name }, SLOW));
    await expect(await dialog.findByRole('img', { name }, SLOW)).toBeVisible();
  },
  'ファイル「{}」を、会話の上まで引いてくる': async (_w, name) => {
    await drag('dragenter', new File(['中身'], name));
  },
  引いてきたファイルを放す: async () => {
    await drag('drop', new File(['中身'], '仕様.pdf'));
  },
  // 見ていない返事
  'メインセッションの返事「{}」を見た': async (w, text) => {
    w.client.change((v) => ({ ...v, msgs: [...v.msgs, said({ id: 'first', text })] }));
    await isShown(log, text);
    await sawAll(w);
  },
  '会話が長く、いちばん下まで見た': async (w) => {
    w.client.change((v) => ({ ...v, msgs: talk(60) }));
    await waitFor(() => expect(leftBelow(log())).toBeLessThan(3), SLOW);
    await sawAll(w);
  },
  'プロジェクト「{}」は、作ってから、まだ会話を見ていない': (w, name) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.name === name ? { ...p, seen: '' } : p)),
    })),
  '会話の「ここから新しい返事」の線は、「{}」の上にある': async (_w, below) =>
    await waitFor(() => {
      const [line, after] = [
        within(log()).getByText('ここから新しい返事'),
        within(log()).getByText(below),
      ].map((e) => e.getBoundingClientRect().top);
      void expect(line).toBeLessThan(after ?? 0);
    }, SLOW),
  別のアプリのウィンドウに移る: (w) => w.shell.look(false),
  アプリの画面に戻る: (w) => w.shell.look(true),
  'メインセッションの返事「{}」が届く': async (w, text) => {
    w.client.change((v) => ({ ...v, msgs: [...v.msgs, said({ text })] }));
    await isShown(log, text);
  },
  '会話の「ここから新しい返事」の線は、「{}」と「{}」の間にある': async (_w, above, below) =>
    await waitFor(() => {
      const [before, line, after] = [
        within(log()).getByText(above),
        within(log()).getByText('ここから新しい返事'),
        within(log()).getByText(below),
      ].map((e) => e.getBoundingClientRect().top);
      void expect(line).toBeGreaterThan(before ?? 0);
      void expect(line).toBeLessThan(after ?? 0);
    }, SLOW),
  '「{}」まで見たことが、アプリに伝わる': async (w, text) =>
    await waitFor(async () => {
      const v = await w.client.view('j1');
      const id = v.msgs.find((m) => m.text === text)?.id;
      void expect(sent('setSeen').at(-1)).toEqual({ project: 'j1', id });
    }, SLOW),
  '「{}」まで見たことは、まだアプリに伝わっていない': async (w, text) => {
    await new Promise((next) => {
      setTimeout(next, 300);
    });
    const v = await w.client.view('j1');
    const id = v.msgs.find((m) => m.text === text)?.id;
    await expect(sent('setSeen').at(-1)).not.toEqual({ project: 'j1', id });
  },
  '会話に、「{}」の線はない': async (_w, text) =>
    await waitFor(() => expect(within(log()).queryByText(text)).toBeNull(), SLOW),
  '会話の「{}」の線が、見えている所の上のほうにある': async (_w, text) =>
    await waitFor(() => {
      const line = within(log()).getByText(text).getBoundingClientRect();
      const box = log().getBoundingClientRect();
      void expect(line.top).toBeGreaterThanOrEqual(box.top);
      void expect(line.top).toBeLessThan(box.top + 60);
    }, SLOW),
  'プロジェクト「{}」に、見ていない返事が{}件ある': (w, name, n) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.name === name ? { ...p, fresh: Number(n) } : p)),
    })),
  '左のツリーの「{}」に「{}」と出る': async (_w, title, text) =>
    await waitFor(() => expect(treeRow(title)).toHaveTextContent(text), SLOW),
  'ホームのプロジェクト「{}」に「{}」と出る': async (w, name, text) => {
    const list = within(await w.canvas.findByRole('region', { name: 'プロジェクト' }, SLOW));
    await expect(list.getByRole('button', { name: new RegExp(`^${name}`) })).toHaveTextContent(
      text,
    );
  },
  '会話の記録は、いちばん下が見えている': async () =>
    await waitFor(() => expect(leftBelow(log())).toBeLessThan(3), SLOW),
  '作業「{}」が、長く話している': (w, title) => {
    addTask(w.client, { title, talk: talkOf('') });
    w.client.change((v) => ({ ...v, msgs: talk(60).map((m) => ({ ...m, ...from('t1') })) }));
  },
  '作業の会話に、考えた内容の付いた長い返事が、2つ続けて届く': async (w) => {
    await waitFor(() => expect(leftBelow(paneLog())).toBeLessThan(3), SLOW);
    // 記録が上限まであると、新しい分だけ古い分が減り、数は変わらない
    for (const n of [1, 2]) {
      const text = `${n}つ目の長い返事です。\n\n${Array(12).fill('返事の続きです。').join('\n\n')}`;
      w.client.change((v) => ({
        ...v,
        msgs: [
          ...v.msgs.slice(1),
          said({ id: `new${n}`, text, thought: `th-${n}`, ...from('t1') }),
        ],
      }));
      await isShown(pane, `${n}つ目の長い返事です。`);
    }
  },
  長い返事が書き始められる: async (w) => {
    await waitFor(() => expect(log().querySelector('.thought pre')).toBeVisible(), SLOW);
    w.top = log().scrollTop;
    const live = Array(40).fill('返事の続きです。').join('\n\n');
    w.client.change((v) => ({ ...v, main: v.main === null ? null : { ...v.main, live } }));
    await isShown(log, '返事の続きです。');
  },
  '会話の、見えている所は動いていない': async (w) => await expect(log().scrollTop).toBe(w.top),
  '会話に、「{}」が閉じて出ている': async (_w, title) =>
    await waitFor(() => void expect(thoughtIn(log(), title).open).toBe(false), SLOW),
  '会話の「{}」を押す': async (_w, title) => {
    await waitFor(() => thoughtIn(log(), title), SLOW);
    await userEvent.click(within(thoughtIn(log(), title)).getByText(title));
  },
  '詳細の会話の「{}」を開く': async (_w, title) =>
    await userEvent.click(within(thoughtIn(pane(), title)).getByText(title)),
  '会話に、「{}」が見える': async (_w, text) => await isShown(log, text),
  '考えた内容は、まだ読みに行っていない': async (w) => await expect(w.client.read).toEqual([]),
  '会話に、「{}」は出ていない': async (_w, text) => {
    await waitFor(() => reply());
    await expect(shows(log(), text)).toBe(false);
  },
  '考えた内容の中に、リンクはない': async () =>
    await expect(within(one('.thought pre')).queryByRole('link')).toBeNull(),
  '作業「{}」が、「{}」と考えている': (w, title, text) => {
    w.client.thoughts.set('th2', text);
    addTask(w.client, {
      title,
      talk: { ...talkOf(''), thought: { id: 'th2', size: text.length } },
    });
  },
  '会話に、確認のカードは1枚もない': async () => await expect(cards()).toEqual([]),

  // 会話から分けた相談
  'メインセッションの返事「{}」から、分けて相談できる': (w, text) => {
    const message = said({ id: 'm0000900', who: 'main', to: 'user', text });
    w.client.change((v) => ({
      ...v,
      msgs: [...v.msgs, message],
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, forks: [message.id] } : p)),
    }));
  },
  'その返事までの会話での相談「{}」が、アプリに伝わる': async (_w, text) =>
    await waitFor(() =>
      expect(sent('askAside')).toEqual([{ project: 'j1', text, from: 'm0000900' }]),
    ),
  '分けた相談「{}」が、アプリに伝わる': async (_w, text) =>
    await waitFor(() => expect(sent('askAside')).toEqual([{ project: 'j1', text }])),
  '分けた相談に「{}」と返事が届く': (w, text) => {
    const aside = { id: 's1', state: 'ready', talk: [{ who: 'kiro', text }], why: '' } as const;
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) =>
        p.id === 'j1' ? { ...p, aside: { ...aside, talk: [...aside.talk] } } : p,
      ),
    }));
  },
  '分けた相談の終わりが、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('closeAside')).toEqual([{ project: 'j1' }])),
  // Claude Codeのhooks
  'Claude Codeのhooksを使う印は、付いていない': async (w) =>
    await expect(
      await w.canvas.findByRole('checkbox', { name: /^Claude Codeのhooksを使う/ }),
    ).not.toBeChecked(),
  'Claude Codeのhooksを使う印を付ける': async (w) =>
    await userEvent.click(
      await w.canvas.findByRole('checkbox', { name: /^Claude Codeのhooksを使う/ }),
    ),
  'Claude Codeのhooksの設定は、まだアプリに伝わっていない': async () =>
    await expect(sent('setSettings')).toEqual([]),
  'Claude Codeのhooksの設定「オン」が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('setSettings')).toEqual([{ claudeHooks: true }])),
  // コードの索引
  'コードの索引の設定「オン」が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('setSettings')).toEqual([{ code: true }])),
  'コードの索引を使うことにしてあり、メインセッションが動いている': (w) => {
    mainBack(w, {});
    w.client.change((v) => ({ ...v, settings: { ...v.settings, code: true } }));
  },
  // できるまで繰り返す
  '上限{}回で、できるまで繰り返すセッションの追加が、アプリに伝わる': async (_w, rounds) =>
    await waitFor(() => {
      const [one, ...others] = sent('newSession');
      void expect(others).toEqual([]);
      void expect(one).toMatchObject({ rounds: Number(rounds) });
      void expect(one).not.toHaveProperty('flow');
    }),
  // 裏で動くコマンド
  'メインセッションが、裏で「{}」を動かしている': (w, title) =>
    mainBack(w, { backs: [{ id: 'b1', title, state: 'running', at: ago(40) }] }),
  'メインセッションの応答が、「{}」が終わるのを待っている': (w, title) =>
    mainBack(w, { front: [{ id: 'c1', title, status: 'in_progress' }] }),
  'メインセッションが裏で動かした「{}」が、失敗して終わっている': (w, title) => {
    const at = Date.now() - 100_000;
    const [start, end] = [at, at + 40_000].map((ms) => new Date(ms).toISOString());
    mainBack(w, {
      backs: [{ id: 'b1', title, state: 'failed', at: start ?? '', ended: end ?? '' }],
    });
  },
  'メインセッションの応答が、「{}」が終わるのを、{}秒待っている': (w, title, n) => {
    const tool = { id: 'c1', title, status: 'in_progress' as const };
    silent(w, Number(n), { tools: [tool], front: [tool] });
  },
  '作業「{}」が、裏で「{}」を動かしている': (w, title, command) =>
    addTask(w.client, {
      title,
      act: {
        ...acting('s1'),
        backs: [{ id: 'b1', title: command, state: 'running', at: ago(40) }],
      },
    }),
  '裏の「{}」の停止が、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('stopBack')).toEqual([{ project: 'j1', task: null, id: 'b1' }]),
    ),
  '「{}」を裏に回すことが、アプリに伝わる': async () =>
    await waitFor(() =>
      expect(sent('moveBack')).toEqual([{ project: 'j1', task: null, id: 'c1' }]),
    ),
  '時間のかかるコマンドの設定「オン」が、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('setSettings')).toEqual([{ backs: true }])),
  // 使うツール
  'KiroとClaude Codeの両方が見つかっている': (w) =>
    w.client.change((v) => ({
      ...v,
      tools: [
        { id: 'kiro', version: '3.14.0' },
        { id: 'claude', version: '2.1.358' },
      ],
    })),
  '使うツールに「claude」を選んである': (w) =>
    w.client.change((v) => ({ ...v, settings: { ...v.settings, tool: 'claude' } })),
  '前の版で、メインセッションのツールを選んである': (w) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, tool: 'kiro' } : p)),
    })),
  '窓に、「{}」とは出ていない': async (w, text) =>
    await expect(await w.canvas.findByRole('dialog')).not.toHaveTextContent(text),
  '使うツールを、まだ選んでいない': (w) =>
    w.client.change((v) => {
      const { tool: _tool, ...settings } = v.settings;
      return { ...v, settings };
    }),
  '窓の「{}」は押せない': async (w, name) =>
    await expect(
      within(await w.canvas.findByRole('dialog')).getByRole('button', { name }),
    ).toBeDisabled(),
  '窓で「{}」を選ぶ': async (w, name) => {
    const box = within(await w.canvas.findByRole('dialog'));
    await userEvent.click(box.getByRole('radio', { name }));
  },
  窓でEscを押す: async (w) => {
    await w.canvas.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
  },
  '窓の「{}」は選べず、「{}」と出ている': async (w, name, text) => {
    const box = within(await w.canvas.findByRole('dialog'));
    const radio = box.getByRole('radio', { name });
    await expect(radio).toBeDisabled();
    await expect(radio).toHaveAccessibleDescription(expect.stringContaining(text));
  },
  '「{}」という窓は出ていない': async (w, name) => {
    await w.canvas.findByRole('heading', { level: 1 });
    await expect(w.canvas.queryByRole('dialog', { name })).toBeNull();
  },
  'アプリ設定の「{}」を開く': openSettings,
  'アプリ設定の「{}」に切り替える': choosePart,
  '使うツール「{}」が、アプリに伝わる': async (_w, tool) =>
    await waitFor(() => expect(sent('setTool')).toEqual([{ tool }])),
  '使うツールは、アプリに伝わっていない': async (w) => {
    await waitFor(() => expect(w.canvas.queryByRole('dialog')).toBeNull());
    await expect(sent('setTool')).toEqual([]);
  },
  '「{}」という選択はない': async (w, label) =>
    await expect(w.canvas.queryByLabelText(label)).toBeNull(),
  '差分を読み込もうとすると、失敗する': (w) => {
    w.client.noDiff = true;
  },
  '差分を読み込めるようになり、「{}」を押す': async (w, name) => {
    w.client.noDiff = false;
    await press(w, name);
  },
  'ファイルの中身を読み込もうとすると、失敗する': (w) => {
    w.client.noContent = true;
  },
  'ファイルの中身を読み込めるようになり、「{}」を押す': async (w, name) => {
    w.client.noContent = false;
    await press(w, name);
  },
  '設定のワークスペース「{}」に、キーボードの位置がある': async (w, name) => {
    const box = (await w.canvas.findByRole('button', { name: `${name}の設定を編集` })).closest(
      'li',
    );
    await waitFor(() => expect(box).toHaveFocus(), SLOW);
  },
  // エージェントとスキル
  'エージェントの一覧を読もうとすると、失敗する': (w) => {
    w.noKit = 'フォルダを読めませんでした。';
    window.dispatchEvent(new Event('focus'));
  },
  'プロジェクトのフォルダとワークスペースに、エージェント、スキル、保存した指示がある': (w) => {
    const root = { place: null, where: 'プロジェクトのフォルダ', about: '', text: '', bad: '' };
    const back = { ...root, place: 'l1', where: 'backend', care: '' };
    const care =
      '確認なしで使える操作の指定があります。このアプリの確認に出ずに実行されることがあります。';
    w.kit = [
      { ...root, kind: 'agent', name: 'planner', about: '計画を立てる', care },
      { ...root, kind: 'agent', name: 'outside', bad: 'MCPの登録があります。', care: '' },
      { ...root, kind: 'prompt', name: 'review', text: '変更を見直してください。', care: '' },
      { ...back, kind: 'agent', name: 'api-writer', about: 'APIを書く' },
      { ...back, kind: 'skill', name: 'deploy', about: '出す手順' },
    ];
    // ファイルを足して、この画面に戻ってきた
    window.dispatchEvent(new Event('focus'));
  },
  'メインセッションのエージェントに「{}」を選んである': (w, agent) =>
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, agent } : p)),
    })),
  'メインセッションのエージェント「{}」が、アプリに伝わる': async (_w, agent) =>
    await waitFor(() => expect(sent('setAgent')).toEqual([{ project: 'j1', place: null, agent }])),
  'ワークスペース「{}」のエージェント「{}」が、アプリに伝わる': async (_w, _name, agent) =>
    await waitFor(() => expect(sent('setAgent')).toEqual([{ project: 'j1', place: 'l1', agent }])),
  '詳細に、「{}」の欄はない': async (_w, name) => {
    await waitFor(() => expect(pane()).toHaveTextContent('モデルとエフォート'), SLOW);
    await expect(within(pane()).queryByRole('region', { name })).toBeNull();
  },
  '入力欄に、「{}」の次の行から「{}」と入っている': async (w, one, two) =>
    await waitFor(() => expect(composer(w)).toHaveValue(`${one}\n${two}`), SLOW),
  // セッションIDと使用量
  'メインセッションの使用量が{}%で、内訳は返事が{}%、道具が{}%': (w, filled, replies, tools) =>
    mainChat(w, '3f0c2a7e-main', Number(filled), {
      parts: [
        { kind: 'replies', percent: Number(replies) },
        { kind: 'tools', percent: Number(tools) },
      ],
    }),
  'メインセッションの会話をまとめることが、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('pack')).toEqual([{ project: 'j1', task: null }])),
  'メインセッションが、会話をまとめ始める': (w) =>
    w.client.change((v) => ({ ...v, main: { ...acting('3f0c2a7e-main'), packing: true } })),
  '詳細から、「{}」がなくなる': async (_w, name) =>
    await waitFor(() => expect(within(pane()).queryByRole('button', { name })).toBeNull(), SLOW),
  メインセッションが応答を始める: (w) =>
    w.client.change((v) => ({
      ...v,
      main: acting('3f0c2a7e-main'),
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, main: 'running' } : p)),
    })),
  'メインセッションのコマンドの隔離が、設定されているのに動かせない': (w) =>
    mainChat(w, '3f0c2a7e-main', 42, { sandbox: 'unavailable' }),
  'メインセッションのIDが「{}」で、使用量が{}%': (w, id, filled) => mainChat(w, id, Number(filled)),
  'メインセッションのIDが「{}」で、使用量はまだ届いていない': (w, id) => mainChat(w, id, null),
  'メインセッションのIDが「{}」で、クレジットが{}、前回の応答が{}': (w, id, all, last) =>
    mainChat(w, id, 42, { credits: Number(all), lately: Number(last) }),
  '完了した作業「{}」で、クレジットを{}使っている': (w, title, credits) =>
    addTask(w.client, {
      title,
      state: 'done',
      chat: { id: 'old', filled: 10, credits: Number(credits) },
    }),
  '作業「{}」のツールが、古い会話を{}回、短くまとめている': (w, title, n) =>
    addTask(w.client, {
      title,
      act: acting('9b1d44c0-work'),
      chat: { id: '9b1d44c0-work', filled: 30, compacted: Number(n) },
    }),
  '作業「{}」のIDが「{}」で、使用量が{}%': (w, title, id, filled) =>
    addTask(w.client, { title, chat: { id, filled: Number(filled) }, act: acting(id) }),
  '停止した作業「{}」に、ID「{}」と使用量{}%の記録がある': (w, title, id, filled) =>
    addTask(
      w.client,
      { title, state: 'stopped', why: '停止した', chat: { id, filled: Number(filled) } },
      true,
    ),
  '作業「{}」のワークフローで、段「{}」が、ID「{}」と使用量{}%で動いている': (
    w,
    title,
    name,
    id,
    filled,
  ) => {
    const step = { id: 's2', title: name, state: 'running' as const };
    const run = {
      id: 'wf1',
      name: 'x',
      question: '',
      asker: '',
      at: ago(60),
      ended: '',
      state: 'running' as const,
      steps: [{ ...step, agent: 'wf-coder' }],
    };
    const steps = [{ ...step, text: '直しています。', marks: [] }];
    addTask(w.client, {
      title,
      flow: { approved: false, run },
      talk: { ...talkOf(''), canCut: false, steps },
      act: acting('9b1d44c0-work'),
      chat: { id: '9b1d44c0-work', filled: 18 },
      stepChats: { s2: { id, filled: Number(filled) } },
    });
  },
  '詳細の「{}」に、「{}」と「{}」が出ている': async (_w, name, ...texts) => {
    const box = await within(pane()).findByRole('region', { name }, SLOW);
    for (const text of texts) await isShown(() => box, text);
  },
  '詳細に、「{}」だけの文は出ていない': async (_w, text) =>
    await expect(within(pane()).queryByText(text)).toBeNull(),

  // 返答の表示
  'メインセッションの返答「{}」がある': (w, text) => {
    if (w.copying) clipboard(async (copied) => await Promise.resolve(void w.copied.push(copied)));
    replies(w, text);
    w.title = document.title;
  },
  'メインセッションが、「{}」まで書いている': (w, text) => {
    writing(w, lines(text));
    w.client.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.id === 'j1' ? { ...p, asideBar: 'busy' as const } : p)),
    }));
  },
  'メインセッションの返答の続き「{}」が届く': async (w, more) => {
    await waitFor(() => reply());
    writing(w, `${(await w.client.view('j1')).main?.live ?? ''}${lines(more)}`);
  },
  'メインセッションが、幅の広い表とコードを書いている': (w) => replies(w, WIDE),
  'ブラウザーが、コピーを許していない': (w) => {
    w.copying = false;
    clipboard(async () => await Promise.reject(new Error('NotAllowedError')));
  },
  '返答に、見出し「{}」がある': async (_w, name) =>
    await waitFor(() => expect(within(reply()).getByRole('heading', { name })).toBeVisible(), SLOW),
  '返答に、太字の「{}」がある': async (_w, text) =>
    await expect(within(reply()).getByText(text, { selector: 'strong' })).toBeVisible(),
  '返答に、項目「{}」と「{}」の箇条書きがある': async (_w, ...names) => {
    const items = within(within(reply()).getByRole('list')).getAllByRole('listitem');
    await expect(items.map((li) => li.textContent.trim())).toEqual(names);
  },
  '返答に、「{}」や「{}」は出ていない': async (_w, ...marks) => {
    for (const mark of marks) await expect(reply().textContent).not.toContain(mark);
  },
  '返答に、列「{}」と「{}」の表がある': async (_w, ...names) => await hasTable(reply, names),
  '詳細の返答に、見出し「{}」と、列「{}」と「{}」の表がある': async (_w, name, ...names) => {
    await hasTable(() => replyIn(pane()), names);
    await expect(within(replyIn(pane())).getByRole('heading', { name })).toBeVisible();
  },
  '詳細の結果に、列「{}」と「{}」の表がある': async (_w, ...names) =>
    await hasTable(() => within(pane()).getByRole('region', { name: '結果' }), names),
  '表の「{}」の行に、「{}」と出ている': async (_w, head, text) => {
    const row = within(reply()).getByRole('row', { name: new RegExp(`^${head}`) });
    await expect(within(row).getByRole('cell', { name: text })).toBeVisible();
  },
  '「{}」だけがコピーされる': async (w, text) =>
    await waitFor(() => expect(w.copied).toEqual([lines(text)])),
  '返答に、「{}」と「{}」が、別の行に出ている': async (_w, ...texts) =>
    await waitFor(() => {
      const [p] = reply().querySelectorAll('p');
      void expect(p?.innerText ?? p?.textContent).toBe(texts.join('\n'));
    }, SLOW),
  '返答に、「{}」というパスが出ている': async (_w, path) =>
    await waitFor(() => expect(reply().textContent).toContain(path), SLOW),
  '返答に、コード「{}」が出ている': async (_w, code) =>
    await waitFor(
      () => expect(reply().querySelector('pre')?.textContent.trimEnd()).toBe(lines(code)),
      SLOW,
    ),
  '返答に、コードは出ていない': async () =>
    await expect(reply().querySelector('pre, code')).toBeNull(),
  '返答に、「{}」という文字がそのまま出ている': async (_w, text) =>
    await waitFor(() => expect(reply().textContent).toContain(text), SLOW),
  '返答に、画像、スクリプト、埋め込みはない': async () => {
    await waitFor(() => reply(), SLOW);
    const active = 'img, script, iframe, object, embed, video, audio, style, link, form';
    await expect(reply().querySelector(active)).toBeNull();
  },
  '画面の題名は「{}」になっていない': async (w, title) => {
    await expect(document.title).toBe(w.title);
    await expect(document.title).not.toBe(title);
  },
  '返答のリンク「{}」の行き先は「{}」': async (_w, name, to) =>
    await expect(await linkOf(name)).toHaveAttribute('href', to),
  '返答のリンク「{}」に、サイトの名前「{}」が出ている': async (_w, name, host) =>
    await expect(await linkOf(name)).toHaveTextContent(host),
  '返答のリンクは、どれも別のタブで開き、この画面のことを伝えない': async () => {
    for (const a of within(reply()).getAllByRole('link')) {
      await expect(a).toHaveAttribute('target', '_blank');
      await expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    }
  },
  '返答に、リンクは1つもない': async () => {
    await waitFor(() => reply(), SLOW);
    await expect(reply().querySelector('a')).toBeNull();
  },
  '表とコードは、キーボードでも横に動かせる': async () => {
    await waitFor(() => expect(reply().querySelectorAll('.scroller')).toHaveLength(2), SLOW);
    const boxes = [...reply().querySelectorAll<HTMLElement>('.scroller')];
    for (const box of boxes) {
      await expect(box.scrollWidth).toBeGreaterThan(box.clientWidth);
      await waitFor(() => expect(box.tabIndex).toBe(0));
    }
  },
};
