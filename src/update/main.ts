// update.cmd と back.cmd の中身。start.js から呼ばれ、終了コード0なら、続けてアプリを起動する。
//
// 起動に使うのは dist だけなので、新しい版は .update/work の中で作り、できてから入れ替える。
// 途中のどこで止まっても、dist は今の版のまま残る。取り込みでこのファイル自身も置き換わるので、
// 使うものは初めにすべて読み込み、途中で読み足さない。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AGAIN, entry, HERE, pleaseOf, thenOf } from '../server/common/entry.ts';
import { messageOf } from '../server/common/errors.ts';
import { appRunning } from '../server/common/home.ts';
import { asText, dig, parseJson } from '../server/common/json.ts';
import { run } from '../server/common/proc.ts';
import { alone } from './alone.ts';
import { Builds, hasTerminal, mark, readBuild } from './builds.ts';
import { checkPnpm, pnpm } from './pnpm.ts';
import { Repo } from './repo.ts';
import { Stop } from './stop.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const HOLD = path.join(ROOT, '.update');
const WORK = path.join(HOLD, 'work');
const LOG = path.join(HOLD, 'log.txt');
/** WORK/node_modules が、どの一覧から入れたものか */
const PACKED = path.join(HOLD, 'packages.txt');
const TAIL = 15;
const POLL_MS = 500;

const repo = new Repo(ROOT);
const builds = new Builds(ROOT);

const say = (text = ''): void => {
  process.stdout.write(`${text === '' ? '' : `  ${text}`}\n`);
};
const remove = (p: string): void => {
  fs.rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
};

async function waitForQuit(): Promise<void> {
  if (!appRunning()) return;
  say();
  say('アプリが起動中です。アプリを終了すると、続きを自動で行います。');
  say('実行中の作業は、アプリを終了すると停止します。次に起動した時に再開できます。');
  say(`今は終了したくない時は、この${HERE}を閉じてください。アプリは今の版のまま使えます。`);
  while (appRunning()) await sleep(POLL_MS);
  say();
}

/** 必要なパッケージの一覧が前と同じなら、前に入れたものを使う */
async function install(): Promise<void> {
  const hash = createHash('sha256').update(process.version);
  for (const f of ['pnpm-lock.yaml', 'pnpm-workspace.yaml'])
    hash.update(fs.readFileSync(path.join(WORK, f)));
  const id = hash.digest('hex');
  if (fs.existsSync(PACKED) && fs.readFileSync(PACKED, 'utf8') === id) return;
  say('必要なパッケージを取得しています。初めは数分かかることがあります…');
  fs.rmSync(PACKED, { force: true });
  // 2.17.0までの版がnpmで入れたものは、形が違うので使わない
  const modules = path.join(WORK, 'node_modules');
  if (!fs.existsSync(path.join(modules, '.modules.yaml'))) remove(modules);
  const r = await pnpm('install --frozen-lockfile --prod=false', WORK);
  fs.appendFileSync(LOG, r.text);
  if (!r.ok) {
    throw new Stop(
      '必要なパッケージを取得できませんでした。',
      [`ネットワークの接続とディスクの空き容量を確認して、${AGAIN}。`],
      r.text,
    );
  }
  fs.writeFileSync(PACKED, id);
}

/** 新しい版を、今の版に触らずに作る。できたフォルダを返す */
async function prepare(commit: string, source: string): Promise<string> {
  const made = path.join(WORK, 'dist');
  // 前に入れ替える前で止まった時は、できているものを使う
  if (readBuild(made)?.commit === commit) return made;
  fs.mkdirSync(WORK, { recursive: true });
  fs.writeFileSync(LOG, '');
  for (const name of fs.readdirSync(WORK))
    if (name !== 'node_modules') remove(path.join(WORK, name));
  await repo.export(commit, WORK, path.join(HOLD, 'index'));
  await checkPnpm(asText(dig(parseJson(source), 'packageManager')), WORK);
  await install();
  say('ビルドしています…');
  const r = await pnpm('run build', WORK);
  fs.appendFileSync(LOG, r.text);
  if (!r.ok) {
    throw new Stop(
      '新しい版をビルドできませんでした。',
      [`新しい版の側に問題がある時は、直った版が出てから、${AGAIN}。`],
      r.text,
    );
  }
  const app = path.join(made, 'app.js');
  const parsed = await run(process.execPath, ['--check', app]);
  if (parsed.code !== 0 || !fs.existsSync(path.join(made, 'pages', 'index.html'))) {
    throw new Stop(
      '新しい版が、このPCで起動できる形になりませんでした。',
      [`直った版が出てから、${AGAIN}。`],
      parsed.err.toString(),
    );
  }
  mark(made, commit);
  return made;
}

function checkNode(source: string): void {
  const needed = /\d+/.exec(asText(dig(parseJson(source), 'engines', 'node')))?.[0] ?? '0';
  if (Number.parseInt(process.versions.node, 10) >= Number(needed)) return;
  throw new Stop(
    `新しい版には Node.js ${needed} 以上が必要です（今は ${process.versions.node}）。`,
    [`https://nodejs.org/ から新しいNode.jsをインストールして、${AGAIN}。`],
  );
}

const updated = (from: string | null, to: string): string => {
  if (from === null) return `${to} に更新しました。`;
  return from === to
    ? `${to} の、いちばん新しい内容に更新しました。`
    : `${from} から ${to} に更新しました。`;
};

/** 続けてアプリを起動してよければtrue */
async function update(): Promise<boolean> {
  await repo.check();
  say('GitHubの新しい版を確認しています…');
  const to = await repo.fetch();
  await repo.checkPath(to);
  const source = await repo.read(to, 'package.json');
  const version = asText(dig(parseJson(source), 'version'));
  const now = readBuild(builds.dist);
  const newest = now?.commit === to && (await repo.head()) === to;
  // 部品をビルドできなかった時は、要るものを入れた後でもう一度開くと、ビルドし直す
  const bare = newest && !hasTerminal(builds.dist);
  if (bare) say('ターミナルの部品がまだないので、もう一度ビルドします。');
  if (newest && !bare) {
    say(`すでに最新です（${version}）。`);
    if (!appRunning()) return true;
    say('アプリはすでに起動しています。先に開いた画面を使ってください。');
    return false;
  }
  checkNode(source);
  const made = await prepare(to, source);
  if (!hasTerminal(made)) {
    say(
      'ターミナルの部品をビルドできませんでした。ほかの機能は使えますが、右の「ターミナル」だけは開けません。',
    );
    say(
      '使う時は、C++のコンパイラー、make、python3 を入れてから（Ubuntuなら sudo apt install build-essential python3）、',
    );
    say(
      `もう一度 ${pleaseOf('update')}。使わない時は、${entry('start')} で起動すると、ビルドのやり直しを省けます。`,
    );
  }
  await waitForQuit();
  await repo.forward(to);
  await builds.swap(made);
  if (now === null) {
    say(`${version} を使えるようにしました。`);
    return true;
  }
  say(updated(now.version, version));
  say(`新しい版で困った時は、アプリを終了して ${thenOf('back')}、前の版に戻せます。`);
  return true;
}

async function back(): Promise<boolean> {
  const old = readBuild(builds.previous);
  if (old === null) {
    throw new Stop('戻せる前の版がありません。', [
      `戻せるのは、${entry('update')} で更新する前の1つだけです。`,
    ]);
  }
  await waitForQuit();
  await builds.back();
  say(old.version === null ? '前の版に戻しました。' : `${old.version} に戻しました。`);
  say('新しい版で作った記録の一部は、前の版の画面に出ないことがあります。');
  say(`もう一度新しい版にする時は、${pleaseOf('update')}。`);
  return true;
}

function explain(e: unknown): void {
  const why =
    e instanceof Stop ? e : new Stop('思いがけない失敗で止まりました。', [], messageOf(e));
  say();
  say(why.message);
  for (const line of why.help) say(line);
  const raw = why.raw.trimEnd().split(/\r?\n/);
  if (raw.join('') !== '') {
    say();
    say('プログラムが出した文（終わりの部分）:');
    for (const line of raw.slice(-TAIL)) say(`  ${line}`);
  }
  say();
  const now = readBuild(builds.dist);
  if (now === null) say('起動できる版は、まだありません。');
  else {
    const version = now.version === null ? '' : `（${now.version}）`;
    say(`${thenOf('start')}、今の版${version}をそのまま使えます。`);
  }
}

async function main(): Promise<boolean> {
  if ((await alone(ROOT)) === null) {
    throw new Stop(`ほかの${HERE}で更新しています。`, ['そちらが終わるのを待ってください。']);
  }
  if (await builds.repair()) say('前の更新が途中で止まっていたため、元の版に戻しました。');
  return process.argv.includes('--back') ? await back() : await update();
}

say();
try {
  process.exitCode = (await main()) ? 0 : 1;
} catch (e) {
  explain(e);
  process.exitCode = 1;
}
say();
