// 更新のためのGitの操作。手元の変更を消す操作は使わない。
import fs from 'node:fs';
import path from 'node:path';
import { GIT_HELP, pleaseOf } from '../server/common/entry.ts';
import { run } from '../server/common/proc.ts';
import type { RunResult } from '../server/common/proc.ts';
import { Stop } from './stop.ts';

const BRANCH = 'main';
const THEIRS = `refs/remotes/origin/${BRANCH}`;
const SHOWN = 10;

const names = (r: RunResult): string[] =>
  r.out
    .toString()
    .split('\0')
    .filter((f) => f !== '');
const listed = (files: readonly string[]): string[] => [
  ...files.slice(0, SHOWN).map((f) => `  ${f}`),
  ...(files.length > SHOWN ? [`  ほか${files.length - SHOWN}件`] : []),
];

export class Repo {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  async #try(args: string[], env: Record<string, string> = {}): Promise<RunResult> {
    return await run('git', ['-c', 'core.quotePath=false', ...args], {
      cwd: this.#root,
      // 名前とパスワードを、見えない所で待ち続けない
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
    });
  }

  async #git(args: string[], env: Record<string, string> = {}): Promise<RunResult> {
    const r = await this.#try(args, env);
    if (r.code !== 0) throw new Stop('Gitの操作に失敗しました。', [], r.err.toString());
    return r;
  }

  async #text(...args: string[]): Promise<string> {
    return (await this.#git(args)).out.toString().trim();
  }

  /** 手元が、そのまま新しい版に進められる状態か */
  async check(): Promise<void> {
    if ((await this.#try(['--version'])).code !== 0) {
      throw new Stop('Gitが見つかりません。', [GIT_HELP]);
    }
    const top = await this.#try(['rev-parse', '--show-prefix']);
    // 別のリポジトリの中に展開した時は、そのリポジトリの中の位置が返る
    if (!fs.existsSync(path.join(this.#root, '.git')) || top.out.toString().trim() !== '') {
      throw new Stop('git clone で取得したフォルダではないため、更新できません。', [
        `zipで取得した時は、git clone で別のフォルダに取得し直し、そこの ${pleaseOf('update')}。`,
        '会話と設定はこのフォルダの外にあるので、そのまま使えます。',
      ]);
    }
    if (top.code !== 0) {
      throw new Stop('Gitが、このフォルダを読めませんでした。', [], top.err.toString());
    }
    const branch = await this.#text('rev-parse', '--abbrev-ref', 'HEAD');
    if (branch !== BRANCH) {
      throw new Stop(`${BRANCH} 以外のブランチを開いています（今は ${branch}）。`, [
        `git switch ${BRANCH} を実行してから、もう一度開いてください。`,
      ]);
    }
    const lock = path.resolve(
      this.#root,
      await this.#text('rev-parse', '--git-path', 'index.lock'),
    );
    if (fs.existsSync(lock)) {
      throw new Stop('ほかのGitの操作が終わっていません。', [
        'Gitを使っているプログラム（エディターなど）の操作が終わってから、もう一度開いてください。',
        `何も動いていないのに続く時は、途中で止まった操作の跡です。次のファイルを消してください: ${lock}`,
      ]);
    }
    const changed = names(await this.#git(['diff', '--name-only', '-z', 'HEAD']));
    if (changed.length > 0) {
      throw new Stop('手元で変更したファイルがあります。', [
        ...listed(changed),
        '残したい時: 変更したファイルを、ほかのフォルダにコピーしておきます。',
        '元に戻す時: git restore --staged --worktree "ファイル" を実行します。変更は消えます。',
        '元に戻してから、もう一度開いてください。',
      ]);
    }
  }

  /** GitHubの今の版を取得する。手元のファイルは変わらない */
  async fetch(): Promise<string> {
    const refs = `+refs/heads/${BRANCH}:${THEIRS}`;
    const r = await this.#try(['fetch', '--no-tags', 'origin', refs]);
    if (r.code !== 0) {
      throw new Stop(
        'GitHubから新しい版を取得できませんでした。',
        ['ネットワークの接続を確認して、もう一度開いてください。'],
        r.err.toString(),
      );
    }
    return await this.#text('rev-parse', THEIRS);
  }

  async head(): Promise<string> {
    return await this.#text('rev-parse', 'HEAD');
  }

  /** 手元を変えずに、新しい版へ進めるか */
  async checkPath(to: string): Promise<void> {
    const ahead = Number(await this.#text('rev-list', '--count', `${to}..HEAD`));
    if (ahead > 0) {
      throw new Stop(`GitHubにないコミットが、手元に${ahead}件あります。`, [
        '自動ではまとめられません。git log origin/main..HEAD で内容を確認してください。',
      ]);
    }
    const added = names(
      await this.#git(['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', 'HEAD', to]),
    );
    const met = added.filter((f) => fs.existsSync(path.join(this.#root, f)));
    if (met.length > 0) {
      throw new Stop('新しい版と同じ名前のファイルが手元にあります。', [
        ...listed(met),
        '名前を変えるか、ほかのフォルダへ移してから、もう一度開いてください。',
      ]);
    }
  }

  async read(commit: string, file: string): Promise<string> {
    return await this.#text('show', `${commit}:${file}`);
  }

  /** ある版のファイルを、別のフォルダへ書き出す。手元のファイルも、Gitの記録も変えない */
  async export(commit: string, dir: string, index: string): Promise<void> {
    const env = { GIT_INDEX_FILE: index };
    fs.rmSync(index, { force: true });
    await this.#git(['read-tree', commit], env);
    const prefix = path.relative(this.#root, dir).replaceAll('\\', '/');
    await this.#git(['checkout-index', '--all', '--force', `--prefix=${prefix}/`], env);
    fs.rmSync(index, { force: true });
  }

  /** 手元を新しい版へ進める。重なるファイルがあれば、Gitが何も変えずに断る */
  async forward(to: string): Promise<void> {
    await this.#git(['merge', '--ff-only', '--no-overwrite-ignore', '--quiet', to]);
  }
}
