// 起動できる形（dist）の置き方。新しい版は .update の中で作り、名前の付け替えだけで入れ替える。
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AGAIN } from '../server/common/entry.ts';
import { asJson, parseJson } from '../server/common/json.ts';
import { WIN } from '../server/common/proc.ts';
import { Stop } from './stop.ts';

/** ウイルス対策などが、ファイルを短い間だけ使っていることがある */
const TRIES = 20;
const WAIT_MS = 300;
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

export interface Build {
  /** 分からなければnull。2.11までのビルドには書いていない */
  version: string | null;
  commit: string | null;
}

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const info = (dir: string): string => path.join(dir, 'package.json');
const readInfo = (dir: string): Record<string, unknown> => {
  try {
    return asJson(parseJson(fs.readFileSync(info(dir), 'utf8')));
  } catch {
    return {};
  }
};

/** 起動できる形があれば、その版を返す */
export function readBuild(dir: string): Build | null {
  if (!fs.existsSync(path.join(dir, 'app.js'))) return null;
  const { version, commit } = readInfo(dir);
  return { version: text(version), commit: text(commit) };
}

/** ターミナルの部品のうち、このPCのための分が入っているか。Linuxでは、ビルドの時にビルドする */
export function hasTerminal(dir: string): boolean {
  const part = path.join(dir, 'node_modules', 'node-pty');
  return [
    path.join(part, 'prebuilds', `${process.platform}-${process.arch}`),
    path.join(part, 'build', 'Release', 'pty.node'),
  ].some((p) => fs.existsSync(p));
}

/** 最後まで確かめたビルドに、どのコミットのものかを書く。これがないビルドは作り直す */
export function mark(dir: string, commit: string): void {
  fs.writeFileSync(info(dir), `${JSON.stringify({ ...readInfo(dir), commit })}\n`);
}

type Rename = (from: string, to: string) => void;

export class Builds {
  readonly dist: string;
  readonly previous: string;
  readonly #rename: Rename;
  readonly #wait: number;

  constructor(root: string, rename: Rename = fs.renameSync, wait = WAIT_MS) {
    this.dist = path.join(root, 'dist');
    this.previous = path.join(root, '.update', 'previous');
    this.#rename = rename;
    this.#wait = wait;
  }

  async #move(from: string, to: string): Promise<void> {
    for (let i = 1; ; i++) {
      try {
        this.#rename(from, to);
        return;
      } catch (e) {
        const code = e instanceof Error && 'code' in e ? String(e.code) : '';
        if (!BUSY.has(code) || i >= TRIES) {
          throw new Stop(
            '起動するファイルのフォルダ（dist）を入れ替えられませんでした。',
            [
              `dist の中のファイルを開いているプログラム（${WIN ? 'エディター、エクスプローラーなど' : 'エディターなど'}）を閉じて、${AGAIN}。`,
            ],
            code,
          );
        }
        await sleep(this.#wait);
      }
    }
  }

  /** 新しいものを dist にする。今までのものは、戻せるように1つだけ残す */
  async swap(fresh: string): Promise<void> {
    if (fs.existsSync(this.dist)) {
      fs.rmSync(this.previous, { recursive: true, force: true });
      await this.#move(this.dist, this.previous);
    }
    try {
      await this.#move(fresh, this.dist);
    } catch (e) {
      if (fs.existsSync(this.previous)) await this.#move(this.previous, this.dist);
      throw e;
    }
  }

  /** 入れ替えの途中で止まっていたら、元に戻す */
  async repair(): Promise<boolean> {
    if (fs.existsSync(this.dist) || readBuild(this.previous) === null) return false;
    await this.#move(this.previous, this.dist);
    return true;
  }

  /** 1つ前の版に戻す。今の版は残さない（update.cmd で、また作れる） */
  async back(): Promise<void> {
    const removed = `${this.previous}-removed`;
    fs.rmSync(removed, { recursive: true, force: true });
    if (fs.existsSync(this.dist)) await this.#move(this.dist, removed);
    try {
      await this.#move(this.previous, this.dist);
    } catch (e) {
      if (fs.existsSync(removed)) await this.#move(removed, this.dist);
      throw e;
    }
    fs.rmSync(removed, { recursive: true, force: true });
  }
}
