// 利用者が自分で操作するターミナル。Kiroとは別のもので、許可の判断も、会話や記録への書き込みもしない。
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { HOME_NAME } from '../../shared/places.ts';
import { TERM_FIRST, TERM_MAX, termSize } from '../../shared/term.ts';
import type { Ops, TermEvent, TermView } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad, found, must } from '../common/errors.ts';
import { asJson } from '../common/json.ts';
import { WIN } from '../common/proc.ts';
import type { Parts } from '../parts.ts';
import type { FromHost, ToHost } from './host.ts';
import { TermScreen } from './screen.ts';
import { findLinuxes, findShells, shellEnv, whyNot } from './shells.ts';
import type { Shell } from './shells.ts';

const GONE = 'このターミナルは、もう閉じています。';
/** シェルが終わるのを待つ長さ。過ぎたら、シェルを直接止める */
const END_MS = 3000;

/** まとめた後はJavaScript、作っている間はTypeScriptのまま動かす */
function hostFile(): string {
  const built = path.join(import.meta.dirname, 'pty-host.js');
  return fs.existsSync(built) ? built : path.join(import.meta.dirname, 'host.ts');
}

const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

interface Term {
  view: TermView;
  host: ChildProcess;
  screen: TermScreen;
  /** シェルの番号。まだ起動していなければ0 */
  pid: number;
}

export class Terms {
  readonly #core: Core;
  readonly #all = new Map<string, Term>();
  /** 閉じたが、シェルがまだ終わっていないもの */
  readonly #ending = new Map<string, { view: TermView; done: Promise<void> }>();
  readonly #host: string;
  #last = 0;
  #shells: Shell[] = findShells();

  /** hostは、テストで、シェルにつなぐ部品を差し替えるためのもの */
  constructor({ core }: Pick<Parts, 'core'>, host = hostFile()) {
    this.#core = core;
    this.#host = host;
    void this.#look();
  }

  /** 選べるシェルの名前。初めのものを、選ばない時に使う */
  get shells(): string[] {
    return this.#shells.map((s) => s.name);
  }

  /** シェルを探し直す。アプリを動かしたまま入れたものも、次に開く時から選べる */
  async #look(): Promise<void> {
    const before = this.shells.join('\n');
    const linux = await findLinuxes().catch(() => []);
    this.#shells = [...findShells(), ...linux];
    if (this.shells.join('\n') !== before) this.#core.touch();
  }

  get views(): TermView[] {
    return [...this.#all.values()].map((t) => t.view);
  }

  /** 閉じた後、シェルが終わるのを待っているもの。終わるまでは、そのフォルダを使っている */
  get ending(): TermView[] {
    return [...this.#ending.values()].map((t) => t.view);
  }

  #get(id: string): Term {
    return found(this.#all.get(id), GONE);
  }

  /** 開けるのは、プロジェクトのフォルダと、追加してあるワークスペースだけ */
  #where(project: string, place: string | null): { name: string; dir: string } {
    const p = this.#core.projectOf(project);
    if (place === null) return { name: HOME_NAME, dir: p.dir };
    const at = this.#core.placesOf(project).find((x) => x.id === place);
    return found(at, 'このワークスペースは、一覧にありません。');
  }

  /** どのプロジェクトで、いくつ開いているか */
  #whose(): string {
    const count = Map.groupBy(this.views, (v) => v.project);
    return [...count]
      .map(([id, all]) => `「${this.#core.projectOf(id).name}」で${all.length}つ`)
      .join('、');
  }

  async openTerm({ project, place, shell: chosen }: Ops['openTerm']): Promise<{ id: string }> {
    const { name, dir } = this.#where(project, place);
    must(!this.#core.closing, 'アプリを終了しています。');
    must(
      this.#all.size < TERM_MAX,
      `ターミナルを同時に開けるのは、全プロジェクトで${TERM_MAX}つまでです。使っていないものを閉じてください（${this.#whose()}）。`,
    );
    must(
      fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true,
      `フォルダが見つかりません: ${dir}`,
    );
    const shell = found(
      this.#shells.find((s) => chosen === null || s.name === chosen),
      chosen === null ? '使えるシェルが見つかりません。' : `シェルが見つかりません: ${chosen}`,
    );
    void this.#look();
    const id = `n${++this.#last}`;
    const host = fork(this.#host, [], {
      cwd: os.homedir(),
      env: shellEnv(),
      execArgv: ['--disable-warning=ExperimentalWarning'],
      // 親が中断されても、部品の警告で、コンソールウィンドウを汚さない
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
    } as Parameters<typeof fork>[2]);
    const tell = (m: ToHost): void => {
      if (host.connected) host.send(m, () => undefined);
    };
    const screen = new TermScreen({
      ...TERM_FIRST,
      os: WIN ? os.release() : '',
      reply: (text) => tell({ kind: 'type', text }),
      hold: (on) => tell({ kind: 'hold', on }),
    });
    const view: TermView = { id, project, place, name, dir, shell: shell.name, over: null };
    const term: Term = { view, host, screen, pid: 0 };
    this.#all.set(id, term);
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = (why: string): void =>
          reject(new Bad(`ターミナルを開けませんでした（${whyNot(why)}）。`));
        host.on('error', (e) => fail(e.message));
        host.on('exit', (code) => {
          fail(`終了コード ${code ?? 'なし'}`);
          this.#over(term, code ?? 1);
        });
        host.on('message', (raw) => {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 自分で起動したhost.tsだけが、この形で渡す
          const m = asJson(raw) as unknown as FromHost;
          if (m.kind === 'opened') {
            term.pid = m.pid;
            resolve();
          } else if (m.kind === 'failed') fail(m.why);
          else if (m.kind === 'out') screen.write(m.text);
          else this.#over(term, m.code);
        });
        const { file, args } = shell;
        tell({ kind: 'open', file, args, cwd: dir, env: shellEnv(), ...TERM_FIRST });
      });
    } catch (e) {
      this.#forget(term);
      throw e;
    }
    this.#core.touch();
    return { id };
  }

  #forget(t: Term): void {
    this.#all.delete(t.view.id);
    t.host.kill();
    t.screen.dispose();
    this.#core.touch();
  }

  /** シェルが終わった。exitと打って終えたものは片付け、失敗で終わったものは、最後の画面を残す */
  #over(t: Term, code: number): void {
    if (this.#all.get(t.view.id) !== t || t.view.over !== null) return;
    if (code === 0 || t.pid === 0) {
      t.screen.over(code);
      this.#all.delete(t.view.id);
      setTimeout(() => t.screen.dispose(), END_MS).unref();
    } else {
      t.view = { ...t.view, over: code };
      t.screen.over(code);
    }
    this.#core.touch();
  }

  typeTerm({ id, text }: Ops['typeTerm']): void {
    const { host, view } = this.#get(id);
    must(view.over === null && host.connected, GONE);
    host.send({ kind: 'type', text } satisfies ToHost, () => undefined);
  }

  resizeTerm({ id, cols, rows }: Ops['resizeTerm']): void {
    const { host, screen, view } = this.#get(id);
    const size = termSize(cols, rows);
    if (size.cols === screen.cols && size.rows === screen.rows) return;
    if (view.over === null && host.connected)
      host.send({ kind: 'size', ...size } satisfies ToHost, () => undefined);
    screen.resize(size.cols, size.rows);
  }

  /** 閉じる。動いているコマンドも終わる。フォルダを放すまで待つ */
  async closeTerm({ id }: Ops['closeTerm']): Promise<void> {
    const t = this.#get(id);
    this.#forget(t);
    if (t.pid === 0) return;
    const done = this.#dead(t.pid).finally(() => {
      this.#ending.delete(id);
      this.#core.touch();
    });
    this.#ending.set(id, { view: t.view, done });
    await done;
  }

  /** シェルが終わるまで待つ。待っても終わらなければ、止める */
  async #dead(pid: number): Promise<void> {
    for (const end = Date.now() + END_MS; Date.now() < end; await sleep(50))
      if (!alive(pid)) return;
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ちょうど終わった
    }
    // 止めた後も、なくなるまでは、フォルダを使っている
    for (const end = Date.now() + END_MS; alive(pid) && Date.now() < end;) await sleep(50);
  }

  /** projectを省くと、すべて閉じる。先に閉じたもののシェルが終わるのも待つ */
  async closeAll(project?: string): Promise<void> {
    const mine = (v: TermView): boolean => project === undefined || v.project === project;
    await Promise.all([
      ...this.views.filter(mine).map(async ({ id }) => await this.closeTerm({ id })),
      ...[...this.#ending.values()].filter((t) => mine(t.view)).map(async (t) => await t.done),
    ]);
  }

  /** 今の画面と、その続きを渡す。もうなければnull */
  watch(id: string, tell: (e: TermEvent) => void): (() => void) | null {
    const t = this.#all.get(id);
    if (t === undefined) return null;
    const stop = t.screen.watch(tell);
    if (t.view.over !== null) t.screen.over(t.view.over);
    return stop;
  }
}
