// 画面のシナリオの、途中の状態。アプリの代わりに答え、答えた後の画面の変わり方も真似る。
import { within } from 'storybook/test';
import type {
  Ask,
  Message,
  Op,
  OpResult,
  Ops,
  ProjectView,
  TaskView,
  View,
} from '../../../src/shared/types.ts';
import {
  ago,
  DIFF,
  FakeClient,
  place,
  plainPlace,
  project,
  task,
  turn,
  view,
} from '../../support/fixtures.tsx';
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
  /** 答えた後に、すぐに届く次の許可 */
  next: Ask | null = null;
  text = DIFF;

  /** 本物と同じように、開いているプロジェクトの分だけを渡す */
  override async view(id: string, rev?: number, signal?: AbortSignal): Promise<View> {
    const v = await super.view(id, rev, signal);
    return { ...v, tasks: v.tasks.filter((t) => id === '' || t.project === id) };
  }

  override async diff(): Promise<string> {
    return await Promise.resolve(this.text);
  }

  override async do<K extends Op>(op: K, args: Ops[K]): Promise<OpResult<K>> {
    const result = await super.do(op, args);
    this.#react({ op, args } as { [P in Op]: { op: P; args: Ops[P] } }[Op]);
    return (op === 'newProject' || op === 'newSession' ? { id: 'j9' } : result) as OpResult<K>;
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

  #react(did: { [P in Op]: { op: P; args: Ops[P] } }[Op]): void {
    const { op, args } = did;
    if (op === 'permit') this.#permit(args);
    else if (op === 'approveStart')
      this.#answered(args.id, 'running', (t) => `作業「${t}」の開始を許可しました。`);
    else if (op === 'answer')
      this.#answered(args.id, 'running', (t) => `作業「${t}」に送信しました: ${args.text}`);
    else if (op === 'accept')
      this.#answered(args.id, 'done', (t) => `作業「${t}」の変更を承認しました。`);
    else if (op === 'approveAgreement')
      this.#answered(args.id, 'done', (t) => `「${t}」を共通仕様として承認しました。`);
    else if (op === 'resume')
      this.#answered(args.id, 'running', (t) => `作業「${t}」を再開しました。`);
    else if (op === 'dropTask')
      this.#answered(args.id, 'dropped', (t) => `「${t}」を中止しました。`);
    else if (op === 'say') {
      const m = said({ who: 'user', to: 'main', text: args.text });
      this.change((v) => ({
        ...v,
        msgs: [...v.msgs, m],
        turns: v.turns.filter((t) => t.id !== `${args.project}-question`),
      }));
    } else if (op === 'keepGoing') {
      this.change((v) => ({ ...v, turns: [] }));
      this.#line('依頼の完了を確認済みにしました: 終わりました。', ago(30));
    } else if (op === 'setAuto') this.#project(args.project, { auto: args.on, autoTold: 'plain' });
    else if (op === 'setTheme') this.#settings(args);
    else if (op === 'setPane') this.#settings({ pane: args.width });
    else if (op === 'setSettings') this.#settings(args);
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
  const card = turn({ id: t.id, task: t.id, title: `backend: ${t.title}`, since: t.since });
  client.change((v) => ({
    ...v,
    tasks: [...v.tasks.filter((x) => x.id !== t.id), t],
    tree: [...v.tree.filter((x) => x.id !== t.id), { ...t, job: t.job ?? 'k1', place: 'backend' }],
    turns: waits ? [...v.turns, card] : v.turns,
  }));
}

/** 許可の求めを足す */
export function addAsk(client: FakeClient, a: Ask): void {
  const card = turn({ id: a.id, task: a.actor, label: '許可待ち', title: a.title, since: a.at });
  client.change((v) => ({ ...v, asks: [...v.asks, a], turns: [...v.turns, card] }));
}

export class ScreenWorld {
  readonly browser = new FakeBrowser();
  readonly window = this.browser.window();
  readonly notifier = this.window.notifier();
  readonly shell = new FakeShell();
  readonly client = new Acting({
    view: view({
      projects: [project({ autoTold: 'git' }), project({ id: 'j2', name: '調べもの', jobs: [] })],
      running: 0,
      areas: view().areas,
      places: [place(), plainPlace()],
    }),
  });
  /** 後で比べる数。詳細の幅や、スクロールの位置 */
  before = 0;
  canvas = within(document.body);
}
