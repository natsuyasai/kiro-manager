// 本物の入口（別のプロセスとHTTP）でこのアプリを動かし、模擬の相手とつないで試すための道具。
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type {
  Area,
  Ask,
  Op,
  OpError,
  OpResult,
  Ops,
  Pace,
  PlaceInput,
  TaskKind,
  TaskView,
  View,
} from '../../src/shared/types.ts';
import { FIRST_PROJECT } from '../../src/shared/names.ts';
import { VERSION } from '../../src/shared/version.ts';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');
/** 空白と日本語の入った場所で試す */
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kmt 日本-'));
const APP = path.join(ROOT, 'src/server/app.ts');
export const AGENT = path.join(ROOT, 'src/practice/agent.ts');
const PAGES = path.join(TMP, 'pages');
fs.mkdirSync(PAGES);
for (const f of ['index.html', 'app.js', 'app.css', 'sw.js', 'offline.js'])
  fs.writeFileSync(path.join(PAGES, f), f);
fs.cpSync(path.join(ROOT, 'src/ui/public'), PAGES, { recursive: true });

export const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: dir, encoding: 'utf8' });

export const PLAIN: PlaceInput = { name: '', base: '', about: '', prepare: '', test: '' };

/** 本物のKiro CLIのふりをする、模擬の相手の入口を作る */
export function fakeKiro(home: string): string {
  const file = path.join(home, 'kiro-cli');
  const lines = [
    '#!/bin/sh',
    '[ "$1" = --version ] && { echo kiro-cli 9.9.9; exit; }',
    `KM_PRACTICE="${home}/p-" exec "${process.execPath}" "${AGENT}"`,
  ];
  fs.writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o755 });
  return file;
}

export interface BootOptions {
  /** 模擬の相手にさせる失敗 */
  bad?: string;
  env?: Record<string, string>;
  args?: string[];
  home?: string;
  app?: string;
}

export class Tool {
  readonly home: string;
  readonly data: string;
  readonly url: string;
  readonly key: string;
  readonly process: ChildProcess;
  readonly output: () => string;
  project = '';
  /** 後から作るプロジェクトにも当てる、進め方 */
  pace: Pace | null = null;

  constructor(home: string, data: string, process: ChildProcess, output: () => string) {
    this.home = home;
    this.data = data;
    this.process = process;
    this.output = output;
    const m = /(http:\/\/127\.0\.0\.1:\d+)\/#k=([\w-]+)/.exec(output());
    this.url = m?.[1] ?? '';
    this.key = m?.[2] ?? '';
  }

  async fetch(where: string, init: RequestInit = {}): Promise<Response> {
    const own = { 'x-key': this.key, 'x-app': VERSION };
    const headers = { ...own, ...(init.headers as Record<string, string> | undefined) };
    return await fetch(this.url + where, { ...init, headers });
  }

  async raw(op: string, args: object): Promise<Response> {
    return await this.fetch('/api/do', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op, ...args }),
    });
  }

  async do<K extends Op>(op: K, args: Ops[K]): Promise<OpResult<K>> {
    const r = await this.raw(op, args);
    const body = (await r.json()) as OpResult<K> & Partial<OpError>;
    if (!r.ok)
      throw new Error(`${body.error ?? ''}${body.field === undefined ? '' : ` [${body.field}]`}`);
    if (op === 'newProject' && this.pace !== null) {
      const { id = '' } = body as Partial<OpResult<'newProject'>>;
      await this.do('setPace', { project: id, pace: this.pace });
    }
    return body;
  }

  /** どのプロジェクトでも、この進め方にする */
  async setPace(pace: Pace): Promise<void> {
    this.pace = pace;
    for (const p of (await this.view()).projects) await this.do('setPace', { project: p.id, pace });
  }

  async view(): Promise<View> {
    const r = await this.fetch(`/api/state?project=${this.project}`);
    return (await r.json()) as View;
  }

  /** 1つもなければ、初めのプロジェクトを作る */
  async makeFirst(): Promise<void> {
    if ((await this.view()).projects.length > 0) return;
    const { name, folder } = FIRST_PROJECT;
    await this.do('newProject', { name, folder });
  }

  /** 条件に合うまで待つ。合ったら、条件が返した値を返す */
  async until<T>(
    find: (v: View) => T | undefined | null | false,
    what: string,
    ms = 25_000,
  ): Promise<T> {
    const start = Date.now();
    for (;;) {
      const v = await this.view();
      const hit = find(v);
      if (hit !== undefined && hit !== null && hit !== false) return hit;
      if (Date.now() - start > ms) {
        const now = {
          tasks: v.tasks.map((t) => [t.id, t.state, t.why, t.check?.notes]),
          asks: v.asks.map((a) => a.command ?? a.title),
          projects: v.projects.map((p) => [p.main, p.mainWhy, p.waiting]),
        };
        throw new Error(
          `待っても来ない: ${what} ${JSON.stringify(now)}\n${this.output()}\n${v.msgs
            .slice(-8)
            .map((m) => `${m.who}→${m.to}: ${m.text.slice(-300)}`)
            .join('\n')}`,
        );
      }
      await sleep(40);
    }
  }

  async task(id: string, state: TaskView['state'], ms?: number): Promise<TaskView> {
    return await this.until(
      (v) => v.tasks.find((t) => t.id === id && t.state === state && !t.checking),
      `${id}が${state}`,
      ms,
    );
  }

  async area(id: string): Promise<Area> {
    const v = await this.view();
    const t = v.tasks.find((x) => x.id === id);
    const a = v.areas.find((x) => x.id === t?.area);
    if (a === undefined) throw new Error(`${id}のフォルダがありません`);
    return a;
  }

  /** サンプルの文を送る */
  async ask(example: number): Promise<void> {
    const v = await this.view();
    this.project = v.projects[0]?.id ?? '';
    // 1つずつ確認する進め方で、カードを順に押す
    await this.setPace('each');
    await this.do('say', { project: this.project, text: v.examples[example] ?? '' });
  }

  /** メインセッションの案を待って、場所も含めて許可する */
  async start(kind: TaskKind, change: Partial<PlaceInput> = {}): Promise<string> {
    const t = await this.until(
      (v) => v.tasks.find((x) => x.state === 'proposed' && x.kind === kind),
      `${kind}の案`,
    );
    const { look } = t;
    const place =
      look === null
        ? null
        : { ...PLAIN, name: look.name, base: look.git?.base ?? '', test: look.test, ...change };
    await this.do('approveStart', { id: t.id, title: t.title, goal: t.goal, done: t.done, place });
    return t.id;
  }

  /** API契約を決めて承認するところまで進める */
  async agreed(): Promise<string> {
    await this.ask(0);
    const id = await this.start('agree');
    await this.task(id, 'agree');
    await this.do('approveAgreement', { id });
    return id;
  }

  /** 許可の求めが来たら、決めたとおりに答え続ける */
  auto(yes: (a: Ask) => boolean | undefined = () => true): { seen: Ask[]; stop: () => void } {
    const seen: Ask[] = [];
    const state = { on: true };
    const loop = async (): Promise<void> => {
      while (state.on && this.process.exitCode === null) {
        try {
          for (const a of (await this.view()).asks) {
            const answer = yes(a);
            if (!seen.some((s) => s.id === a.id)) seen.push(a);
            if (answer !== undefined)
              await this.do('permit', { id: a.id, yes: answer, remember: false });
          }
        } catch {
          // 先に終わった求めや、終わりかけの道具。次の回で見直す
        }
        await sleep(30);
      }
    };
    void loop();
    return {
      seen,
      stop: () => {
        state.on = false;
      },
    };
  }

  async kill(): Promise<void> {
    if (this.process.exitCode !== null) return;
    const gone = once(this.process, 'exit');
    this.process.kill('SIGKILL');
    await gone;
  }

  async quit(): Promise<number | null> {
    if (this.process.exitCode !== null) return this.process.exitCode;
    const gone = once(this.process, 'exit');
    await this.do('quit', {}).catch(() => undefined);
    const timer = setTimeout(() => this.process.kill('SIGKILL'), 10_000);
    await gone;
    clearTimeout(timer);
    return this.process.exitCode;
  }
}

/** 起動する。画面のURLが出なくても（起動を断られても）返る */
export async function launch(o: BootOptions = {}): Promise<Tool> {
  const args = o.args ?? ['--practice'];
  const home = o.home ?? path.join(TMP, randomBytes(4).toString('hex'));
  fs.mkdirSync(home, { recursive: true });
  const flags = ['--disable-warning=ExperimentalWarning', o.app ?? APP, ...args, '--no-open'];
  const p = spawn(process.execPath, flags, {
    cwd: home,
    env: {
      ...process.env,
      KM_HOME: home,
      HOME: home,
      KM_PAGES: PAGES,
      KM_SLOW: '10',
      KM_GRACE_MS: '600',
      KM_LATE_MS: '300',
      KM_FLOW_MS: '600',
      KM_BAD: o.bad ?? '',
      ...o.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  p.stdout.on('data', (d: Buffer) => {
    out += d.toString();
  });
  p.stderr.on('data', (d: Buffer) => {
    out += d.toString();
  });
  for (let i = 0; i < 400 && !out.includes('#k=') && p.exitCode === null; i++) await sleep(50);
  const kind = args.includes('--practice')
    ? 'practice'
    : args.includes('--sample')
      ? 'sample'
      : 'data';
  return new Tool(home, path.join(home, kind), p, () => out);
}

/** 起動して使い、終わったら必ず止める */
export async function withTool(o: BootOptions, play: (x: Tool) => Promise<void>): Promise<void> {
  const x = await launch(o);
  try {
    await play(x);
  } finally {
    await x.quit();
  }
}
