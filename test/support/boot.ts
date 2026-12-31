// 本物の入口（別のプロセスとHTTP）でこのアプリを動かし、模擬の相手とつないで試すための道具。
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type {
  Area,
  Ask,
  Op,
  OpError,
  OpResult,
  Ops,
  Trust,
  PlaceInput,
  TaskKind,
  TaskView,
  View,
} from '../../src/shared/types.ts';
import { procs, WIN } from '../../src/server/common/proc.ts';
import { FIRST_PROJECT } from '../../src/shared/names.ts';
import { tempDir } from './places.ts';
import { VERSION } from '../../src/shared/version.ts';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');
/** 空白と日本語の入った場所で試す */
export const TMP = tempDir('kmt 日本-');
const APP = path.join(ROOT, 'src/server/app.ts');
export const AGENT = path.join(ROOT, 'src/practice/agent.ts');
const CLAUDE = path.join(ROOT, 'src/practice/claude.ts');
const PAGES = path.join(TMP, 'pages');
fs.mkdirSync(PAGES);
for (const f of ['index.html', 'app.js', 'app.css', 'sw.js', 'offline.js'])
  fs.writeFileSync(path.join(PAGES, f), f);
fs.cpSync(path.join(ROOT, 'src/ui/public'), PAGES, { recursive: true });

export const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: dir, encoding: 'utf8' });

export const PLAIN: PlaceInput = { name: '', base: '', about: '', prepare: '', test: '' };

/** Windowsの入口。このアプリはexeだけを起動するので、隣のファイルに書いたものを動かすexeを作る */
const SHIM = `
using System; using System.Diagnostics; using System.IO; using System.Text;
class Shim {
  // Windowsの決まりどおりに、1つの引数として囲む
  static string Q(string s) {
    var b = new StringBuilder("\\"");
    int n = 0;
    foreach (char c in s) {
      if (c == '\\\\') { n++; continue; }
      if (c == '"') { b.Append('\\\\', n * 2 + 1); } else { b.Append('\\\\', n); }
      b.Append(c);
      n = 0;
    }
    b.Append('\\\\', n * 2);
    return b.Append('"').ToString();
  }
  static int Main(string[] a) {
    if (a.Length > 0 && a[0] == "--version") { Console.WriteLine("kiro-cli 9.9.9"); return 0; }
    string here = AppDomain.CurrentDomain.BaseDirectory;
    string[] run = File.ReadAllLines(Path.ChangeExtension(System.Reflection.Assembly.GetExecutingAssembly().Location, ".run"));
    // 受け取った引数も、そのまま渡す
    var all = new StringBuilder(Q(run[1]));
    foreach (string x in a) all.Append(' ').Append(Q(x));
    var i = new ProcessStartInfo(run[0], all.ToString()) { UseShellExecute = false };
    i.EnvironmentVariables["KM_PRACTICE"] = Path.Combine(here, "p-");
    using (var p = Process.Start(i)) { p.WaitForExit(); return p.ExitCode; }
  }
}`;
function winShim(home: string, name: string, agent: string): string {
  const made = path.join(TMP, 'shim.exe');
  if (!fs.existsSync(made)) {
    const code = path.join(TMP, 'shim.cs');
    fs.writeFileSync(code, SHIM);
    // Windowsに初めから入っているコンパイラー
    const net = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'Microsoft.NET/Framework64');
    const csc = path.join(net, 'v4.0.30319', 'csc.exe');
    execFileSync(csc, ['/nologo', `/out:${made}`, code], { windowsHide: true });
  }
  const file = path.join(home, `${name}.exe`);
  if (!fs.existsSync(file)) fs.copyFileSync(made, file);
  fs.writeFileSync(path.join(home, `${name}.run`), `${process.execPath}\n${agent}\n`);
  return file;
}

function fake(home: string, name: string, agent: string): string {
  if (WIN) return winShim(home, name, agent);
  const file = path.join(home, name);
  const lines = [
    '#!/bin/sh',
    `[ "$1" = --version ] && { echo ${name} 9.9.9; exit; }`,
    `KM_PRACTICE="${home}/p-" exec "${process.execPath}" "${agent}" "$@"`,
  ];
  fs.writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o755 });
  return file;
}
/** 本物のツールのふりをする、模擬の相手の入口を作る */
export const fakeKiro = (home: string): string => fake(home, 'kiro-cli', AGENT);
export const fakeClaude = (home: string): string => fake(home, 'claude', CLAUDE);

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
  /** 後から作るプロジェクトにも当てる、任せ方 */
  trust: Trust | null = null;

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
    // つないだままにすると、間が空いた時に、相手が閉じるのと重なって失敗することがある
    const headers = {
      connection: 'close',
      ...own,
      ...(init.headers as Record<string, string> | undefined),
    };
    return await fetch(this.url + where, { ...init, headers });
  }

  async raw(op: string, args: object): Promise<Response> {
    return await this.fetch('/api/do', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op, ...args }),
    });
  }

  /** 画面と同じように、ファイルを渡す。返すのは、その番号 */
  async attach(name: string, data: Buffer): Promise<string> {
    const q = new URLSearchParams({ project: this.project, name });
    const r = await this.fetch(`/api/attach?${q}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: new Uint8Array(data),
    });
    const { id = '', error } = (await r.json()) as { id?: string; error?: string };
    if (error !== undefined) throw new Error(error);
    return id;
  }

  async do<K extends Op>(op: K, args: Ops[K]): Promise<OpResult<K>> {
    const r = await this.raw(op, args);
    const body = (await r.json()) as OpResult<K> & Partial<OpError>;
    if (!r.ok)
      throw new Error(`${body.error ?? ''}${body.field === undefined ? '' : ` [${body.field}]`}`);
    if (op === 'newProject' && this.trust !== null) {
      const { id = '' } = body as Partial<OpResult<'newProject'>>;
      await this.do('setTrust', { project: id, trust: this.trust });
    }
    return body;
  }

  /** どのプロジェクトでも、この任せ方にする */
  async setTrust(trust: Trust): Promise<void> {
    this.trust = trust;
    for (const p of (await this.view()).projects)
      await this.do('setTrust', { project: p.id, trust });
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
      // Windowsでは、プロセスの起動とGitに数倍かかり、GitHubの機械は、日によってさらに倍ほど遅い
      if (Date.now() - start > (WIN ? 6 * ms : ms)) {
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
    // 1つずつ確認する任せ方で、カードを順に押す
    await this.setTrust('each');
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
            if (answer !== undefined) await this.do('permit', { id: a.id, yes: answer });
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

  /** 終わっている。止められた時は、番号の代わりに合図が残る */
  #over(): boolean {
    return this.process.exitCode !== null || this.process.signalCode !== null;
  }

  async kill(): Promise<void> {
    if (this.#over()) return;
    const gone = once(this.process, 'exit');
    this.process.kill('SIGKILL');
    await gone;
  }

  async quit(): Promise<number | null> {
    if (this.#over()) return this.process.exitCode;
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
  fs.mkdirSync(path.join(home, 'here'), { recursive: true });
  // このPCに入っている本物のClaude Codeを、見つけて使わないようにする
  const alone = args.some((a) => a === '--claude' || a === '--practice') ? [] : ['--no-claude'];
  const flags = [
    '--disable-warning=ExperimentalWarning',
    o.app ?? APP,
    ...args,
    ...alone,
    '--no-open',
  ];
  const p = spawn(process.execPath, flags, {
    cwd: home,
    env: {
      ...process.env,
      KM_HOME: home,
      HOME: home,
      // Windowsの利用者のフォルダ。本当のフォルダに書かないようにする
      USERPROFILE: home,
      KM_HERE: path.join(home, 'here'),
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
  // 検査用のWindowsが混んでいると、起動だけで20秒を超えることがある
  const until = Date.now() + (WIN ? 90_000 : 20_000);
  while (!out.includes('#k=') && p.exitCode === null && Date.now() < until) await sleep(50);
  const kind = args.includes('--practice')
    ? 'practice'
    : args.includes('--sample')
      ? 'sample'
      : 'data';
  return new Tool(home, path.join(home, kind), p, () => out);
}

/** このアプリと、このアプリが起動して、今も動いているもの */
export function running(x: Tool): { pid: number; cwd: string }[] {
  if (!WIN) {
    return fs.readdirSync('/proc').flatMap((pid) => {
      try {
        const env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
        if (!env.includes(`KM_HOME=${x.home}\0`)) return [];
        return [{ pid: Number(pid), cwd: fs.readlinkSync(`/proc/${pid}/cwd`) }];
      } catch {
        return [];
      }
    });
  }
  // Windowsでは、ほかのプロセスの環境変数を読めない。模擬のKiroが残した、番号と場所の記録を使う
  const seen = fs.readdirSync(path.join(x.home, 'here')).map((pid) => ({
    pid: Number(pid),
    cwd: fs.readFileSync(path.join(x.home, 'here', pid), 'utf8'),
  }));
  return [{ pid: x.process.pid ?? 0, cwd: x.home }, ...seen].filter((p) => {
    try {
      return process.kill(p.pid, 0);
    } catch {
      return false;
    }
  });
}

/** 残っている番号のうち、記録した後に始まった、別のプログラムのものを除く。Windowsは番号をすぐに使い回す */
export async function stillOurs(x: Tool, pids: readonly number[]): Promise<number[]> {
  const all = WIN ? await procs() : null;
  if (all === null) return [...pids];
  return pids.filter((pid) => {
    const file = path.join(x.home, 'here', String(pid));
    if (pid === x.process.pid || !fs.existsSync(file)) return true;
    // 1601年からの100ナノ秒単位を、1970年からのミリ秒に直す
    const began = Number(all.find((p) => p.pid === pid)?.start ?? 0) / 10_000 - 11_644_473_600_000;
    return began <= fs.statSync(file).mtimeMs + 1000;
  });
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
