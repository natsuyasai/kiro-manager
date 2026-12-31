// Kiroとのやり取りの記録。止まった時に、どこまで進んだかを調べるためのもの。
// 残すのは、種類、順番、時刻、大きさだけ。文の中身、コマンド、パス、名前、セッションの番号は、決して書かない。
import fs from 'node:fs';
import path from 'node:path';
import { asText, dig } from '../common/json.ts';
import type { Json } from '../common/json.ts';

/** 残すファイルの数。1日に1つ */
const KEEP = 7;
/** 1日分の上限。超えたら、その日はもう書かない */
const MAX = 5_000_000;
/** 同じ種類が続いた時に、まとめて書くまでの長さ */
const GATHER_MS = 2000;

const HEAD = `# ツールとのやり取りの記録。時刻はUTC（Kiroのログと同じ）。
# 種類、順番、時刻、大きさだけを残しています。文の中身、コマンド、パス、名前、セッションの番号は書いていません。
# → はツールへ、← はツールから。#は求めの番号で、答えにも同じ番号が付きます。
`;

/** 決まった名前に見えるものだけを書く。中身が紛れ込まないようにする */
export const plain = (v: unknown): string => {
  const s = asText(v);
  return /^[a-z_$][a-z0-9_$/.-]{0,60}$/i.test(s) ? s : s === '' ? '' : '（ほかの名前）';
};

const size = (bytes: number): string =>
  bytes < 1000 ? `${bytes}B` : `${(bytes / 1000).toFixed(1)}KB`;

export class Trace {
  readonly dir: string;
  readonly #counts = new Map<string, number>();
  #day = '';
  #size = 0;

  constructor(dir: string) {
    this.dir = dir;
  }

  /** 1つのKiro分。whoは「メインセッション」のような種類で、利用者の付けた名前ではない */
  open(who: string): Line {
    const n = (this.#counts.get(who) ?? 0) + 1;
    this.#counts.set(who, n);
    return new Line((text) => this.#write(`${who}${n} ${text}`));
  }

  #write(text: string): void {
    const at = new Date().toISOString();
    const line = `${at} ${text}\n`;
    try {
      const day = at.slice(0, 10);
      const file = path.join(this.dir, `${day}.txt`);
      if (day !== this.#day) {
        fs.mkdirSync(this.dir, { recursive: true });
        if (!fs.existsSync(file)) fs.writeFileSync(file, HEAD);
        this.#size = fs.statSync(file).size;
        this.#day = day;
        const old = fs.readdirSync(this.dir).filter((f) => /^\d{4}-\d\d-\d\d\.txt$/.test(f));
        for (const f of old.toSorted().slice(0, -KEEP)) fs.rmSync(path.join(this.dir, f));
      }
      if (this.#size > MAX) return;
      this.#size += Buffer.byteLength(line);
      fs.appendFileSync(file, line);
    } catch {
      // 記録を残せなくても、作業は続ける
    }
  }
}

export class Line {
  readonly #write: (text: string) => void;
  /** 答えを待っている、こちらからの求め */
  readonly #mine = new Map<unknown, { name: string; at: number }>();
  /** Kiroからの求め。番号は、届いた順に付け直す */
  readonly #theirs = new Map<unknown, string>();
  #asked = 0;
  #same = { text: '', more: 0, bytes: 0 };
  #timer: NodeJS.Timeout | undefined;

  constructor(write: (text: string) => void) {
    this.#write = write;
  }

  /** このアプリの側で起きたこと */
  note(text: string): void {
    this.flush();
    this.#write(text);
  }

  sent(m: Json, bytes: number): void {
    const id = m['id'];
    const method = plain(m['method']);
    if (method !== '') {
      if (id !== undefined) this.#mine.set(id, { name: method, at: Date.now() });
      const option = method.endsWith('set_config_option')
        ? plain(dig(m, 'params', 'configId'))
        : '';
      this.note(`→ ${method}${option === '' ? '' : ` ${option}`}${this.#tag(id)} ${size(bytes)}`);
      return;
    }
    const type = plain(m['type']);
    if (type !== '') {
      const what = plain(dig(m, 'request', 'subtype'));
      this.note(`→ ${type}${what === '' ? '' : ` ${what}`} ${size(bytes)}`);
      return;
    }
    const code = dig(m, 'error', 'code');
    const how =
      typeof code === 'number' ? `誤り ${code}` : plain(dig(m, 'result', 'outcome', 'outcome'));
    this.note(`→ 答え ${this.#theirs.get(id) ?? '#?'} ${how}`);
  }

  /** 求めと答えの形が違うツールから届いたもの。種類の名前だけを渡す */
  took(names: readonly string[], bytes: number): void {
    this.#gather(
      `← ${names
        .map(plain)
        .filter((x) => x !== '')
        .join(' ')}`,
      bytes,
    );
  }

  got(m: Json, bytes: number): void {
    const id = m['id'];
    const method = plain(m['method']);
    if (method === '') {
      const code = dig(m, 'error', 'code');
      const how = typeof code === 'number' ? `誤り ${code}` : plain(dig(m, 'result', 'stopReason'));
      const mine = this.#mine.get(id);
      this.#mine.delete(id);
      const what =
        mine === undefined
          ? '待っていない答え'
          : `答え${this.#tag(id)} ${mine.name} ${Date.now() - mine.at}ms`;
      this.note(`← ${what}${how === '' ? '' : ` ${how}`} ${size(bytes)}`);
      return;
    }
    if (id !== undefined && id !== null) {
      const tag = `#K${++this.#asked}`;
      this.#theirs.set(id, tag);
      const kind = plain(dig(m, 'params', 'toolCall', 'kind'));
      this.note(`← 求め ${tag} ${method}${kind === '' ? '' : ` ${kind}`} ${size(bytes)}`);
      return;
    }
    const update = dig(m, 'params', 'update');
    const parts = [
      method,
      plain(dig(update, 'sessionUpdate')),
      plain(dig(update, '_meta', 'kiro', 'kind')),
      plain(dig(update, 'kind')),
      plain(dig(update, 'status')),
    ];
    this.#gather(`← ${parts.filter((x) => x !== '').join(' ')}`, bytes);
  }

  #tag(id: unknown): string {
    return typeof id === 'number' ? ` #${id}` : '';
  }

  /** 途中の文は何百も届く。初めの1つはすぐに書き、続きは数だけを書く */
  #gather(text: string, bytes: number): void {
    if (text === this.#same.text) {
      this.#same.more++;
      this.#same.bytes += bytes;
      this.#timer ??= setTimeout(() => this.#more(), GATHER_MS).unref();
      return;
    }
    this.flush();
    this.#same.text = text;
    this.#write(`${text} ${size(bytes)}`);
  }

  #more(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const { text, more, bytes } = this.#same;
    if (more > 0) this.#write(`${text} ほか${more}件 ${size(bytes)}`);
    this.#same = { text, more: 0, bytes: 0 };
  }

  flush(): void {
    this.#more();
    this.#same.text = '';
  }
}
