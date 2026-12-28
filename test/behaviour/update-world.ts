// 更新のシナリオの道具。小さな練習用のリポジトリをGitHubの代わりにし、本物のGitとnpmで update.cmd を動かす。
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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
`;

export interface Release {
  broken?: 'build' | 'app';
  slow?: boolean;
  node?: string;
  /** 取得できないパッケージに頼る */
  missing?: boolean;
}

export class UpdateWorld {
  readonly base = path.join(TMP, `更新 (${randomBytes(4).toString('hex')})`);
  readonly theirs = path.join(this.base, 'github');
  readonly mine = path.join(this.base, '手元 の道具');
  readonly #home = path.join(this.base, 'home');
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
    for (const f of ['.gitattributes', '.gitignore', 'update.cmd', 'back.cmd', 'start.cmd'])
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
    const dependencies = o.missing === true ? { nothing: '1.0.0' } : {};
    const own = { name: 'practice', version, dependencies };
    const engines = { node: o.node ?? '>=24' };
    const parts =
      o.missing === true
        ? {
            'node_modules/nothing': {
              version: '1.0.0',
              resolved: 'http://127.0.0.1:1/nothing.tgz',
              integrity: `sha512-${Buffer.alloc(64).toString('base64')}`,
            },
          }
        : {};
    this.#put('package.json', {
      ...own,
      type: 'module',
      scripts: { build: 'node build.js' },
      engines,
      broken: o.broken,
      slow: o.slow,
    });
    this.#put('package-lock.json', {
      name: own.name,
      version,
      lockfileVersion: 3,
      packages: { '': { ...own, engines }, ...parts },
    });
    if (version !== '1.0.0') {
      // 更新用のファイル自身も、新しい版で変わる
      fs.writeFileSync(path.join(this.theirs, '足したファイル.txt'), version);
      for (const f of ['update.cmd', 'src/update/main.ts'])
        fs.writeFileSync(
          path.join(this.theirs, f),
          f.endsWith('.ts')
            ? `// ${version}\n${fs.readFileSync(path.join(ROOT, f), 'utf8')}`
            : fs
                .readFileSync(path.join(ROOT, f), 'utf8')
                .replace('chcp', `rem ${version} ${'x'.repeat(300)}\r\nchcp`),
        );
    }
    this.commit(this.theirs, version);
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
    const env = {
      ...process.env,
      KM_HOME: this.#home,
      KM_BUILDS: this.#log,
      npm_config_fetch_retries: '0',
      npm_config_cache: path.join(TMP, 'npm-cache'),
      ...this.env,
    };
    const stdio = ['ignore', 'pipe', 'pipe'] as const;
    const child = WIN
      ? spawn('cmd.exe', ['/d', '/c', `${file}.cmd`], { cwd: this.mine, env, stdio: [...stdio] })
      : // Windowsでない時は、同じ順に動かす: 更新して、終了コードが0なら起動する
        spawn(
          'sh',
          ['-c', '"$0" src/update/start.js "$1" && "$0" dist/app.js', process.execPath].concat(
            file === 'back' ? ['--back'] : ['--'],
          ),
          { cwd: this.mine, env, stdio: [...stdio], detached: true },
        );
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

  async leave(): Promise<void> {
    await this.closeWindow();
    await this.quitApp();
    this.letGo();
    fs.rmSync(this.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
