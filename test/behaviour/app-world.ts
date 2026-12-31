// 起動したアプリで動かすシナリオの、途中の状態と道具。
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect } from 'vitest';
import { isLive, STATE_LABEL } from '../../src/shared/states.ts';
import type {
  Ask,
  DeletePreview,
  MoveLook,
  NewSession,
  Trust,
  Plan,
  PlaceInput,
  TaskState,
  TaskView,
  View,
} from '../../src/shared/types.ts';
import { Receiver } from '../../src/shared/wire.ts';
import type { Wire } from '../../src/shared/wire.ts';
import { fakeKiro, git, launch, PLAIN, TMP } from '../support/boot.ts';
import type { BootOptions, Tool } from '../support/boot.ts';
import { systemPath } from '../support/places.ts';
import { Visitor } from '../support/visitor.ts';

/** 書かれないことや、変わらないことを確かめる時に待つ長さ */
const A_WHILE = 700;

const stateOf = (label: string): TaskState => {
  const hit = Object.entries(STATE_LABEL).find(([, l]) => l === label)?.[0];
  if (hit === undefined) throw new Error(`知らない状態です: ${label}`);
  return hit as TaskState;
};

/** Kiroが1つも動いていない */
const rest = (v: View): boolean =>
  v.projects.every((p) => p.main !== 'running') && v.tasks.every((t) => !isLive(t.state));

export class AppWorld {
  options: BootOptions = {};
  /** 前に確かめた、Kiroのセッションの番号 */
  chatId = '';
  /** 任せ方。決めていなければ、起動した時のまま */
  trust: Trust | null = null;
  /** 書き始めた時に画面に出ていた計画 */
  seenPlan = '';
  /** 会話の順番など、後で比べるもの */
  before = '';
  /** 検査をやり直す前に、テストが動いていた回数 */
  tests = 0;
  /** 直前の操作で、マージの見つからなかった場所 */
  missing: string[] = [];
  /** 直前の元に戻す操作で、戻さなかったファイル */
  changed: string[] = [];
  /** ほかのプログラムが使っているファイルを、使い終わる */
  release: (() => Promise<void>) | null = null;
  /** 自分のフォルダで使っている時の、フォルダの場所 */
  own = '';
  /** 削除する前に調べた、消えるもの */
  loss: { id: string; preview: DeletePreview } | null = null;
  /** 別の画面で開いているもの */
  other = { project: '', ask: '', task: '' };
  /** 初めのプロジェクトを作らずに始める */
  bare = false;
  /** 初めに起動した時のアドレスと鍵 */
  first: { url: string; key: string } | null = null;
  /** 断られた時の、番号と文 */
  refused = { status: 0, error: '' };
  /** このシナリオのpermissions.yamlと、取り込む前の内容 */
  kiro = '';
  yaml = '';
  changedFile = false;
  /** 付け直す前に見えた内容と、その場所が同じフォルダらしいか */
  moved: MoveLook | null = null;
  readonly matches: string[] = [];
  /** 動かした先で変えた、フォルダの名前。プロジェクトの表示名で引く */
  readonly folders = new Map<string, string>();
  /** 広すぎる許可を足そうとした結果 */
  wide = { saved: true, wide: [] as string[] };
  readonly visitor = new Visitor();
  /** 画面と同じ受け取り方で受け取った分。合わせられなかった時は、takenがnull */
  readonly receiver = new Receiver();
  wire: Wire = { sums: {}, parts: {} };
  taken: View | null = null;
  #squatter: net.Server | null = null;
  /** プロジェクトの番号。表示名で引く */
  readonly ids = new Map<string, string>();
  readonly #heads = new Map<string, string>();
  #tool: Tool | null = null;
  #auto: { seen: Ask[]; stop: () => void } | null = null;
  #answer: ((a: Ask) => boolean | undefined) | null = null;
  readonly #seen = new Set<string>();

  /** 起動したアプリ。まだなら、ここまでの前提で起動する */
  async tool(): Promise<Tool> {
    if (this.#tool !== null) return this.#tool;
    const x = await launch(this.options);
    this.#tool = x;
    // どのシナリオにも要る初めのプロジェクトは、利用者が作ったことにする
    if (this.first === null && !this.bare) await x.makeFirst();
    this.first ??= { url: x.url, key: x.key };
    x.project = (await x.view()).projects[0]?.id ?? '';
    for (const name of ['backend', 'frontend']) {
      const dir = path.join(x.data, 'places', name);
      if (fs.existsSync(dir)) this.#heads.set(dir, git(dir, 'rev-parse', 'main'));
    }
    if (this.trust !== null) await x.setTrust(this.trust);
    if (this.#answer !== null) this.answerAll(this.#answer);
    return x;
  }

  async view(): Promise<View> {
    return await (await this.tool()).view();
  }

  /** 許可の求めに、決めたとおりに答え続ける */
  answerAll(yes: (a: Ask) => boolean | undefined): void {
    this.#answer = yes;
    if (this.#tool === null) return;
    this.#auto?.stop();
    this.#auto = this.#tool.auto(yes);
  }

  async close(): Promise<void> {
    this.#auto?.stop();
    this.#auto = null;
    await this.#tool?.quit();
  }

  /** ほかのプログラムが、いつものアドレスを使う */
  async squat(): Promise<void> {
    const server = net.createServer();
    server.listen(Number(new URL(this.first?.url ?? '').port), '127.0.0.1');
    await once(server, 'listening');
    this.#squatter = server;
  }
  async leave(): Promise<void> {
    await this.release?.();
    const server = this.#squatter;
    this.#squatter = null;
    if (server === null) return;
    server.close();
    await once(server, 'close');
  }

  /** 終わるのを待ってから、同じ記録で起動し直す */
  async restart(change: Partial<BootOptions> = {}): Promise<Tool> {
    const home = (await this.tool()).home;
    await this.close();
    this.#tool = null;
    this.options = { ...this.options, home, ...change };
    return await this.tool();
  }

  /** 練習の記録は起動のたびに消える。急に落ちた後は、サンプルの記録として開き直す */
  async crash(): Promise<void> {
    const x = await this.tool();
    this.#auto?.stop();
    await x.kill();
    this.#tool = null;
    // もう記録の残る形で使っていれば、そのまま起動し直す
    if (this.options.args?.includes('--sample') !== true)
      // 残っているKiroがフォルダを使っていると、Windowsでは名前を変えられない
      fs.cpSync(x.data, path.join(x.home, 'sample'), { recursive: true });
    this.options = { home: x.home, args: ['--sample', '--kiro', fakeKiro(x.home)] };
    await this.tool();
  }

  /** 名前を付けたフォルダと、その隣を既定のフォルダにして、記録の残る形で起動する */
  useOwn(name: string): void {
    const home = path.join(TMP, randomBytes(4).toString('hex'));
    this.own = path.join(home, name);
    fs.mkdirSync(this.own, { recursive: true });
    fs.writeFileSync(path.join(this.own, 'a.txt'), '- 決まったこと\n');
    this.options = {
      home,
      args: ['--kiro', fakeKiro(home), '--root', path.join(home, 'projects')],
    };
  }

  /** 自分のフォルダで使っている時の場所。「/」で始まる時は、そのまま使う */
  at(name: string): string {
    return name.startsWith('/') ? systemPath(name) : path.join(this.options.home ?? '', name);
  }

  /** 画面と同じように、持っている部分の印を付けて受け取り、持っている分と合わせる */
  async receive(have = this.receiver.have): Promise<void> {
    const x = await this.tool();
    const headers = { 'x-have': have === '' ? '-' : have };
    const r = await x.fetch(`/api/state?project=${x.project}`, { headers });
    this.wire = (await r.json()) as Wire;
    this.taken = this.receiver.take(this.wire);
  }

  /** 開いているプロジェクトのフォルダの中 */
  async inProject(name: string): Promise<string> {
    const x = await this.tool();
    const dir = (await x.view()).projects.find((p) => p.id === x.project)?.dir ?? '';
    return path.join(dir, name);
  }

  /** サンプルのフォルダ */
  async dir(name: string): Promise<string> {
    return path.join((await this.tool()).data, 'places', name);
  }

  /** 同じ名前の作業があれば、新しいほう */
  async task(title: string): Promise<TaskView> {
    const x = await this.tool();
    return await x.until((v) => v.tasks.findLast((t) => t.title === title), `作業「${title}」`);
  }

  async becomes(title: string, label: string): Promise<TaskView> {
    const x = await this.tool();
    const state = stateOf(label);
    return await x.until(
      (v) => v.tasks.findLast((t) => t.title === title && t.state === state && !t.checking),
      `作業「${title}」が「${label}」`,
      40_000,
    );
  }

  /** 承認を待っている計画 */
  async planned(goal = ''): Promise<Plan> {
    const x = await this.tool();
    return await x.until(
      (v) => v.plans.find((p) => p.state === 'proposed' && (goal === '' || p.goal === goal)),
      `計画「${goal}」の承認待ち`,
    );
  }

  /** 進行中か一時停止の計画 */
  async going(state: Plan['state']): Promise<Plan> {
    const x = await this.tool();
    return await x.until((v) => v.plans.find((p) => p.state === state), `計画が${state}`, 60_000);
  }

  /** 提案された作業を、表示されたままの内容で始める */
  async start(title: string, change: Partial<PlaceInput> = {}, flow = false): Promise<void> {
    const t = await this.becomes(title, STATE_LABEL.proposed);
    const { look } = t;
    const place =
      look === null
        ? null
        : { ...PLAIN, name: look.name, base: look.git?.base ?? '', test: look.test, ...change };
    const args = { id: t.id, title: t.title, goal: t.goal, done: t.done, place, flow };
    await (await this.tool()).do('approveStart', args);
  }

  async session(change: Partial<NewSession>): Promise<string> {
    const x = await this.tool();
    const base = { project: x.project, place: null, folder: null, done: '' } as const;
    const args = { ...base, kind: 'work', goal: 'メモをまとめる', ...change } as const;
    return (await x.do('newSession', args)).id;
  }

  async folder(name: string): Promise<NonNullable<NewSession['folder']>> {
    const base = name === 'backend' ? 'main' : '';
    return { ...PLAIN, name, base, dir: await this.dir(name) };
  }

  async ask(want: (a: Ask) => boolean, what: string): Promise<Ask> {
    const x = await this.tool();
    const a = await x.until((v) => v.asks.find(want), what);
    this.#seen.add(a.id);
    return a;
  }

  /** 今出ている許可 */
  async asked(): Promise<Ask> {
    return await this.ask(() => true, '許可');
  }

  /** 前に見た許可が、しばらくたってもそのまま待っている */
  async sameAsk(ms = A_WHILE): Promise<void> {
    const a = await this.asked();
    await sleep(ms);
    expect((await this.view()).asks.map((q) => q.id)).toEqual([a.id]);
  }

  neverAsked(): void {
    expect([...this.#seen, ...(this.#auto?.seen ?? [])]).toEqual([]);
  }

  /** 今動いているKiroがなく、しばらくたっても、会話も増えない */
  async still(): Promise<void> {
    const x = await this.tool();
    await x.until(rest, '止まる');
    const before = (await x.view()).msgs.length;
    await sleep(A_WHILE);
    const after = await x.view();
    expect(rest(after)).toBe(true);
    expect(after.msgs).toHaveLength(before);
  }

  async wait(): Promise<void> {
    await sleep(A_WHILE);
  }

  /** どのシナリオでも、会話に内部の番号を出さない */
  async saysNoNumbers(): Promise<void> {
    const shown = (await this.view()).msgs.filter((m) => m.who === 'manager' && m.to === 'main');
    expect(shown.filter((m) => /\b[tskqm]\d+\b/.test(m.text))).toEqual([]);
  }

  /** 作業用コピーで、始めてから増えたコミット */
  async commits(title: string): Promise<string> {
    const area = await (await this.tool()).area((await this.task(title)).id);
    return git(area.dir, 'log', '--oneline', `${area.base}..HEAD`);
  }

  untouched(): void {
    expect(this.#heads.size).toBe(2);
    for (const [dir, head] of this.#heads) {
      expect(git(dir, 'rev-parse', 'main')).toBe(head);
      expect(git(dir, 'status', '--porcelain')).toBe('');
    }
  }
}
