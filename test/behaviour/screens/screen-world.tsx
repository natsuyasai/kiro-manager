// 画面のシナリオの、途中の状態。アプリの代わりに答え、答えた後の画面の変わり方も真似る。
import { within } from 'storybook/test';
import type {
  Ask,
  DeletePreview,
  FileContent,
  Message,
  MoveLook,
  Op,
  OpResult,
  OpResults,
  Ops,
  ProjectView,
  Rule,
  RuleBody,
  RuleFile,
  RulePreview,
  RuleSet,
  TaskView,
  View,
} from '../../../src/shared/types.ts';
import { partsOf } from '../../../src/shared/trust.ts';
import {
  ago,
  deletion,
  DIFF,
  FakeClient,
  FakeGuides,
  look,
  MODELS,
  place,
  plainPlace,
  project,
  refuse,
  task,
  turn,
  view,
} from '../../support/fixtures.tsx';
import type { Past } from '../../../src/ui/common/client.ts';
import type { FakeOptions } from '../../support/fixtures.tsx';
import type { KitItem } from '../../../src/shared/kit.ts';
import { FakeBrowser, FakeShell } from '../../support/browser.ts';

export const now = (): string => new Date().toISOString();

export const said = (o: Partial<Message>): Message => ({
  id: `x${Math.random()}`,
  project: 'j1',
  who: 'main',
  to: 'user',
  text: '',
  bad: '',
  at: now(),
  ...o,
});

/** 頼まれた操作を記録し、本物のアプリと同じように、カードを1行の記録に変える */
class Acting extends FakeClient {
  /** 作ったプロジェクトが一覧に届くまでの時間 */
  delay = 0;
  /** 会話や指示の送信が届くまでの時間 */
  slow = 0;
  /** 答えた後に、すぐに届く次の許可 */
  next: Ask | null = null;
  text = DIFF;
  /** 差分を読み込めない */
  noDiff = false;
  /** ファイルの中身を読み込めない */
  noContent = false;
  /** 削除する前に見せるもの */
  loss = deletion();
  /** 削除しようとした時に、変わっている内容 */
  later: DeletePreview | null = null;

  /** 本物と同じように、開いているプロジェクトの分だけを渡す */
  override async view(id: string, rev?: number, signal?: AbortSignal): Promise<View> {
    const v = await super.view(id, rev, signal);
    const mine = (x: { project: string }): boolean => id === '' || x.project === id;
    const freshIn = (p: ProjectView): number => {
      const of = v.msgs.filter((m) => m.project === p.id);
      const at = of.findIndex((m) => m.id === p.seen);
      return of.slice(at + 1).filter((m) => m.who === 'main').length;
    };
    return {
      ...v,
      projects: v.projects.map((p) => (p.seen === undefined ? p : { ...p, fresh: freshIn(p) })),
      tasks: v.tasks.filter(mine),
      msgs: v.msgs.filter(mine),
      places: v.places.filter(mine),
    };
  }

  override async past(): Promise<Past> {
    return await Promise.resolve({ msgs: this.before, older: 0 });
  }

  override async diff(): Promise<string> {
    if (this.noDiff) throw new Error('接続が切れました。');
    return await Promise.resolve(this.text);
  }

  override async content(of: string, file: string): Promise<FileContent> {
    if (this.noContent) throw new Error('接続が切れました。');
    return await super.content(of, file);
  }

  override async do<K extends Op>(op: K, args: Ops[K]): Promise<OpResult<K>> {
    const result = await super.do(op, args);
    if ((op === 'say' || op === 'tell') && this.slow > 0)
      await new Promise((next) => {
        setTimeout(next, this.slow);
      });
    if (op === 'deleteProject') return this.#delete(args as Ops['deleteProject']) as OpResult<K>;
    this.#react({ op, args } as { [P in Op]: { op: P; args: Ops[P] } }[Op]);
    return (op === 'newProject' || op === 'newSession' ? { id: 'j9' } : result) as OpResult<K>;
  }

  #delete({ id, sure }: Ops['deleteProject']): OpResult<'deleteProject'> {
    const changed = sure && this.later !== null;
    this.loss = (changed ? this.later : null) ?? this.loss;
    if (changed) this.later = null;
    if (!sure || changed) return { preview: this.loss, changed, left: [] };
    const others = (p: { id: string }): boolean => p.id !== id;
    this.change((v) => ({
      ...v,
      projects: v.projects.filter(others),
      shelf: v.shelf.filter(others),
    }));
    return { preview: null, changed: false, left: [] };
  }

  #line(text: string, asked: string, of?: string): void {
    const m = said({
      who: 'manager',
      to: 'main',
      text,
      asked,
      ...(of === undefined ? {} : { task: of }),
    });
    this.change((v) => ({ ...v, msgs: [...v.msgs, m] }));
  }

  #answered(id: string, state: TaskView['state'], words: (title: string) => string): void {
    this.change((v) => {
      const t = v.tasks.find((x) => x.id === id);
      const asked = v.turns.find((x) => x.task === id)?.since ?? now();
      const m = said({ who: 'manager', to: 'main', text: words(t?.title ?? ''), asked, task: id });
      return {
        ...v,
        tasks: v.tasks.map((x) => (x.id === id ? { ...x, state } : x)),
        turns: v.turns.filter((x) => x.task !== id),
        msgs: [...v.msgs, m],
      };
    });
  }

  #settings(change: Partial<View['settings']>): void {
    this.change((v) => ({ ...v, settings: { ...v.settings, ...change } }));
  }

  #project(id: string, change: Partial<ProjectView>): void {
    this.change((v) => ({
      ...v,
      projects: v.projects.map((p) => (p.id === id ? { ...p, ...change } : p)),
    }));
  }

  #rules(project: string | null, next: (rules: Rule[]) => Rule[]): void {
    const change = (set: RuleSet = { rules: [], sources: [] }): RuleSet => ({
      ...set,
      rules: next(set.rules),
    });
    if (project === null) this.change((v) => ({ ...v, ruleSet: change(v.ruleSet) }));
    else
      this.change((v) => ({
        ...v,
        projects: v.projects.map((p) =>
          p.id === project ? { ...p, ruleSet: change(p.ruleSet) } : p,
        ),
      }));
  }
  #rule({ project, rule, sure }: Ops['saveRule']): void {
    if (rule.effect === 'allow' && !sure) return;
    this.#rules(project, (rules) => [...rules, { ...rule, id: `r${rules.length + 1}` }]);
  }

  #react(did: { [P in Op]: { op: P; args: Ops[P] } }[Op]): void {
    const { op, args } = did;
    if (op === 'permit') this.#permit(args);
    else if (op === 'approveStart')
      this.#answered(args.id, 'running', (t) => `作業「${t}」の開始を許可しました。`);
    else if (op === 'answer')
      this.#answered(args.id, 'running', (t) => `作業「${t}」に送信しました: ${args.text}`);
    else if (op === 'answerPlan')
      this.#answered(args.id, 'running', (t) =>
        args.yes
          ? `作業「${t}」の計画を承認しました。`
          : `作業「${t}」をワークフローを使わずに進めます。`,
      );
    else if (op === 'accept')
      this.#answered(args.id, 'done', (t) => `作業「${t}」の変更を承認しました。`);
    else if (op === 'approveAgreement')
      this.#answered(args.id, 'done', (t) => `「${t}」を共通仕様として承認しました。`);
    else if (op === 'resume')
      this.#answered(args.id, 'running', (t) => `作業「${t}」を再開しました。`);
    else if (op === 'dropTask')
      this.#answered(args.id, 'dropped', (t) => `「${t}」を中止しました。`);
    // 本物と同じように、止まりきるまでは、止めている途中として見せる
    else if (op === 'stop')
      this.change((v) => ({
        ...v,
        tasks: v.tasks.map((t) => (t.id === args.id ? { ...t, halt: '停止しました' } : t)),
      }));
    else if (op === 'undo')
      this.change((v) => ({
        ...v,
        tasks: v.tasks.map((t) =>
          t.id !== args.id || t.check === null
            ? t
            : {
                ...t,
                check: {
                  ...t.check,
                  files: t.check.files.map((f) =>
                    args.files.includes(f.file) ? { ...f, undone: true } : f,
                  ),
                },
              },
        ),
      }));
    else if (op === 'say') {
      const m = said({ who: 'user', to: 'main', text: args.text, ...this.#filesOf(args.files) });
      this.change((v) => ({
        ...v,
        msgs: [...v.msgs, m],
        turns: v.turns.filter((t) => t.kind !== 'question' || t.project !== args.project),
      }));
    } else if (op === 'keepGoing') {
      this.change((v) => ({ ...v, turns: [] }));
      this.#line('依頼の完了を確認済みにしました: 終わりました。', ago(30));
    } else if (op === 'setAuto') this.#project(args.project, { auto: args.on, autoTold: 'plain' });
    else if (op === 'setTrust') this.#project(args.project, partsOf(args.trust));
    else if (op === 'setRange') this.#project(args.project, { range: args.range });
    else if (op === 'setAutoKeep') this.#project(args.project, { autoKeep: args.on });
    else if (op === 'setProjectGuide') this.#project(args.project, { guide: args.text });
    else if (op === 'addLater') {
      const { project: of, text } = args;
      const made = { id: `w${Math.random()}`, text, at: now() };
      this.change((v) => ({
        ...v,
        projects: v.projects.map((p) =>
          p.id === of ? { ...p, later: [...(p.later ?? []), made] } : p,
        ),
      }));
    } else if (op === 'dropLater' || op === 'startLater')
      this.change((v) => ({
        ...v,
        projects: v.projects.map((p) =>
          p.id === args.project
            ? { ...p, later: (p.later ?? []).filter((x) => x.id !== args.id) }
            : p,
        ),
      }));
    else if (op === 'setSeen') this.#project(args.project, { seen: args.id });
    else if (op === 'approvePlan')
      this.change((v) => ({
        ...v,
        plans: v.plans.map((p) => (p.id === args.id ? { ...p, state: 'active' as const } : p)),
        turns: v.turns.filter((t) => t.id !== args.id),
      }));
    else if (op === 'saveRule') this.#rule(args);
    else if (op === 'dropRule')
      this.#rules(args.project, (rules) => rules.filter((r) => r.id !== args.id));
    else if (op === 'setTheme') this.#settings(args);
    else if (op === 'setStandard') {
      const pick = { model: args.model, effort: args.effort };
      this.#settings(args.tool === 'kiro' ? { pick } : { claudePick: pick });
    } else if (op === 'setPane') this.#settings({ pane: args.width });
    else if (op === 'setTree') this.#settings({ tree: args.open });
    else if (op === 'setSettings') this.#settings(args);
    else if (op === 'newProject') {
      const { name, dir = `C:\\Users\\me\\kiro-projects\\${args.folder}` } = args;
      const made = project({ id: 'j9', name, dir, jobs: [], started: false });
      const add = (): void => this.change((v) => ({ ...v, projects: [...v.projects, made] }));
      if (this.delay === 0) add();
      else setTimeout(add, this.delay);
    } else if (op === 'addPlace') {
      const { project: of, dir, name } = args;
      this.change((v) => {
        const made = place({ id: `l${v.places.length + 1}`, project: of, dir, name });
        return {
          ...v,
          places: [...v.places, made],
          treePlaces: [...v.treePlaces, made],
        };
      });
    } else if (op === 'relink') {
      const { project: of, place: at, dir } = args;
      const disk = { found: true, kiro: true, claude: false };
      if (at === null) this.#project(of, { dir, disk });
      else
        this.change((v) => ({
          ...v,
          places: v.places.map((p) => (p.id === at ? { ...p, dir, disk } : p)),
        }));
    } else if (op === 'setPick') {
      const { project: of, place: at, model, effort } = args;
      const pick = { model, effort };
      if (at === null) this.#project(of, { pick });
      else
        this.change((v) => ({
          ...v,
          places: v.places.map((p) => (p.id === at ? { ...p, pick } : p)),
        }));
    } else if (op === 'closeTerm') {
      this.change((v) => ({ ...v, terms: v.terms.filter((t) => t.id !== args.id) }));
    } else if (op === 'loadModels') {
      this.change((v) => ({ ...v, models: { kiro: MODELS } }));
    }
  }

  #filesOf(ids: string[] = []): Pick<Message, 'files'> {
    const files = ids.map((id) => {
      const file = this.handed[Number(id.slice(1)) - 1];
      const image = file?.type.startsWith('image/') === true;
      const of = { id, name: file?.name ?? '', size: file?.size ?? 0 };
      return image ? { ...of, image } : of;
    });
    return files.length === 0 ? {} : { files };
  }

  #permit({ id, yes }: Ops['permit']): void {
    this.change((v) => {
      const a = v.asks.find((x) => x.id === id);
      const t = v.tasks.find((x) => x.id === a?.actor);
      const text = `作業「${t?.title ?? ''}」のコマンドを${yes ? '許可' : '拒否'}しました: ${a?.command ?? ''}`;
      return {
        ...v,
        asks: v.asks.filter((x) => x.id !== id),
        turns: v.turns.filter((x) => x.id !== id),
        msgs: [
          ...v.msgs,
          said({ who: 'manager', to: 'main', text, task: a?.actor ?? '', asked: a?.at ?? now() }),
        ],
      };
    });
    const { next } = this;
    this.next = null;
    if (next !== null) addAsk(this, next);
  }
}

/** 作業を足す。waitsなら、利用者の答えを待つカードも出る */
export function addTask(client: FakeClient, o: Partial<TaskView>, waits = false): void {
  const t = task({ job: 'k1', ...o });
  const card = turn({
    id: t.id,
    task: t.id,
    job: t.job ?? 'k1',
    title: `backend: ${t.title}`,
    since: t.since,
  });
  client.change((v) => ({
    ...v,
    tasks: [...v.tasks.filter((x) => x.id !== t.id), t],
    tree: [
      ...v.tree.filter((x) => x.id !== t.id),
      {
        ...t,
        job: t.job ?? 'k1',
        place: t.look?.name ?? (t.place === 'l2' ? '打ち合わせメモ' : 'backend'),
        placeId: t.place,
      },
    ],
    turns: waits ? [...v.turns, card] : v.turns,
  }));
}

/** 許可の求めを足す */
export function addAsk(client: FakeClient, a: Ask): void {
  const card = turn({
    id: a.id,
    kind: 'ask',
    task: a.actor,
    job: 'k1',
    label: '許可待ち',
    title: a.title,
    since: a.at,
  });
  client.change((v) => ({ ...v, asks: [...v.asks, a], turns: [...v.turns, card] }));
}

/** ターミナルを開いたことにし、入力を待つ印を出す */
export function openTerm(
  client: FakeClient,
  { project: of, place: at, shell }: Ops['openTerm'],
): OpResults['openTerm'] {
  let id = '';
  client.change((v) => {
    const dir =
      v.places.find((p) => p.id === at)?.dir ?? v.projects.find((p) => p.id === of)?.dir ?? '';
    const name = v.places.find((p) => p.id === at)?.name ?? 'プロジェクトのフォルダ';
    id = `n${v.terms.length + 1}`;
    client.prints(id, `PS ${dir}> `);
    const made = {
      id,
      project: of,
      place: at,
      name,
      dir,
      shell: shell ?? 'PowerShell 7',
      over: null,
    };
    return { ...v, terms: [...v.terms, made] };
  });
  return { id };
}

/** PCにあることにするフォルダ */
const TREE: Record<string, string[]> = {
  '': ['C:\\Users\\me', 'C:\\'],
  'C:\\': ['C:\\Users', 'C:\\work'],
  'C:\\Users\\me\\kiro-projects': [],
  'C:\\work': ['C:\\work\\api'],
  'C:\\work\\api': [],
  'C:\\Users\\me\\kiro-projects\\ec-site': [],
};
const FOLDERS: NonNullable<FakeOptions['answers']> = {
  browse: ({ dir }) => {
    const items = TREE[dir];
    if (items === undefined) return refuse('フォルダが見つかりません。', 'dir');
    const nameOf = (d: string): string => (dir === '' ? d : (d.split('\\').at(-1) ?? ''));
    return {
      dir,
      up: dir === '' ? null : dir === 'C:\\' ? '' : 'C:\\',
      items: items.map((d) => ({ name: nameOf(d), dir: d })),
      more: 0,
    };
  },
  nearby: () => ({
    items: ['frontend', 'backend'].map((name) => ({ name, dir: `C:\\work\\${name}` })),
  }),
  look: ({ dir }) =>
    look({
      dir,
      name: dir.split('\\').at(-1) ?? '',
      notes: ['.kiro があります。Kiroが読み込みます。'],
    }),
  lookProject: ({ dir }) =>
    dir.startsWith('C:\\Windows')
      ? refuse('Windowsやプログラムのフォルダは使えません。', 'dir')
      : { dir, isNew: false, notes: ['今あるフォルダを、中身を変えずに使います。'] },
};

export const YAML = 'C:\\Users\\me\\.kiro\\settings\\permissions.yaml';
export const JSON_FILE = 'C:\\Users\\me\\.claude\\settings.json';
export const RESET: RuleBody = {
  capability: 'shell',
  effect: 'ask',
  match: ['git reset *'],
  exclude: [],
};

export class ScreenWorld {
  readonly browser = new FakeBrowser();
  readonly window = this.browser.window();
  readonly notifier = this.window.notifier();
  readonly shell = new FakeShell();
  readonly guides = new FakeGuides();
  /** 画面を読み込み直した回数。増えるたびに、画面を作り直す */
  #loads = 0;
  readonly #reloaded = new Set<() => void>();
  readonly loads = (): number => this.#loads;
  readonly onReload = (changed: () => void): (() => void) => {
    this.#reloaded.add(changed);
    return () => this.#reloaded.delete(changed);
  };
  /** ブラウザーの再読み込み。書きかけの文などは、ブラウザーに残したものだけが続く */
  reload(): void {
    this.#loads++;
    for (const changed of this.#reloaded) changed();
  }
  /** モデルの一覧を読み込めない理由 */
  noModels = '';
  /** 終了を断る理由 */
  noQuit = '';
  /** 見つかるpermissions.yamlと、その内容 */
  found: RuleFile | null = null;
  preview: RulePreview = {
    file: YAML,
    stamp: 's1',
    bad: '',
    rules: [{ ...RESET, effect: 'allow', match: ['node *'] }, RESET],
    unusable: [{ text: 'mcp allow a/*', why: 'このアプリでは使わない操作です' }],
    wide: ['node -e 1'],
    replaces: 0,
  };
  /** マウスを合わせる前の、発言の文の場所 */
  words: DOMRect | null = null;
  /** まだマージされていない変更の場所 */
  unmerged: OpResults['mergedAll']['missing'] = [];
  /** フォルダを付け直す前に見せる内容 */
  move: Omit<MoveLook, 'from' | 'dir'> = {
    match: 'same',
    notes: [
      '前と同じフォルダです。記録と比べた12件のうち、12件が見つかりました。',
      '自動承認はオフに戻します。',
    ],
    along: [{ name: 'api', dir: String.raw`D:\shop\api`, found: true }],
    stays: [
      {
        name: 'web',
        dir: String.raw`C:\Users\me\kiro-projects\ec-site\web`,
        why: '移動先に、このフォルダがありません。',
      },
    ],
  };
  /** フォルダの .kiro にあるもの */
  kit: KitItem[] = [];
  /** 一覧を読めない時の理由 */
  noKit = '';
  readonly client = new Acting({
    answers: {
      saveRule: ({ rule, sure }) =>
        rule.effect === 'allow' && !sure
          ? { saved: false, wide: ['rm -r src'] }
          : { saved: true, wide: [] },
      merged: ({ sure }) => ({ missing: sure ? [] : this.unmerged }),
      mergedAll: ({ sure }) => ({ missing: sure ? [] : this.unmerged }),
      findRules: () => ({ files: this.found === null ? [] : [this.found] }),
      memories: () => ({
        items: [{ id: 'm1', title: '色', summary: '画面の色は青が基本', everywhere: true }],
      }),
      lookCode: () => ({
        ok: true,
        why: '',
        servers: [{ name: 'ts-ls', languages: ['typescript'] }],
        started: false,
      }),
      backOut: () => ({ text: 'ready in 300 ms\nLocal: http://localhost:5173/' }),
      undo: ({ files }) => ({ done: files, changed: [], failed: [] }),
      kit: () => (this.noKit === '' ? { items: this.kit } : refuse(this.noKit)),
      readRules: () => this.preview,
      importRules: () => ({ changed: false }),
      tryRule: () => ({ effect: 'ask', why: ['ルール: 確認「git reset *」（アプリ全体）'] }),
      ...FOLDERS,
      lookMove: ({ dir }) =>
        dir.startsWith('C:\\Windows')
          ? refuse('Windowsやプログラムのフォルダは使えません。', 'dir')
          : { ...this.move, dir, from: project().dir },
      ...this.guides.answers,
      openTerm: (args) => (this.noTerm === '' ? openTerm(this.client, args) : refuse(this.noTerm)),
      typeTerm: ({ id, text }) => {
        this.client.prints(id, text.replaceAll('\r', '\r\n'));
        return {};
      },
      quit: () => (this.noQuit === '' ? {} : refuse(this.noQuit)),
      loadModels: () => (this.noModels === '' ? {} : refuse(this.noModels)),
    },
    view: view({
      projects: [project({ autoTold: 'git' }), project({ id: 'j2', name: '調べもの', jobs: [] })],
      running: 0,
      areas: view().areas,
      places: [place(), plainPlace()],
    }),
  });
  /** 後で比べる数。詳細の幅や、スクロールの位置 */
  before = 0;
  /** コピーした文 */
  readonly copied: string[] = [];
  copying = true;
  /** 前に確かめた、会話のスクロールの位置 */
  top = 0;
  /** 初めの、画面の題名 */
  title = '';
  canvas = within(document.body);
  /** ターミナルを開けない理由 */
  noTerm = '';
}
