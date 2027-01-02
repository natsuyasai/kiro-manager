// Gitのないフォルダのための「変更前の内容の保管」。フォルダにはGitの管理ファイルも印も作らない。
// 中身はハッシュを名前にして記録のフォルダに置き、どのファイルがどれだったかを keep.json に書く。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChangedFile, UndoResult } from '../../shared/types.ts';
import { Bad, messageOf, missingFolder } from '../common/errors.ts';
import { run, WIN } from '../common/proc.ts';
import { shorten } from '../common/text.ts';

export interface Limits {
  files: number;
  bytes: number;
  one: number;
}

const MB = 1024 * 1024;
export const LIMITS: Limits = {
  files: Number(process.env['KM_KEEP_FILES'] ?? 5000),
  bytes: Number(process.env['KM_KEEP_BYTES'] ?? 200 * MB),
  one: Number(process.env['KM_KEEP_ONE'] ?? 20 * MB),
};
/** 作り直せるので保管しないフォルダ */
const REMAKE = new Set(['node_modules', '.venv', 'venv', '__pycache__', '.git']);

export interface Survey {
  /** 保管できるファイル（フォルダからの場所） */
  files: string[];
  bytes: number;
  tooLarge: boolean;
  big: string[];
  /** 中にある別のGitリポジトリ */
  nested: string[];
}

const under = (rel: string, dirs: readonly string[]): boolean =>
  dirs.some((d) => rel === d || rel.startsWith(`${d}/`));

/** フォルダの中を数える。リンクはたどらない。skipの中は見ない */
export function survey(dir: string, limits: Limits = LIMITS, skip: readonly string[] = []): Survey {
  const s: Survey = { files: [], bytes: 0, tooLarge: false, big: [], nested: [] };
  const queue = [''];
  for (let at = queue.shift(); at !== undefined && !s.tooLarge; at = queue.shift()) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(dir, at), { withFileTypes: true });
    } catch {
      continue;
    }
    if (at !== '' && entries.some((e) => e.name === '.git')) s.nested.push(at);
    for (const e of entries.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const rel = at === '' ? e.name : `${at}/${e.name}`;
      if (e.isDirectory()) {
        if (!REMAKE.has(e.name.toLowerCase()) && !under(rel, skip)) queue.push(rel);
        continue;
      }
      if (!e.isFile()) continue;
      const size = fs.lstatSync(path.join(dir, rel), { throwIfNoEntry: false })?.size;
      if (size === undefined) continue;
      if (size > limits.one) {
        s.big.push(rel);
        continue;
      }
      s.files.push(rel);
      s.bytes += size;
      if (s.files.length > limits.files || s.bytes > limits.bytes) {
        s.tooLarge = true;
        break;
      }
    }
  }
  return s;
}

/** 中身の印。null はファイルがないこと */
type Hash = string | null;

interface Book {
  /** full: 始める前に全部を保管した / edits: 編集の直前に1つずつ保管する */
  mode: 'full' | 'edits';
  before: Record<string, Hash>;
  /** 編集機能が最後に書いた中身 */
  edits: Record<string, Hash>;
  /** 最後に調べた時の、変わったファイルの中身 */
  after: Record<string, Hash>;
  /** 戻す直前の中身。もう一度戻す時に使う */
  undone: Record<string, Hash>;
  /** 大きくて保管しなかったファイルと、始める前の大きさと時刻 */
  big: Record<string, string>;
  /** 保管できないまま変わったファイル */
  lost: string[];
  bytes: number;
  /** 保管した時に、別に記録するので見なかったフォルダ。古い記録にはない */
  skip?: string[];
  /** 結果を見せた後に、Kiroのほかの誰かが変えた中身。古い記録にはない */
  later?: Record<string, Hash>;
  /** 最後に見比べた時の、始める前と違うファイルの中身。古い記録にはない */
  seen?: Record<string, Hash>;
  /** 作業の間の、コマンドが動いていない時に、編集機能のほかの誰かが変えた中身。古い記録にはない */
  outside?: Record<string, Hash>;
}

const own = <T>(o: Record<string, T>, k: string): T | undefined =>
  Object.hasOwn(o, k) ? o[k] : undefined;

export type Guard = { ok: true } | { ok: false; care: string };

export class Keep {
  readonly #root: string;
  readonly #dir: string;
  readonly #one: number;
  #book: Book;
  /** 大きさと時刻が同じ間は、中身の印を読み直さない。見比べる時だけ使う */
  readonly #quick = new Map<string, { stamp: string; hash: Hash }>();

  private constructor(root: string, dir: string, one: number, book: Book) {
    this.#root = root;
    this.#dir = dir;
    this.#one = one;
    this.#book = book;
  }

  /** 始める前の保管。大きすぎるフォルダは、編集の直前に1つずつ保管する形にする */
  static take(
    root: string,
    dir: string,
    limits: Limits = LIMITS,
    skip: readonly string[] = [],
  ): Keep {
    const s = survey(root, limits, skip);
    const book: Book = {
      mode: s.tooLarge ? 'edits' : 'full',
      before: {},
      edits: {},
      after: {},
      undone: {},
      big: {},
      lost: [],
      bytes: 0,
      ...(skip.length === 0 ? {} : { skip: [...skip] }),
    };
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    const keep = new Keep(root, dir, limits.one, book);
    try {
      if (!s.tooLarge) {
        for (const rel of s.files) {
          let body: Buffer;
          try {
            body = fs.readFileSync(keep.#full(rel));
          } catch {
            // ほかのプログラムが使っていて読めない。大きいファイルと同じに、変わった時だけ伝える
            book.big[rel] = keep.#stamp(rel);
            continue;
          }
          book.before[rel] = keep.#keepBody(body);
        }
        for (const rel of s.big) book.big[rel] = keep.#stamp(rel);
      }
      keep.#save();
    } catch (e) {
      // 途中で書けなくなった。使えない保管を、記録のフォルダに残さない
      fs.rmSync(dir, { recursive: true, force: true });
      throw e;
    }
    return keep;
  }

  static open(root: string, dir: string, limits: Limits = LIMITS): Keep {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 自分が書いた記録だけを読む
    const book = JSON.parse(fs.readFileSync(path.join(dir, 'keep.json'), 'utf8')) as Book;
    return new Keep(root, dir, limits.one, book);
  }

  get mode(): Book['mode'] {
    return this.#book.mode;
  }
  get bytes(): number {
    return this.#book.bytes;
  }
  /** 保管できないまま変わったファイル */
  get lost(): string[] {
    return [...this.#book.lost];
  }

  #save(): void {
    const file = path.join(this.#dir, 'keep.json');
    fs.writeFileSync(`${file}.new`, JSON.stringify(this.#book));
    fs.renameSync(`${file}.new`, file);
  }

  #full(rel: string): string {
    return path.join(this.#root, rel);
  }
  #kept(hash: string): string {
    return path.join(this.#dir, 'files', hash);
  }

  #stamp(rel: string): string {
    const st = fs.lstatSync(this.#full(rel), { throwIfNoEntry: false });
    return st === undefined ? '' : `${st.size}:${st.mtimeMs}`;
  }
  #lose(rel: string): void {
    if (!this.#book.lost.includes(rel)) this.#book.lost.push(rel);
  }

  /** 今の中身の印。ファイルがなければnull。リンクやフォルダは誤り */
  #now(rel: string): Hash {
    const st = fs.lstatSync(this.#full(rel), { throwIfNoEntry: false });
    if (st === undefined) return null;
    if (!st.isFile()) throw new Error('ふつうのファイルではありません');
    return createHash('sha256')
      .update(fs.readFileSync(this.#full(rel)))
      .digest('hex');
  }

  /** 今の中身を保管して、その印を返す */
  #store(rel: string): Hash {
    const st = fs.lstatSync(this.#full(rel), { throwIfNoEntry: false });
    if (st === undefined) return null;
    if (!st.isFile()) throw new Error('ふつうのファイルではありません');
    return this.#keepBody(fs.readFileSync(this.#full(rel)));
  }

  #keepBody(body: Buffer): string {
    const hash = createHash('sha256').update(body).digest('hex');
    if (!fs.existsSync(this.#kept(hash))) {
      fs.writeFileSync(`${this.#kept(hash)}.new`, body);
      fs.renameSync(`${this.#kept(hash)}.new`, this.#kept(hash));
      this.#book.bytes += body.length;
    }
    return hash;
  }

  /** 編集の直前に呼ぶ。元に戻せるならok、戻せないなら利用者に見せる理由 */
  guard(rel: string): Guard {
    const b = this.#book;
    try {
      this.#safe(rel);
      const st = fs.lstatSync(this.#full(rel), { throwIfNoEntry: false });
      if (st !== undefined && !st.isFile())
        return { ok: false, care: '通常のファイルではないため、後で元に戻せません' };
      if (st !== undefined && st.size > this.#one) {
        return { ok: false, care: '大きいファイルのためバックアップがなく、後で元に戻せません' };
      }
      if (own(b.big, rel) !== undefined)
        return { ok: false, care: '読み取れなかったためバックアップがなく、後で元に戻せません' };
      const before = own(b.before, rel);
      const last = own(b.edits, rel) ?? before;
      if (last === undefined) {
        // 全部を保管した後にできたファイルは、編集機能が作ったものではない
        if (b.mode === 'full' && st !== undefined) {
          return { ok: false, care: '作業の開始後に、編集機能以外で作られたファイルです' };
        }
        b.before[rel] = this.#store(rel);
        this.#save();
        return { ok: true };
      }
      if (this.#now(rel) === last) return { ok: true };
      return { ok: false, care: '作業の開始後に、編集機能以外で変更されたファイルです' };
    } catch (e) {
      return { ok: false, care: `変更前の内容をバックアップできません（${messageOf(e)}）` };
    }
  }

  /** 注意を見た利用者が編集を許可した時に呼ぶ。Kiroの編集の直前へ戻せるよう、今の中身を保管する */
  hold(rel: string): void {
    const b = this.#book;
    try {
      this.#safe(rel);
      const st = fs.lstatSync(this.#full(rel), { throwIfNoEntry: false });
      if (st !== undefined && (!st.isFile() || st.size > this.#one)) this.#lose(rel);
      else {
        // Kiro自身の変更しか入っていなければ、始める前の中身へ戻せるままにする
        const last = own(b.edits, rel) ?? own(b.before, rel);
        if (last === undefined || this.#now(rel) !== last) {
          b.before[rel] = this.#store(rel);
          delete b.edits[rel];
          delete b.big[rel];
          // 利用者は、今の中身を見て許可した。ここから先は、Kiroの編集として扱う
          if (b.seen !== undefined) delete b.seen[rel];
          if (b.outside !== undefined) delete b.outside[rel];
        }
      }
    } catch {
      this.#lose(rel);
    }
    this.#save();
  }

  /** Kiroの編集が終わった後に呼ぶ */
  edited(rel: string): void {
    const b = this.#book;
    if (own(b.before, rel) === undefined) {
      if (b.mode === 'full' && own(b.big, rel) === undefined) b.before[rel] = null;
      else this.#lose(rel);
    }
    try {
      b.edits[rel] = this.#now(rel);
    } catch {
      return;
    }
    this.#save();
  }

  /** フォルダごとなくなっている時に、全部を消したと読んだり、元の場所にファイルを作ったりしない */
  #mustExist(): void {
    if (!fs.existsSync(this.#root)) throw new Bad(missingFolder(this.#root));
  }

  /** 記録にあるファイル。前後のどちらかで、中身のあったもの */
  known(): string[] {
    const { before, edits, after } = this.#book;
    const all = [before, edits, after].flatMap((o) => Object.entries(o));
    return [...new Set(all.filter(([, hash]) => hash !== null).map(([rel]) => rel))];
  }

  /** 保管した時に見なかったフォルダは、後でワークスペースから外れても、ずっと見ない */
  #skips(skip: readonly string[]): string[] {
    return [...new Set([...(this.#book.skip ?? []), ...skip])];
  }

  /** 比べるファイルの名前 */
  #names(skip: readonly string[]): string[] {
    const b = this.#book;
    const names = new Set([...Object.keys(b.before), ...Object.keys(b.edits)]);
    if (b.mode === 'full') {
      // 元から多くのファイルがない前提なので、増えすぎていたら途中で打ち切る
      for (const rel of survey(this.#root, { files: 20_000, bytes: Infinity, one: this.#one }, skip)
        .files) {
        names.add(rel);
      }
    }
    // ほかの作業の変更は混ぜない。許可を得てKiroが直接書いた分は含める
    return [...names]
      .filter((rel) => !under(rel, skip) || own(b.edits, rel) !== undefined)
      .toSorted();
  }

  /** 始める前と今を比べる。結果の中身も保管し、後で差分を出せるようにする */
  scan(extra: readonly string[] = []): ChangedFile[] {
    this.#mustExist();
    const b = this.#book;
    const names = this.#names(this.#skips(extra));
    for (const [rel, stamp] of Object.entries(b.big))
      if (this.#stamp(rel) !== stamp) this.#lose(rel);
    b.after = {};
    for (const rel of names) {
      if (b.lost.includes(rel) || own(b.big, rel) !== undefined) continue;
      try {
        const now = this.#now(rel);
        if (now !== (own(b.before, rel) ?? null))
          b.after[rel] = now === null ? null : this.#store(rel);
      } catch {
        this.#lose(rel);
      }
    }
    for (const rel of Object.keys(b.undone))
      if (own(b.after, rel) !== undefined) delete b.undone[rel];
    this.#save();
    return this.list();
  }

  /** 見比べる時の、今の中身の印。大きさと時刻が前と同じなら、前の印を使う */
  #glance(rel: string): Hash {
    const stamp = this.#stamp(rel);
    const old = this.#quick.get(rel);
    if (old?.stamp === stamp) return old.hash;
    const hash = this.#now(rel);
    this.#quick.set(rel, { stamp, hash });
    return hash;
  }

  /**
   * 作業の間に、前に見比べた時から変わったファイルを見比べる。コマンドの始まりと終わりに呼ぶ。
   * busyは、前に見比べた時から今までに、コマンドが動いていたかもしれないこと。
   * 動いていなかったのに、編集機能が書いていない中身に変わっていれば、ツールの変更ではない
   */
  watch(busy: boolean, extra: readonly string[] = []): void {
    if (!fs.existsSync(this.#root)) return;
    const b = this.#book;
    const seen: Record<string, Hash> = {};
    const outside = { ...b.outside };
    for (const rel of this.#names(this.#skips(extra))) {
      if (b.lost.includes(rel) || own(b.big, rel) !== undefined) continue;
      let now: Hash;
      try {
        now = this.#glance(rel);
      } catch {
        // 読めないファイルは、この後の検査が、戻せないものに挙げる
        continue;
      }
      const before = own(b.before, rel) ?? null;
      const last = Object.hasOwn(b.seen ?? {}, rel) ? own(b.seen ?? {}, rel) : before;
      // 消えたファイルを戻しても、誰かの書いたものは失われない
      if (!busy && now !== null && now !== last && now !== own(b.edits, rel)) outside[rel] = now;
      if (now !== before) seen[rel] = now;
    }
    if (same(seen, b.seen ?? {}) && same(outside, b.outside ?? {})) return;
    b.seen = seen;
    b.outside = outside;
    this.#save();
  }

  /** 作業の間の、コマンドが動いていない時に、編集機能のほかの誰かが変えた。その後に編集機能が同じ中身を書いていれば、違う */
  #outside(rel: string): boolean {
    const hash = own(this.#book.outside ?? {}, rel);
    return hash !== undefined && hash !== own(this.#book.edits, rel);
  }

  /** 始める前と今で違うファイルの名前。見るだけで、記録は変えない */
  peek(extra: readonly string[] = []): string[] {
    this.#mustExist();
    const b = this.#book;
    return this.#names(this.#skips(extra)).filter((rel) => {
      if (b.lost.includes(rel) || own(b.big, rel) !== undefined) return false;
      try {
        return this.#now(rel) !== (own(b.before, rel) ?? null);
      } catch {
        return false;
      }
    });
  }

  /** 最後に調べた時の一覧 */
  list(): ChangedFile[] {
    const b = this.#book;
    const names = new Set([...Object.keys(b.after), ...Object.keys(b.undone)]);
    return [...names].toSorted().map((file) => {
      const now = own(b.after, file) ?? own(b.undone, file) ?? null;
      const { add, del } = this.#count(own(b.before, file) ?? null, now);
      const edit = own(b.edits, file);
      const mine = edit !== undefined && edit === now;
      const origin = this.#outside(file) ? 'outside' : mine ? 'kiro' : 'unknown';
      return { file, add, del, origin, undone: own(b.undone, file) !== undefined };
    });
  }

  /** 最後に調べた時の、変わったファイルと中身の印。見せた後に変わったかを、これで見分ける */
  digest(): string {
    const { after, undone } = this.#book;
    return createHash('sha256')
      .update(JSON.stringify([sorted(after), sorted(undone)]))
      .digest('hex');
  }

  #lines(hash: Hash): string[] | null {
    if (hash === null) return [];
    const body = fs.readFileSync(this.#kept(hash));
    if (body.includes(0)) return null;
    const text = body.toString();
    if (text === '') return [];
    return text.replace(/\n$/, '').split('\n');
  }

  /** 足した行と消した行のおおよその数 */
  #count(before: Hash, after: Hash): { add: number | null; del: number | null } {
    const a = this.#lines(before);
    const b = this.#lines(after);
    if (a === null || b === null) return { add: null, del: null };
    return { add: missing(b, a), del: missing(a, b) };
  }

  /** 差分。Gitの比べる機能だけを使い、リポジトリは作らない */
  async patch(rel: string): Promise<string> {
    const b = this.#book;
    // nullは「消した」。記録がないこととは違う
    const after = Object.hasOwn(b.after, rel) ? own(b.after, rel) : own(b.undone, rel);
    const before = own(b.before, rel);
    if (after === undefined) return 'このファイルに変更はありません。';
    const none = path.join(this.#dir, 'none');
    if (!fs.existsSync(none)) fs.writeFileSync(none, '');
    const at = (h: Hash | undefined): string =>
      h === null || h === undefined ? none : this.#kept(h);
    const flags = ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color'];
    const r = await run('git', [...flags, '--', at(before), at(after)], {
      cwd: this.#dir,
      ms: 60_000,
      env: { ...process.env, GIT_DIR: WIN ? 'NUL' : '/dev/null' },
    });
    // 差があると1、比べられなければそれより大きい
    if (r.code !== 0 && r.code !== 1)
      return `差分を表示できませんでした: ${r.err.toString().slice(0, 300)}`;
    const text = r.out.toString();
    if (/^Binary files /m.test(text)) return '文字のファイルではないため表示しません。';
    // 見出しには保管場所の名前が出るので、最初の区切りから見せる
    const start = text.indexOf('\n@@ ');
    return start === -1 ? '空のファイルです。' : shorten(text.slice(start + 1));
  }

  /** 保管してある、最後に調べた時の中身 */
  contentAfter(rel: string): Buffer | null {
    const hash = own(this.#book.after, rel) ?? null;
    return hash === null ? null : fs.readFileSync(this.#kept(hash));
  }

  /** 途中にリンクがあると、フォルダの外を書き換えかねない */
  #safe(rel: string): void {
    const parts = rel.split('/');
    if (parts.some((p) => p === '' || p === '..' || p === '.'))
      throw new Error('パスが正しくありません');
    for (let i = 1; i < parts.length; i++) {
      const at = this.#full(parts.slice(0, i).join('/'));
      const st = fs.lstatSync(at, { throwIfNoEntry: false });
      if (st !== undefined && !st.isDirectory()) throw new Error('途中がフォルダではありません');
    }
  }

  #put(rel: string, hash: Hash): void {
    this.#safe(rel);
    const to = this.#full(rel);
    if (hash === null) {
      fs.rmSync(to, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(this.#kept(hash), to);
  }

  #each(files: readonly string[], one: (rel: string) => 'done' | 'changed'): UndoResult {
    const result: UndoResult = { done: [], changed: [], failed: [] };
    for (const file of files) {
      try {
        result[one(file)].push(file);
      } catch (e) {
        result.failed.push({ file, why: messageOf(e) });
      }
    }
    this.#save();
    return result;
  }

  /**
   * 選んだファイルを始める前に戻す。調べた後に変わったものは、forceがなければ触らない。
   * 検査をやり直すと、その間の利用者の変更も「調べた中身」になる。それも、同じく触らない
   */
  undo(files: readonly string[], force: boolean): UndoResult {
    this.#mustExist();
    const b = this.#book;
    return this.#each(files, (rel) => {
      const after = own(b.after, rel);
      if (after === undefined) throw new Error('戻せる変更がありません');
      const now = this.#now(rel);
      const mine = now === after && this.#byKiro(rel, after);
      if (!force && !mine) return 'changed';
      // 先に今の中身を保管して記録し、それから書き換える
      const kept = this.#store(rel);
      b.undone[rel] = kept;
      // 上書きして戻した、Kiroのものでない中身は、再適用した後も、聞くまで上書きしない
      if (!mine) b.later = { ...b.later, [rel]: kept };
      delete b.after[rel];
      this.#save();
      this.#put(rel, own(b.before, rel) ?? null);
      return 'done';
    });
  }

  /**
   * 調べた中身に、Kiroが書き終わった後の変更が入っていない。コマンドが作ったファイルは、Kiroの分とみなす。
   * コマンドが動いていない時に変わったと分かっているファイルは、Kiroの分とみなさない
   */
  #byKiro(rel: string, after: Hash): boolean {
    // 消えたファイルを戻しても、誰かの書いたものは失われない
    if (after === null) return true;
    if (this.#outside(rel)) return false;
    const edit = own(this.#book.edits, rel);
    return own(this.#book.later ?? {}, rel) !== after && (edit === undefined || edit === after);
  }

  /** 結果を見せた後に変わったファイルを覚える。Kiroは動いていないので、利用者かほかのプログラムの変更 */
  noteLater(): void {
    const b = this.#book;
    const later = { ...b.later };
    for (const rel of new Set([...this.peek(), ...Object.keys(b.after)])) {
      const seen = own(b.after, rel);
      try {
        const now = this.#now(rel);
        if (now !== (seen === undefined ? (own(b.before, rel) ?? null) : seen)) later[rel] = now;
      } catch {
        // 読めないファイルは、この後の検査が、戻せないものに挙げる
      }
    }
    this.#book.later = later;
    this.#save();
  }

  /** 戻したファイルを、戻す直前の中身にする */
  redo(files: readonly string[]): UndoResult {
    this.#mustExist();
    const b = this.#book;
    return this.#each(files, (rel) => {
      const last = own(b.undone, rel);
      if (last === undefined) throw new Error('元に戻した記録がありません');
      if (this.#now(rel) !== (own(b.before, rel) ?? null)) return 'changed';
      this.#put(rel, last);
      b.after[rel] = last;
      delete b.undone[rel];
      return 'done';
    });
  }
}

const sorted = (o: Record<string, Hash>): [string, Hash][] =>
  Object.entries(o).toSorted(([a], [b]) => (a < b ? -1 : 1));

const same = (a: Record<string, Hash>, b: Record<string, Hash>): boolean =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([k, v]) => Object.hasOwn(b, k) && b[k] === v);

/** aにあってbにない行の数（同じ行は数を合わせる） */
export function missing(a: readonly string[], b: readonly string[]): number {
  const left = new Map<string, number>();
  for (const line of b) left.set(line, (left.get(line) ?? 0) + 1);
  let n = 0;
  for (const line of a) {
    const have = left.get(line) ?? 0;
    if (have === 0) n++;
    else left.set(line, have - 1);
  }
  return n;
}
