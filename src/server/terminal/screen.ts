// ターミナルの今の画面。シェルの出した文字を、画面のない端末に書いて覚える。
// 画面を開き直した時や、別のウィンドウで開いた時は、ここから続きを渡す。記録には残さない。
import { SerializeAddon } from '@xterm/addon-serialize';
import headless from '@xterm/headless';
import type { TermEvent } from '../../shared/types.ts';
import { TERM_COLORS, TERM_LINES, winBuild } from '../../shared/term.ts';

/** 書き終わっていない文字がこれを超えたら、シェルの出力を少し待たせる */
const HIGH = 1_000_000;
const LOW = 200_000;

/** 「#17191e」を、端末の問い合わせへの答えの形にする */
const answerOf = (code: number, color: string): string => {
  const [r, g, b] = [1, 3, 5].map((i) => color.slice(i, i + 2).repeat(2));
  return `\u001B]${code};rgb:${r}/${g}/${b}\u001B\\`;
};

export class TermScreen {
  readonly #term: headless.Terminal;
  readonly #save = new SerializeAddon();
  readonly #watchers = new Set<(e: TermEvent) => void>();
  readonly #build: number | null;
  readonly #hold: (on: boolean) => void;
  #pending = 0;
  #held = false;
  #gone = false;

  /** replyは、カーソルの位置などの問い合わせに、端末として答える文字 */
  constructor(o: {
    cols: number;
    rows: number;
    os?: string;
    reply: (text: string) => void;
    hold: (on: boolean) => void;
  }) {
    this.#build = winBuild(o.os ?? '');
    this.#hold = o.hold;
    this.#term = new headless.Terminal({
      cols: o.cols,
      rows: o.rows,
      scrollback: TERM_LINES,
      allowProposedApi: true,
      ...(this.#build === null
        ? {}
        : { windowsPty: { backend: 'conpty', buildNumber: this.#build } }),
    });
    this.#term.loadAddon(this.#save);
    this.#term.onData(o.reply);
    for (const [code, color] of [
      [10, TERM_COLORS.foreground],
      [11, TERM_COLORS.background],
    ] as const)
      this.#term.parser.registerOscHandler(code, (data) => {
        if (data !== '?') return false;
        o.reply(answerOf(code, color));
        return true;
      });
  }

  get cols(): number {
    return this.#term.cols;
  }
  get rows(): number {
    return this.#term.rows;
  }

  #tell(e: TermEvent): void {
    for (const watch of this.#watchers) watch(e);
  }

  /** 書き終わってから知らせる。途中から見始めても、同じ文字が2回届かない */
  write(text: string): void {
    if (this.#gone) return;
    this.#pending += text.length;
    if (!this.#held && this.#pending > HIGH) this.#hold((this.#held = true));
    this.#term.write(text, () => {
      this.#pending -= text.length;
      if (this.#held && this.#pending < LOW) this.#hold((this.#held = false));
      this.#tell({ kind: 'out', text });
    });
  }

  resize(cols: number, rows: number): void {
    this.#term.write('', () => {
      this.#term.resize(cols, rows);
      this.#tell({ kind: 'size', cols, rows });
    });
  }

  over(code: number): void {
    this.#term.write('', () => this.#tell({ kind: 'over', code }));
  }

  /** 今の画面を渡してから、続きを渡し続ける。返すのは、やめる時に呼ぶもの */
  watch(tell: (e: TermEvent) => void): () => void {
    let on = true;
    this.#term.write('', () => {
      if (!on) return;
      const { cols, rows } = this;
      tell({ kind: 'start', cols, rows, build: this.#build, text: this.#save.serialize() });
      this.#watchers.add(tell);
    });
    return () => {
      on = false;
      this.#watchers.delete(tell);
    };
  }

  dispose(): void {
    this.#gone = true;
    this.#watchers.clear();
    this.#term.dispose();
  }
}
