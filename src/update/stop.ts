/** 利用者に理由とできることを伝えて、更新を終わらせる */
export class Stop extends Error {
  /** 理由の後に並べる行 */
  readonly help: readonly string[];
  /** 相手のプログラムが出した文 */
  readonly raw: string;

  constructor(reason: string, help: readonly string[] = [], raw = '') {
    super(reason);
    this.help = help;
    this.raw = raw;
  }
}
