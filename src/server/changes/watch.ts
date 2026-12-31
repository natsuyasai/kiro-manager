// Gitのないフォルダで、作業の間に、ツール以外が変えたファイルを見分けるための記録。
// このアプリは、ツールが動かすコマンドの始まり（許可した時）と終わりを知っている。
// コマンドが1つも動いていない間に、編集機能が書いていない中身に変わったファイルは、ツールの変更ではない。
import fs from 'node:fs';
import path from 'node:path';
import type { Json } from '../common/json.ts';
import { asText } from '../common/json.ts';
import { doubtsAbout } from '../approvals/auto.ts';
import { commandOf, isCommand } from '../approvals/policy.ts';
import type { Keep } from './keep.ts';

/** コマンドを動かす側。作業か、メインセッション */
interface Run {
  dir: string;
  cwd: string;
  /** 会話が、まだ続いている */
  alive: () => boolean;
  /** 許可して、まだ終わっていないコマンド。値は、ツールが知らせた今の状態を返す */
  going: Map<string, () => unknown>;
  /** 裏で動くコマンドがある */
  backs: () => boolean;
}

/** 見比べるフォルダ */
interface Live {
  keep: Keep;
  dir: string;
  skip: () => string[];
  /** 前に見比べた時から今までに、コマンドが動いていたかもしれない */
  open: boolean;
  /** 前に見比べた時刻と、かかった時間 */
  at: number;
  cost: number;
}

/** 急がない見比べは、かかった時間のこの倍数だけ、間を空ける */
const REST = 10;

const real = (dir: string): string => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
};
const inside = (a: string, b: string): boolean => {
  const rel = path.relative(a, b);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
/** 片方が、もう片方の中にある。コマンドは、動かしたフォルダの外も変えられるが、そこまでは分からない */
const overlap = (a: string, b: string): boolean => inside(a, b) || inside(b, a);

const ENDED = new Set(['completed', 'failed', 'cancelled']);

export class Watch {
  readonly #runs = new Map<string, Run>();
  readonly #lives = new Map<string, Live>();

  /** 会話を始めた時に呼ぶ。同じ番号の前の会話のコマンドは、もう動いていない */
  join(
    actor: string,
    at: { dir: string; cwd: string },
    alive: () => boolean,
    backs: () => boolean,
  ): void {
    const dir = real(at.dir);
    this.#runs.set(actor, { dir, cwd: at.cwd, alive, going: new Map(), backs });
    this.#after(dir);
  }

  #busy(dir: string): boolean {
    for (const [actor, run] of this.#runs) {
      // 終わった会話のコマンドは、もう動いていない
      if (!run.alive()) this.#runs.delete(actor);
      if (!run.alive() || !overlap(run.dir, dir)) continue;
      // 失敗したコマンドは、終わりの知らせが届かない。ツールが知らせた状態で見分ける
      for (const [id, state] of run.going) if (ENDED.has(asText(state()))) run.going.delete(id);
      if (run.going.size > 0 || run.backs()) return true;
    }
    return false;
  }

  #look(live: Live): void {
    const from = Date.now();
    live.keep.watch(live.open, live.skip());
    live.at = Date.now();
    live.cost = live.at - from;
    live.open = this.#busy(live.dir);
  }

  #near(dir: string): Live[] {
    return [...this.#lives.values()].filter((l) => overlap(l.dir, dir));
  }

  /** コマンドが終わったか、終わったかもしれない。ここまでの変更は、コマンドの分かもしれない */
  #after(dir: string): void {
    for (const live of this.#near(dir)) {
      live.open = true;
      this.#look(live);
    }
  }

  /**
   * バックアップのあるフォルダを、見比べ始める。もう見比べていれば、そのまま。
   * ここまでの変更（準備のコマンドや、前の検査のテスト）は、今までどおりに扱う
   */
  follow(area: string, keep: Keep, dir: string, skip: () => string[]): void {
    if (this.#lives.has(area)) return;
    const live = { keep, dir: real(dir), skip, open: true, at: 0, cost: 0 };
    this.#lives.set(area, live);
    this.#look(live);
  }

  /** 許可した操作が、これから動く。コマンドなら、その前に変わっていた分を見比べる */
  started(actor: string, tool: Json, state: () => unknown): void {
    const run = this.#runs.get(actor);
    if (run === undefined || !isCommand(tool)) return;
    for (const live of this.#near(run.dir)) {
      this.#look(live);
      live.open = true;
    }
    run.going.set(asText(tool['toolCallId']), state);
  }

  /**
   * 操作が終わった。許可を求めずに動いたコマンドは、いつ始まったか分からない。
   * 何も変えないと分かるもの（ツールは、確認なしで動かすことがある）でなければ、
   * 前に見比べた時からの変更は、コマンドの分かもしれない
   */
  ended(actor: string, tool: Json): void {
    const run = this.#runs.get(actor);
    if (run === undefined) return;
    const command = commandOf(tool) ?? '';
    const { dir: root, cwd } = run;
    const changes =
      isCommand(tool) &&
      (command === '' || doubtsAbout(command, { root, cwd, reading: true }).length > 0);
    if (run.going.delete(asText(tool['toolCallId'])) || changes) {
      this.#after(run.dir);
      return;
    }
    // 読むだけの操作や編集の終わり。次のコマンドまでの間を短く区切る。大きいフォルダでは、間を空ける
    for (const live of this.#near(run.dir))
      if (Date.now() - live.at >= live.cost * REST) this.#look(live);
  }

  /** 応答が終わった。最後のコマンドの後に変わった分を見比べて、見比べるのを終える。検査の前に呼ぶ */
  settle(area: string): void {
    const live = this.#lives.get(area);
    if (live === undefined) return;
    this.#look(live);
    this.#lives.delete(area);
  }

  /** フォルダを片付けた */
  drop(area: string): void {
    this.#lives.delete(area);
  }
}
