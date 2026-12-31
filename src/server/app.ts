#!/usr/bin/env node
// Kiroセッション管理  [--practice | --sample] [--root 場所] [--kiro 場所] [--port 番号] [--no-open]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { entry, GIT_HELP } from './common/entry.ts';
import { messageOf } from './common/errors.ts';
import { Manager } from './manager.ts';
import type { Kiro } from './common/core.ts';
import { systemDirs, within } from './projects/place.ts';
import { dataHome } from './common/home.ts';
import { WIN } from './common/proc.ts';
import { makeSamples, sampleTexts } from './samples.ts';
import { AddressBook } from './address.ts';
import type { Mode } from './address.ts';
import { manifestOf } from './manifest.ts';
import { serve } from './server.ts';
import { Store } from './common/store.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(name);
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
function stop(text: string): never {
  say(`\n${text}\n`);
  process.exit(1);
}

const PRACTICE_MARK = '.practice';

function findKiro(practice: boolean): Kiro {
  if (practice) {
    // まとめた後はJavaScript、作っている間はTypeScriptのまま動かす
    const built = path.join(HERE, 'practice-agent.js');
    const file = fs.existsSync(built) ? built : path.join(HERE, '..', 'practice', 'agent.ts');
    return { cmd: process.execPath, pre: [file], version: '練習用の模擬Kiro' };
  }
  const given = option('--kiro');
  const candidates: string[] = [];
  if (given === undefined) {
    const where = spawnSync(WIN ? 'where.exe' : 'which', ['kiro-cli'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    candidates.push(...where.stdout.split(/\r?\n/).filter((l) => l !== ''));
    const local = process.env['LOCALAPPDATA'];
    if (WIN && local !== undefined) candidates.push(path.join(local, 'Kiro-Cli', 'kiro-cli.exe'));
  } else candidates.push(given);
  const cmd = candidates.find((c) => fs.existsSync(c) && (!WIN || /\.exe$/i.test(c)));
  if (cmd === undefined) {
    const name = WIN ? 'kiro-cli.exe' : 'kiro-cli';
    return stop(
      `${name} が見つかりません。${entry('start')} --kiro "${name}のパス" で起動してください。`,
    );
  }
  const v = spawnSync(cmd, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
  const version = /\d+\.\d+\.\d+/.exec(`${v.stdout}${v.stderr}`)?.[0] ?? '不明';
  return { cmd, pre: [], version };
}

/** 日本語の名前や読み取り専用のファイルでも消せるよう、1つずつ消す。リンクの先はたどらない */
function wipe(p: string): void {
  const st = fs.lstatSync(p);
  if (st.isDirectory() && !st.isSymbolicLink()) {
    // 印は最後に消す。途中で止まっても、次に消してよいと分かる
    const names = fs.readdirSync(p).toSorted((a) => (a === PRACTICE_MARK ? 1 : -1));
    for (const name of names) wipe(path.join(p, name));
    fs.rmdirSync(p);
    return;
  }
  if (WIN) fs.chmodSync(p, 0o666);
  fs.unlinkSync(p);
}

/** 練習は毎回まっさらから始める。消すのは、自分が印を付けた練習用フォルダだけ */
function resetPractice(data: string): void {
  if (!fs.existsSync(data)) return;
  if (!fs.existsSync(path.join(data, PRACTICE_MARK))) {
    stop(`練習用のフォルダにこのアプリが作っていないものがあります: ${data}`);
  }
  try {
    wipe(data);
  } catch {
    stop('練習モードがすでに起動しています。先に開いた画面を使ってください。');
  }
}

function openStore(data: string): Store {
  try {
    return new Store(path.join(data, 'ledger.sqlite'));
  } catch (e) {
    const why = messageOf(e);
    return stop(
      /locked|busy/i.test(why)
        ? 'このアプリはすでに起動しています。先に開いた画面か、インストールしたアプリを使ってください。'
        : `記録のファイルを開けません。別のプログラムが使っていないか確認してください: ${why}`,
    );
  }
}

function openBrowser(url: string): void {
  const system = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
  const p = WIN
    ? spawn(path.join(system, 'rundll32.exe'), ['url.dll,FileProtocolHandler', url], {
        stdio: 'ignore',
        detached: true,
      })
    : // macOSには xdg-open がない
      spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], {
        stdio: 'ignore',
        detached: true,
      });
  // 開けなくても、URLはコンソールに出ている
  p.on('error', () => undefined);
  p.unref();
}

function checkTools(): void {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) {
    stop(`Node.js 22.13以上が必要です（今は${process.versions.node}）。`);
  }
  if (spawnSync('git', ['--version'], { windowsHide: true }).status !== 0) {
    stop(`Gitが見つかりません。Gitのないフォルダでも、差分の表示にGitを使います。${GIT_HELP}`);
  }
}

function pagesDir(): string {
  const given = process.env['KM_PAGES'];
  if (given !== undefined) return given;
  const beside = path.join(HERE, 'pages');
  const built = path.join(HERE, '..', '..', 'dist', 'pages');
  const pages = fs.existsSync(beside) ? beside : built;
  if (!fs.existsSync(pages)) stop('まだビルドしていません。pnpm run build を実行してください。');
  return pages;
}

/** このアプリを展開したフォルダか。新しい版に入れ替えると、消されることがある */
const isUnpacked = (dir: string): boolean =>
  fs.existsSync(path.join(dir, 'start.cmd')) && fs.existsSync(path.join(dir, 'dist'));

/** 既定のフォルダの初めの値。起動した場所の中か、そこが向かなければ利用者のフォルダの中 */
function firstRoot(): string {
  const here = process.cwd();
  const unfit = isUnpacked(here) || systemDirs().some((d) => within(d, here));
  return unfit ? path.join(os.homedir(), 'kiro-projects') : path.join(here, 'projects');
}

async function main(): Promise<void> {
  checkTools();
  const pages = pagesDir();
  const practice = flag('--practice');
  const sample = practice || flag('--sample');
  const home = dataHome();
  const mode: Mode = practice ? 'practice' : sample ? 'sample' : 'data';
  const data = path.join(home, mode);
  const kiro = findKiro(practice);
  if (practice) resetPractice(data);
  fs.mkdirSync(data, { recursive: true });
  if (practice) fs.writeFileSync(path.join(data, PRACTICE_MARK), '');
  const store = openStore(data);
  const examples = sample ? sampleTexts(makeSamples(path.join(data, 'places'))) : [];
  const given = option('--root');
  const manager = new Manager({
    store,
    data,
    kiro,
    practice,
    sample,
    examples,
    isUnpacked,
    wtRoot: sample ? path.join(data, 'kw') : path.join(os.homedir(), 'kw'),
    root: path.resolve(sample ? path.join(data, 'projects') : (given ?? firstRoot())),
  });
  if (given !== undefined && !sample) manager.setRoot(path.resolve(given));
  await manager.recover();

  let going = false;
  const quit = async (code = 0): Promise<void> => {
    if (going) return;
    going = true;
    say('\nKiroを停止して、アプリを終了します…');
    await manager.close();
    store.close();
    process.exit(code);
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(WIN ? ['SIGBREAK'] : [])]) {
    process.on(s, () => void quit());
  }
  // 思いがけない失敗でも、Kiroを残さずに止め、できることを伝える
  const crash = (e: unknown): void => {
    if (going) return;
    say(`\n内部のエラーのため、アプリを終了します: ${messageOf(e)}`);
    say('記録は残っています。もう一度起動すると、続きから再開できます。');
    setTimeout(() => process.exit(1), 10_000).unref();
    void quit(1).catch(() => process.exit(1));
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
  const port = option('--port');
  const { url, address } = await serve(manager, {
    pages,
    book: new AddressBook(home, mode),
    port: port === undefined ? undefined : Number(port),
    manifest: manifestOf(mode),
    onQuit: () => void quit(),
  });
  const kind = practice
    ? '（練習モード。Kiroもクレジットも使いません）'
    : sample
      ? '（サンプルのワークスペースで、本物のKiroを使います）'
      : '';
  say(`
  Kiroセッション管理${kind}

  画面: ${url}
  既定のフォルダ: ${manager.root}

  この${WIN ? 'ウィンドウ' : 'ターミナル'}を閉じると、Kiroも停止します。終了する時は、画面の「アプリを終了」か Ctrl+C を使ってください。
  URLには今回だけ使える鍵が入っています。ほかの人に渡さないでください。
`);
  if (address.temporary && address.wanted !== null) {
    say(`  注意: いつものアドレス（http://127.0.0.1:${address.wanted}）を、ほかのプログラムが使っているため、今回だけ別のアドレスで開きました。
  インストールしたアプリからは開けません。ほかのプログラムを終了してから起動し直すと、元に戻ります。
  戻らない時は、${entry('start')} --port 番号 で、いつものアドレスを変えられます。
`);
  }
  const risky = manager.riskyDir();
  if (risky !== null) {
    say(`  注意: プロジェクトが、このアプリを展開したフォルダの中（${risky}）にあります。
  そのフォルダを消すと、プロジェクトも消えます。移し方は、docs/setup.md の「新しい版に入れ替える」にあります。
`);
  }
  if (!flag('--no-open')) openBrowser(url);
}

try {
  await main();
} catch (e) {
  stop(`起動できませんでした: ${messageOf(e)}`);
}
