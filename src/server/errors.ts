/** Kiroの側で起きた失敗。kindは画面に出す理由 */
export class Fail extends Error {
  readonly kind: string;
  constructor(kind: string, detail = '') {
    super(detail === '' ? kind : detail);
    this.name = 'Fail';
    this.kind = kind;
  }
}

/** 今はできない操作や、入力の誤り。文をそのまま画面に出す */
export class Bad extends Error {
  override name = 'Bad';
  /** 誤りのある入力欄。画面はその欄のそばに出す */
  readonly field: string | undefined;
  constructor(message: string, field?: string) {
    super(message);
    this.field = field;
  }
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function reasonOf(e: unknown): string {
  if (e instanceof Fail) return e.message === e.kind ? e.kind : `${e.kind}（${e.message}）`;
  if (e instanceof Bad) return e.message;
  return `このアプリの内部でエラーが起きました（${messageOf(e).slice(0, 300)}）`;
}

export function must(ok: boolean, message: string, field?: string): asserts ok {
  if (!ok) throw new Bad(message, field);
}

export function found<T>(value: T | null | undefined, message: string): T {
  if (value === undefined || value === null) throw new Bad(message);
  return value;
}
