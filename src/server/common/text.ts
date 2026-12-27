import { StringDecoder } from 'node:string_decoder';

/** 長すぎる文を切り、切ったことを書く */
export const cut = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n)}\n（長いため${s.length - n}文字を省略）` : s;

/** 長い出力の、終わりのほうだけを残す。テストの結果は終わりに出る */
export class Tail {
  readonly #max: number;
  readonly #chunks: Buffer[] = [];
  #size = 0;
  #cut = false;

  constructor(max: number) {
    this.#max = max;
  }

  push(d: Buffer): void {
    this.#chunks.push(d);
    this.#size += d.length;
    for (let first = this.#chunks[0]; first !== undefined; first = this.#chunks[0]) {
      if (this.#size - first.length < this.#max) return;
      this.#size -= first.length;
      this.#chunks.shift();
      this.#cut = true;
    }
  }

  text(): string {
    const all = Buffer.concat(this.#chunks);
    // 文字の途中から始まると、全体の文字コードを読み違える。次の行から読む
    return decodeOutput(this.#cut ? all.subarray(all.indexOf('\n') + 1) : all);
  }
}

const MAX_DIFF = 200_000;

/** 長い差分は行の切れ目で止め、続きがあることを必ず書く。全部を見たと思って承認しないようにする */
export function shorten(diff: string, max = MAX_DIFF): string {
  if (diff.length <= max) return diff;
  const end = diff.lastIndexOf('\n', max);
  const shown = diff.slice(0, end === -1 ? max : end);
  const rest = diff.slice(shown.length).replace(/^\n/, '').replace(/\n$/, '').split('\n').length;
  return `${shown}\n長いため、ここまでを表示しています。残りの${rest}行は、お使いのエディターかGitのツールで確認してください。`;
}

/** 届いたかたまりを行に分ける。日本語の1文字が途中で切れて届いても壊れない */
export class LineReader {
  readonly #decoder = new StringDecoder('utf8');
  #rest = '';

  push(chunk: Buffer): string[] {
    const parts = (this.#rest + this.#decoder.write(chunk)).split('\n');
    this.#rest = parts.pop() ?? '';
    return parts.map((l) => l.trim()).filter((l) => l !== '');
  }
}

/** コマンドの出力を読む。UTF-8でなければ、日本語版Windowsの文字コードとして読む */
export function decodeOutput(buffer: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    text = new TextDecoder('shift_jis').decode(buffer);
  }
  // 色の指定は画面では要らないので外す
  // oxlint-disable-next-line no-control-regex -- 色の指定は制御文字で始まる
  return text.replaceAll(/\u001B\[[0-9;]*[A-Za-z]/g, '');
}
