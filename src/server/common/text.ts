import { StringDecoder } from 'node:string_decoder';

/** 長すぎる文を切り、切ったことを書く */
export const cut = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n)}\n（長いため${s.length - n}文字を省略）` : s;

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
