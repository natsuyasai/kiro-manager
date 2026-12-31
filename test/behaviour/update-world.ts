// 更新のシナリオの道具。小さな練習用のリポジトリをGitHubの代わりにし、本物のGitとpnpmで update.cmd を動かす。
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import type net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { alone } from '../../src/update/alone.ts';
import { git, launch, ROOT, TMP } from '../support/boot.ts';
import type { Tool } from '../support/boot.ts';

const WIN = process.platform === 'win32';
const WAIT_MS = 60_000;

/** 練習用のリポジトリのビルド。版を言うだけのアプリを作る */
const BUILD = `
import fs from 'node:fs';
const { version, broken, slow } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
fs.appendFileSync(process.env.KM_BUILDS, version + '\\n');
if (slow) await new Promise((next) => setTimeout(next, 600_000));
if (broken === 'build') throw new Error('わざと失敗したビルド');
fs.mkdirSync('dist/pages', { recursive: true });
fs.writeFileSync('dist/pages/index.html', version);
fs.writeFileSync('dist/app.js', broken === 'app' ? 'const = 1;' : 'console.log("起動した版: ' + version + '");');
fs.writeFileSync('dist/package.json', JSON.stringify({ type: 'module', version }));
if (!process.env.KM_NO_TERMINAL) {
  fs.mkdirSync('dist/node_modules/node-pty/build/Release', { recursive: true });
  fs.writeFileSync('dist/node_modules/node-pty/build/Release/pty.node', '');
}
`;

/** 本物と同じ版のpnpmを使う */
const { packageManager } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  packageManager: string;
};

const hasPnpm = (dir: string): boolean =>
  ['', '.exe', '.cmd'].some((end) => fs.existsSync(path.join(dir, `pnpm${end}`)));

const integrity = (file: Buffer): string =>
  `sha512-${createHash('sha512').update(file).digest('base64')}`;

/** 練習用のリポジトリのpnpm-lock.yaml。使うパッケージは、多くても1つ */
function lockOf(name: string, from: string, file: Buffer): string {
  const head = "lockfileVersion: '9.0'\n\nimporters:\n\n";
  if (name === '') return `${head}  .: {}\n`;
  return `${head}  .:
    dependencies:
      ${name}:
        specifier: ${from}
        version: ${from}

packages:

  ${name}@${from}:
    resolution: {integrity: ${integrity(file)}, tarball: ${from}}
    version: 1.0.0

snapshots:

  ${name}@${from}: {}
`;
}

export interface Release {
  broken?: 'build' | 'app';
  slow?: boolean;
  node?: string;
  /** 取得できないパッケージに頼る */
  missing?: boolean;
  /** インストールの時にプログラムを動かす、許可していないパッケージに頼る */
  script?: boolean;
}

export class UpdateWorld {
  readonly base = path.join(TMP, `更新 (${randomBytes(4).toString('hex')})`);
  readonly theirs = path.join(this.base, 'github');
  readonly mine = path.join(this.base, '手元 の道具');
  readonly #home = path.join(this.base, 'home');
  /** 許可していない処理が動くと、できるファイル */
  readonly scripts = path.join(this.base, 'scripts.txt');
  readonly #log = path.join(this.base, 'builds.txt');
  /** 続けて動かす update.cmd に足す、環境変数 */
  env: Record<string, string> = {};
  /** 原因を取り除く方法 */
  repair: () => unknown = () => undefined;
  /** 何も変わっていないことを確かめるための、初めの様子 */
  before = '';
  /** 直前に動かした時に、増えたビルドの数 */
  built = 0;
  output = '';
  #child: ChildProcess | null = null;
  #builds = 0;
  #app: Tool | null = null;
  #held: net.Server | null = null;

  constructor() {
    fs.mkdirSync(this.theirs, { recursive: true });
    fs.mkdirSync(this.#home);
    fs.writeFileSync(this.#log, '');
    git(this.theirs, 'init', '--quiet', '--initial-branch=main');
    for (const f of [
      '.gitattributes',
      '.gitignore',
      'update.cmd',
      'back.cmd',
      'start.cmd',
      'update.sh',
      'back.sh',
      'start.sh',
      'pnpm-workspace.yaml',
    ])
      fs.cpSync(path.join(ROOT, f), path.join(this.theirs, f));
    for (const d of ['src/update', 'src/server/common', 'src/shared'])
      fs.cpSync(path.join(ROOT, d), path.join(this.theirs, d), { recursive: true });
    fs.writeFileSync(path.join(this.theirs, 'build.js'), BUILD);
    fs.writeFileSync(path.join(this.theirs, 'README.md'), '初めの説明\n');
    this.release('1.0.0');
    git(this.base, 'clone', '--quiet', this.theirs, this.mine);
    this.build();
  }

  release(version: string, o: Release = {}): void {
    const tarball = path.join(this.theirs, 'part.tgz');
    fs.rmSync(tarball, { force: true });
    let name = '';
    let from = '';
    let file: Buffer = Buffer.alloc(0);
    if (o.missing === true) [name, from] = ['nothing', 'http://127.0.0.1:1/nothing.tgz'];
    if (o.script === true) {
      [name, from] = ['part', 'file:part.tgz'];
      file = this.#pack();
      fs.writeFileSync(tarball, file);
    }
    this.#put('package.json', {
      name: 'practice',
      version,
      type: 'module',
      scripts: { build: 'node build.js' },
      dependencies: name === '' ? {} : { [name]: from },
      engines: { node: o.node ?? '>=24' },
      packageManager,
      broken: o.broken,
      slow: o.slow,
    });
    fs.writeFileSync(path.join(this.theirs, 'pnpm-lock.yaml'), lockOf(name, from, file));
    if (version !== '1.0.0') {
      // 更新用のファイル自身も、新しい版で変わる
      fs.writeFileSync(path.join(this.theirs, '足したファイル.txt'), version);
      for (const f of ['update.cmd', 'update.sh', 'src/update/main.ts'])
        fs.writeFileSync(
          path.join(this.theirs, f),
          f.endsWith('.ts')
            ? `// ${version}\n${fs.readFileSync(path.join(ROOT, f), 'utf8')}`
            : fs
                .readFileSync(path.join(ROOT, f), 'utf8')
                .replace('chcp', `rem ${version} ${'x'.repeat(300)}\r\nchcp`)
                .replace('\nhere=', `\n# ${version} ${'x'.repeat(300)}\nhere=`),
        );
    }
    this.commit(this.theirs, version);
  }

  /** インストールの時に、動いた印を書くパッケージ */
  #pack(): Buffer {
    const dir = path.join(this.base, 'part', 'package');
    fs.mkdirSync(dir, { recursive: true });
    const postinstall = `node -e "require('fs').writeFileSync(process.env.KM_SCRIPTS, '')"`;
    const own = { name: 'part', version: '1.0.0', scripts: { postinstall } };
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(own));
    // 相対のパスにする。Windowsのtarには、ドライブの「:」を別のPCの名前と読むものがある
    execFileSync('tar', ['-czf', 'part.tgz', 'package'], { cwd: path.dirname(dir) });
    return fs.readFileSync(path.join(dir, '..', 'part.tgz'));
  }

  #put(file: string, value: object): void {
    fs.writeFileSync(path.join(this.theirs, file), `${JSON.stringify(value, null, 2)}\n`);
  }

  commit(dir: string, message: string, all = true): void {
    if (all) git(dir, 'add', '--all');
    const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.com'];
    git(dir, ...who, 'commit', '--quiet', '--allow-empty', '-m', message);
  }

  /** 手でビルドしたことにする。どのコミットのものかは書かれない */
  build(): void {
    const { version } = JSON.parse(this.read('package.json')) as { version: string };
    const dist = path.join(this.mine, 'dist');
    fs.mkdirSync(path.join(dist, 'pages'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'app.js'), `console.log("起動した版: ${version}");`);
    fs.writeFileSync(path.join(dist, 'package.json'), JSON.stringify({ type: 'module', version }));
  }

  read(file: string): string {
    return fs.readFileSync(path.join(this.mine, file), 'utf8');
  }

  /** 手元の様子。コミット、変更したファイル、起動できる版 */
  state(): string {
    const status = git(this.mine, 'status', '--porcelain', '--branch').replace(/ \[.*\]/, '');
    return [
      git(this.mine, 'rev-parse', 'HEAD'),
      status,
      this.read('README.md'),
      this.read('dist/app.js'),
    ].join('\n');
  }

  open(file: 'update' | 'back'): ChildProcess {
    this.before = fs.existsSync(path.join(this.mine, 'dist')) ? this.state() : '';
    this.output = '';
    this.#builds = this.#count();
    // Windowsの「Path」と「PATH」が、2つにならないようにする
    const own = Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH');
    const env = {
      ...Object.fromEntries(own),
      PATH: process.env['PATH'],
      KM_HOME: this.#home,
      KM_BUILDS: this.#log,
      KM_SCRIPTS: this.scripts,
      pnpm_config_fetch_retries: '0',
      ...this.env,
    };
    const stdio = ['ignore', 'pipe', 'pipe'] as const;
    const child = WIN
      ? spawn('cmd.exe', ['/d', '/c', `${file}.cmd`], { cwd: this.mine, env, stdio: [...stdio] })
      : spawn(path.join(this.mine, `${file}.sh`), [], {
          cwd: this.mine,
          env,
          stdio: [...stdio],
          detached: true,
        });
    for (const s of [child.stdout, child.stderr])
      s.on('data', (d: Buffer) => {
        this.output += d.toString();
      });
    this.#child = child;
    return child;
  }

  async run(file: 'update' | 'back'): Promise<void> {
    this.open(file);
    await this.finish();
  }

  /** 開いたままのウィンドウが、自分で終わるのを待つ */
  async finish(): Promise<void> {
    const child = this.#child;
    if (child !== null && child.exitCode === null && child.signalCode === null)
      await once(child, 'close', { signal: AbortSignal.timeout(WAIT_MS) });
    this.#child = null;
    this.built = this.#count() - this.#builds;
  }

  #count(): number {
    return fs.readFileSync(this.#log, 'utf8').split('\n').length;
  }

  async shows(text: string): Promise<void> {
    const start = Date.now();
    while (!this.output.includes(text)) {
      if (this.#child === null || this.#child.exitCode !== null || Date.now() - start > WAIT_MS)
        throw new Error(`「${text}」が表示されません:\n${this.output}`);
      await sleep(50);
    }
  }

  async closeWindow(): Promise<void> {
    const child = this.#child;
    if (child?.pid === undefined || child.exitCode !== null) return;
    const gone = once(child, 'close');
    if (WIN) spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGHUP');
    await gone;
    this.#child = null;
  }

  async startApp(): Promise<void> {
    this.#app = await launch({ home: this.#home });
  }
  get appAlive(): boolean {
    return this.#app !== null && this.#app.process.exitCode === null;
  }
  async quitApp(): Promise<void> {
    await this.#app?.quit();
    this.#app = null;
  }

  /** ほかのウィンドウの更新が、同じフォルダを使っている */
  async hold(): Promise<void> {
    this.#held = await alone(fs.realpathSync(this.mine));
  }
  letGo(): void {
    this.#held?.close();
    this.#held = null;
  }

  /** Node.jsの版だけを、別のものに見せる */
  pretendNode(version: string): void {
    const file = path.join(this.base, 'old-node.mjs');
    fs.writeFileSync(
      file,
      `Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '${version}' } });\n`,
    );
    this.env = { ...this.env, NODE_OPTIONS: `--import=${pathToFileURL(file).href}` };
  }

  /** pnpmのない、PATHにする。Node.jsと同じフォルダにあることもあるので、Node.jsは写しを使う */
  hidePnpm(): void {
    const bin = path.join(this.base, 'bin');
    fs.mkdirSync(bin);
    fs.copyFileSync(process.execPath, path.join(bin, path.basename(process.execPath)));
    const rest = (process.env['PATH'] ?? '').split(path.delimiter).filter((d) => !hasPnpm(d));
    this.#setPath([bin, ...rest]);
  }

  /** 決まった版だけを答え、ほかの版を用意できないpnpmを、先に見つかる所に置く */
  oldPnpm(version: string): void {
    const bin = path.join(this.base, 'bin');
    fs.mkdirSync(bin);
    if (WIN) fs.writeFileSync(path.join(bin, 'pnpm.cmd'), `@echo ${version}\r\n`);
    else fs.writeFileSync(path.join(bin, 'pnpm'), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
    this.#setPath([bin, process.env['PATH'] ?? '']);
  }

  #setPath(dirs: readonly string[]): void {
    this.env = { ...this.env, PATH: dirs.join(path.delimiter) };
  }

  async leave(): Promise<void> {
    await this.closeWindow();
    await this.quitApp();
    this.letGo();
    fs.rmSync(this.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
