// サンプルの値と、このアプリの代わりをするClient。
import type { Decorator } from '@storybook/react-vite';
import type { ReactElement } from 'react';
import { fn } from 'storybook/test';
import type {
  Advice,
  FixedTalk,
  FixedView,
  DeletePreview,
  Area,
  Ask,
  AttachedFile,
  FileContent,
  Found,
  FoundAll,
  Message,
  Check,
  GuideKind,
  GuideView,
  LearnLook,
  Look,
  ModelItem,
  Op,
  OpResult,
  Ops,
  PlaceView,
  ProjectView,
  TaskView,
  TermEvent,
  TreeTask,
  Turn,
  View,
} from '../../src/shared/types.ts';
import { loosened, rangeOf } from '../../src/shared/range.ts';
import { FIXED, fixedFor } from '../../src/shared/fixed.ts';
import type { FixedId } from '../../src/shared/fixed.ts';
import { GUIDE_MAX } from '../../src/shared/guides.ts';
import { TOOLS } from '../../src/shared/tools.ts';
import { dig } from '../../src/server/common/json.ts';
import { ClientContext, Refused } from '../../src/ui/common/client.ts';
import type { Client, Past } from '../../src/ui/common/client.ts';
import { placeName } from '../../src/ui/common/select.ts';

export const ago = (seconds: number): string => new Date(Date.now() - seconds * 1000).toISOString();

export const place = (o: Partial<PlaceView> = {}): PlaceView => ({
  id: 'l1',
  project: 'j1',
  name: 'backend',
  dir: 'C:\\work\\backend',
  git: { top: 'C:\\work\\backend', sub: '', base: 'main' },
  size: null,
  about: '注文のAPI',
  prepare: 'npm ci',
  test: 'npm test',
  notes: [],
  disk: { found: true, kiro: true, claude: false },
  ...o,
});

export const plainPlace = (o: Partial<PlaceView> = {}): PlaceView =>
  place({
    id: 'l2',
    name: '打ち合わせメモ',
    dir: 'D:\\資料\\打ち合わせメモ',
    git: null,
    size: { files: 42, bytes: 3_400_000, tooLarge: false, big: [] },
    about: '',
    prepare: '',
    test: '',
    disk: { found: true, kiro: false, claude: false },
    ...o,
  });

export const look = (o: Partial<Look> = {}): Look => ({
  dir: 'C:\\work\\frontend',
  name: 'frontend',
  git: { top: 'C:\\work\\frontend', sub: '', base: 'main' },
  size: null,
  notes: [
    'コミットしていない変更が3件あります。作業用コピーには入りません。',
    '.kiroがあります。Kiroが読みます。',
  ],
  prepare: 'npm ci',
  test: 'npm test',
  ...o,
});

export const check = (o: Partial<Check> = {}): Check => ({
  test: { ok: true, out: 'テスト合格\n', cmd: 'npm test', ms: 900 },
  files: [{ file: 'src/orders.js', add: 1, del: 1, origin: 'kiro', undone: false }],
  log: [{ hash: 'a1b2c3d', subject: '配送日を返す' }],
  head: 'a1b2c3d4e5f6',
  dirty: [],
  notes: [],
  at: ago(5),
  ...o,
});

export const task = (o: Partial<TaskView> = {}): TaskView => ({
  id: 't1',
  project: 'j1',
  place: 'l1',
  look: null,
  kind: 'work',
  title: '注文APIに配送日を足す',
  goal: 'toJsonでdeliveryDateを返す。値がなければnullにする。',
  done: 'テストが通ること',
  state: 'running',
  why: '',
  remember: [],
  agreed: null,
  proposal: null,
  report: null,
  result: '',
  check: null,
  checking: false,
  prep: null,
  warn: '',
  begun: true,
  merged: '',
  halt: null,
  after: null,
  area: 'f1',
  since: ago(80),
  at: ago(80),
  act: null,
  talk: null,
  asking: false,
  ...o,
});

export const area = (o: Partial<Area> = {}): Area => ({
  id: 'f1',
  project: 'j1',
  place: 'l1',
  mode: 'worktree',
  dir: 'C:\\Users\\me\\kw\\f1-a3f2c1',
  cwd: 'C:\\Users\\me\\kw\\f1-a3f2c1',
  branch: 'kiro/f1-a3f2c1',
  base: '0f0f0f',
  copied: [],
  prepared: true,
  bytes: 0,
  gone: false,
  ...o,
});

export const plainArea = (o: Partial<Area> = {}): Area => {
  const dir = plainPlace().dir;
  return area({ place: 'l2', mode: 'plain', dir, cwd: dir, branch: '', bytes: 3_400_000, ...o });
};

export const ask = (o: Partial<Ask> = {}): Ask => ({
  id: 'a1',
  actor: 't1',
  project: 'j1',
  label: 'backend',
  title: 'git add -A',
  command: 'git add -A',
  cwd: 'C:\\Users\\me\\kw\\f1-a3f2c1',
  files: [],
  care: [],
  ...(o.command === null
    ? {}
    : { learn: { parts: [{ exact: 'git add -A', wider: 'git add *' }], whole: false, bar: '' } }),
  detail: '{}',
  at: ago(12),
  ...o,
});

/** Kiroから受け取った、モデルの一覧 */
export const MODELS: ModelItem[] = [
  { id: 'auto', name: 'Auto', rate: 1, levels: [], standard: '' },
  { id: 'a', name: 'モデルA', rate: 1, levels: ['low', 'medium', 'high'], standard: 'medium' },
  { id: 'b', name: 'モデルB', rate: 2.2, levels: ['low', 'high', 'max'], standard: 'high' },
  { id: 'c', name: 'モデルC', rate: 0.3, levels: [], standard: '' },
];

export const project = (o: Partial<ProjectView> = {}): ProjectView => ({
  id: 'j1',
  name: 'ECサイト',
  jobs: [{ id: 'k1', title: '注文に配送日を足して' }],
  dir: 'C:\\Users\\me\\kiro-projects\\ec-site',
  main: 'idle',
  mainWhy: '',
  agreement: null,
  question: null,
  finish: null,
  started: true,
  hidden: false,
  at: ago(900),
  waiting: 0,
  live: 0,
  fresh: 0,
  auto: false,
  advice: null,
  disk: { found: true, kiro: false, claude: false },
  ...o,
});

export const turn = (o: Partial<Turn> = {}): Turn => ({
  id: 't1',
  project: 'j1',
  projectName: 'ECサイト',
  task: 't1',
  kind: 'task',
  label: '確認待ち',
  title: 'backend: 注文APIに配送日を足す',
  since: ago(80),
  ...o,
});

/** サンプルの作業から、横のツリーの分を作る */
const treeOf = (o: Partial<View>): TreeTask[] =>
  (o.tasks ?? [])
    .filter((t) => t.state !== 'dropped')
    .map((t) => ({
      ...t,
      job: t.job ?? 'k1',
      place: placeName(t, o.places ?? [place()]),
      placeId: t.place,
    }));

export const view = (o: Partial<View> = {}): View => ({
  tree: treeOf(o),
  treePlaces: o.places ?? [place(), plainPlace()],
  rev: 1,
  of: 'j1',
  cut: { tasks: [], jobs: [], files: false },
  closing: false,
  temporary: false,
  practice: false,
  sample: false,
  examples: [],
  settings: {
    id: 'settings',
    max: 2,
    hooks: true,
    backs: false,
    code: false,
    wtRoot: 'C:\\Users\\me\\kw',
    root: 'C:\\Users\\me\\kiro-projects',
    sendKey: 'enter',
    pane: 420,
    tree: true,
    pick: { model: 'auto', effort: 'medium' },
    tool: 'kiro',
    theme: dig(import.meta.env, 'VITE_KM_THEME') === 'dark' ? 'dark' : 'light',
  },
  ruleSet: { rules: [], sources: [] },
  models: {},
  tools: [{ id: 'kiro', version: '3.14.0' }],
  logDir: 'C:\\Users\\me\\AppData\\Local\\kiro-manager\\data\\kiro-log',
  riskyDir: null,
  rootKept: null,
  windows: true,
  projects: [project()],
  shelf: [],
  turns: [],
  requests: [],
  asks: [],
  places: [place(), plainPlace()],
  tasks: [],
  plans: [],
  main: null,
  msgs: [
    {
      id: 'm1',
      project: 'j1',
      who: 'user',
      to: 'main',
      text: '注文に配送日を足して。APIと画面の両方に必要です。',
      bad: '',
      at: ago(600),
    },
    {
      id: 'm2',
      project: 'j1',
      who: 'main',
      to: 'user',
      text: 'まず、両方が合わせるAPI契約を決めます。',
      bad: '',
      at: ago(580),
    },
  ],
  older: 0,
  perms: [],
  permsLeft: 0,
  areas: [area()],
  terms: [],
  shells: ['PowerShell 7', 'Windows PowerShell', 'cmd', 'Git Bash', 'WSL: Ubuntu'],
  running: 1,
  kept: 3_400_000,
  ...o,
});

/** 削除する前に見せるもの。何も失われない時 */
export const deletion = (o: Partial<DeletePreview> = {}): DeletePreview => ({
  stamp: 'a:b',
  running: 0,
  terms: 0,
  msgs: 12,
  jobs: 2,
  tasks: 3,
  plans: 0,
  perms: 5,
  copies: [],
  backups: [],
  places: [{ name: 'backend', dir: 'C:\\work\\backend' }],
  folder: { dir: 'C:\\Users\\me\\kiro-projects\\ec-site', why: '', files: 2, names: ['メモ.txt'] },
  ...o,
});

export const DIFF = `@@ -1,5 +1,5 @@
 // 注文の一覧を返す
 export function toJson(o) {
-  return { id: o.id, name: o.name };
+  return { id: o.id, name: o.name, deliveryDate: o.deliveryDate ?? null };
 }
`;

/** 操作の名前と引数を記録する。テストはこれを見て、何を頼んだかを確かめる */
export const calls = fn<(op: Op, args: unknown) => void>().mockName('このアプリへの操作');

type Answers = { [K in Op]?: (args: Ops[K]) => OpResult<K> };

export interface FakeOptions {
  /** 操作ごとの返事。書かなければ空の結果を返す */
  answers?: Answers;
  diff?: string;
  past?: Past;
  view?: View;
}

export const refuse = (error: string, field?: string): never => {
  throw new Refused(error, 409, field);
};

/** 前の版で書き換えた時の、初めの内容 */
const OLD = '- 前の決まり。\n';

/** 指示の保存と読み出しを、本物と同じ決まりで真似る */
export class FakeGuides {
  readonly #first = { main: '1つだけ頼む。', task: '推測しない。' };
  readonly saved: Record<GuideKind, { base: string | null; from: string; extra: string }> = {
    main: { base: null, from: '', extra: '' },
    task: { base: null, from: '', extra: '' },
  };

  rewrite(base: string, old = false): void {
    this.saved.main = { base, from: old ? OLD : this.#first.main, extra: '' };
  }

  /** 書き換えた、アプリが入れる部分 */
  readonly fixed = new Map<FixedId, { text: string; from: string }>();
  readonly #firstFixed = (id: FixedId): string =>
    id.endsWith('-role') ? `${FIXED[id].kind}として働く。` : `${FIXED[id].name}の初めの内容。`;

  rewriteFixed(id: FixedId, text: string, old = false): void {
    this.fixed.set(id, { text, from: old ? OLD : this.#firstFixed(id) });
  }

  #fixed(kind: GuideKind): FixedView[] {
    return fixedFor(kind, TOOLS.kiro.can).map((id) => {
      const own = this.fixed.get(id);
      const first = this.#firstFixed(id);
      return {
        id,
        text: own?.text ?? first,
        first,
        own: own !== undefined,
        before: own !== undefined && own.from !== first ? own.from : null,
      };
    });
  }

  #view(kind: GuideKind): GuideView {
    const { base, from, extra } = this.saved[kind];
    const first = this.#first[kind];
    const parts = [
      { text: `${kind}として働く。` },
      { slot: 'base' as const, head: '進め方:' },
      { slot: 'extra' as const, head: '追加:' },
      { text: '枠の形で報告する。' },
    ];
    return {
      base: base ?? first,
      extra,
      first,
      own: base !== null,
      before: base !== null && from !== first ? from : null,
      samples:
        kind === 'main'
          ? [{ name: 'メインセッション', parts }]
          : [
              { name: 'Gitあり', parts: [...parts, { text: 'コミットする。' }] },
              { name: '調査だけ', parts: [...parts, { text: '何も変えない。' }] },
            ],
      fixed: this.#fixed(kind),
    };
  }

  readonly answers: NonNullable<FakeOptions['answers']> = {
    guides: () => ({ main: this.#view('main'), task: this.#view('task') }),
    setGuide: ({ kind, base, extra }) => {
      for (const [field, text] of Object.entries({ base, extra }))
        if (text.length > GUIDE_MAX) refuse('4,000文字までにしてください。', field);
      const first = this.#first[kind];
      this.saved[kind] = { base: base === first ? null : base, from: first, extra };
      return {};
    },
    setFixed: ({ id, text }) => {
      if (text === null) this.fixed.delete(id);
      else this.fixed.set(id, { text, from: this.#firstFixed(id) });
      return {};
    },
  };
}

/** Kiroの案の例 */
export const ADVICE: NonNullable<Advice['plan']> = {
  range: rangeOf({ range: { delete: 'allow' } }),
  rules: [{ capability: 'shell', effect: 'deny', match: ['git tag *'], exclude: [] }],
};
export const adviceOf = (text: string, plan: Advice['plan']): Advice => ({
  id: 'x1',
  state: plan === null ? 'failed' : 'ready',
  talk: [
    { who: 'me', text },
    ...(plan === null
      ? []
      : [{ who: 'kiro' as const, text: '整理は任せ、外への通信は確認のままにしました。' }]),
  ],
  why: plan === null ? '案を読み取れませんでした（枠がない）。何も変えていません。' : '',
  plan,
});

/** 書き直したルールの調べ方の真似。「*」だけを使えるようにする */
function lookFake(commands: readonly string[], patterns: readonly string[]): LearnLook {
  const fits = (c: string): boolean =>
    patterns.some((p) => (p.endsWith('*') ? c.startsWith(p.slice(0, -1)) : c === p));
  const missed = commands.filter((c) => !fits(c));
  return {
    missed,
    works: missed.length === 0,
    why: '',
    samples: ['npm run build', 'npm run dev'].filter((c) => fits(c) && !commands.includes(c)),
    wide: patterns.includes('*') ? ['rm -r src', 'npm publish'] : [],
  };
}

/** 頼まれたことを覚え、決めたとおりに答える。viewを変えると、待っている画面に届く */
export class FakeClient implements Client {
  #view: View;
  readonly #o: FakeOptions;
  #waiting: (() => void)[] = [];
  /** つながらない時の真似 */
  lost = false;
  /** 鍵（401）か版（426）が違うと断る真似 */
  refusal: number | null = null;
  /** 相談で、読み取れない案が返る真似 */
  badAdvice = false;

  constructor(o: FakeOptions = {}) {
    this.#o = {
      ...o,
      answers: {
        ...new FakeGuides().answers,
        findRules: () => ({ files: [] }),
        kit: () => ({ items: [] }),
        memories: () => ({ items: [] }),
        lookCode: () => ({ ok: true, why: '', servers: [], started: false }),
        backOut: () => ({ text: '' }),
        merged: () => ({ missing: [] }),
        mergedAll: () => ({ missing: [] }),
        permit: () => ({ done: true, wide: [] }),
        lookLearn: ({ id, patterns }) => {
          const parts =
            this.#view.asks.find((a) => a.id === id)?.learn?.parts ?? ask().learn?.parts;
          return lookFake(
            (parts ?? []).map((p) => p.exact),
            patterns,
          );
        },
        askAdvice: ({ project: of, text, plan: last }) => {
          const plan = this.badAdvice ? null : (last ?? ADVICE);
          this.change((v) => ({
            ...v,
            projects: v.projects.map((p) =>
              p.id === of ? { ...p, advice: adviceOf(text, plan) } : p,
            ),
          }));
          return {};
        },
        askFixed: ({ project: of, id, now, text }) => {
          const fixedTalk: FixedTalk = {
            id: 'x2',
            item: id,
            state: this.badAdvice ? 'failed' : 'ready',
            talk: [
              { who: 'me', text },
              ...(this.badAdvice
                ? []
                : [{ who: 'kiro' as const, text: '終わりに1行足しました。' }]),
            ],
            why: this.badAdvice ? '案を読み取れませんでした（枠がない）。何も変えていません。' : '',
            plan: this.badAdvice ? null : `${now}\n英語で答えてください。`,
          };
          this.change((v) => ({
            ...v,
            projects: v.projects.map((p) => (p.id === of ? { ...p, fixedTalk } : p)),
          }));
          return {};
        },
        closeFixed: ({ project: of }) => {
          this.change((v) => ({
            ...v,
            projects: v.projects.map((p) => {
              if (p.id !== of) return p;
              const { fixedTalk: _gone, ...rest } = p;
              return rest;
            }),
          }));
          return {};
        },
        closeAdvice: ({ project: of }) => {
          this.change((v) => ({
            ...v,
            projects: v.projects.map((p) => (p.id === of ? { ...p, advice: null } : p)),
          }));
          return {};
        },
        lookRange: ({ range, rules }) => ({
          loose: loosened(rangeOf({}), range),
          wide: [],
          samples: [
            { command: 'rm -r build', before: 'ask', after: range.delete },
            { command: 'curl https://example.com', before: 'ask', after: range.network },
            ...rules.map((r) => ({
              command: r.match.join('、').replaceAll('*', 'x'),
              before: 'ask' as const,
              after: r.effect,
            })),
          ],
        }),
        setRange: () => ({ saved: true, loose: [], wide: [] }),
        ...o.answers,
      },
    };
    this.#view = o.view ?? view();
  }

  change(next: (now: View) => View): void {
    this.#view = { ...next(this.#view), rev: this.#view.rev + 1 };
    for (const wake of this.#waiting.splice(0)) wake();
  }

  async view(project: string, rev?: number, signal?: AbortSignal): Promise<View> {
    if (rev === this.#view.rev) {
      await new Promise<void>((resolve) => {
        this.#waiting.push(resolve);
        signal?.addEventListener('abort', () => resolve());
      });
    }
    if (this.lost) throw new TypeError('Failed to fetch');
    if (this.refusal !== null) throw new Refused('断りました', this.refusal);
    // 本物と同じように、頼まれたプロジェクトの内容として渡す
    return { ...this.#view, of: project };
  }

  async diff(): Promise<string> {
    return await Promise.resolve(this.#o.diff ?? DIFF);
  }

  async past(): Promise<Past> {
    return await Promise.resolve(this.#o.past ?? { msgs: [], older: 0 });
  }

  /** 名前と会話だけを探す真似 */
  async find(query: string): Promise<FoundAll> {
    const words = query.split(/\s+/);
    const hit = (text: string): boolean => words.every((w) => text.includes(w));
    const of = { project: 'j1', projectName: 'ECサイト' };
    const v = this.#view;
    const said = [...this.before, ...v.msgs].filter((m) => hit(m.text));
    const items = [
      ...v.tasks
        .filter((t) => hit(t.title))
        .map((t): Found => ({ kind: 'task', id: t.id, ...of, text: t.title, at: t.since })),
      ...said
        .map((m): Found => ({ kind: 'message', id: m.id, ...of, text: m.text, at: m.at }))
        .slice(0, 20),
    ];
    return await Promise.resolve({ items, cut: said.length > 20 ? ['message'] : [] });
  }
  /** 画面に渡していない、古い会話 */
  before: Message[] = [];

  /** ターミナルに出ている文字と、見ている画面。打った文字は、そのまま出る */
  readonly #screens = new Map<string, { text: string; tell: Set<(e: TermEvent) => void> }>();
  #screenOf(id: string): { text: string; tell: Set<(e: TermEvent) => void> } {
    const made = this.#screens.get(id) ?? { text: '', tell: new Set() };
    this.#screens.set(id, made);
    return made;
  }
  /** シェルが出した文字 */
  prints(id: string, text: string): void {
    const screen = this.#screenOf(id);
    screen.text += text;
    for (const tell of screen.tell) tell({ kind: 'out', text });
  }
  async term(id: string, tell: (e: TermEvent) => void, signal: AbortSignal): Promise<void> {
    const screen = this.#screenOf(id);
    tell({ kind: 'start', cols: 40, rows: 10, text: screen.text, build: 26100 });
    screen.tell.add(tell);
    await new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => resolve());
    });
    screen.tell.delete(tell);
  }

  /** 考えた内容と、それを読んだ番号 */
  readonly thoughts = new Map<string, string>();
  readonly read: string[] = [];
  async thought(id: string): Promise<{ text: string; cut: boolean }> {
    this.read.push(id);
    return await Promise.resolve({ text: this.thoughts.get(id) ?? '', cut: false });
  }

  /** 渡されたファイル。番号は、渡された順 */
  readonly handed: File[] = [];
  async attach(_project: string, file: File): Promise<AttachedFile> {
    this.handed.push(file);
    const image = file.type.startsWith('image/');
    const { name, size } = file;
    return await Promise.resolve({
      id: `f${this.handed.length}`,
      name,
      size,
      ...(image ? { image } : {}),
    });
  }
  /** ファイルの中身。決めていなければ、短い文 */
  async content(_task: string, file: string): Promise<FileContent> {
    const text = file.endsWith('.md') ? '# 今週のまとめ\n\n- 配送日を足した\n' : 'const a = 1;\n';
    return await Promise.resolve({ path: `C:\\work\\api\\${file}`, text });
  }
  async given(_project: string, id: string): Promise<FileContent> {
    return await Promise.resolve({ path: `C:\\data\\attached\\${id}` });
  }
  async file(_project: string, id: string): Promise<Blob> {
    const file = this.handed[Number(id.slice(1)) - 1];
    if (file === undefined) throw new Refused('ありません', 404);
    return await Promise.resolve(file);
  }

  async do<K extends Op>(op: K, args: Ops[K]): Promise<OpResult<K>> {
    // 設定のページを開くだけで届く、読むだけの操作は数えない
    if (op !== 'findRules' && op !== 'kit') calls(op, args);
    const answer: Answers[K] | undefined = this.#o.answers?.[op];
    const result = answer === undefined ? ({} as OpResult<K>) : answer(args);
    return await Promise.resolve(result);
  }
}

export const withClient = (o: FakeOptions = {}): Decorator => {
  const client = new FakeClient(o);
  return function WithClient(Story): ReactElement {
    return (
      <ClientContext value={client}>
        <div className="stage">
          <Story />
        </div>
      </ClientContext>
    );
  };
};
