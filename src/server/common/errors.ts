/** ツールの側で起きた失敗。kindは画面に出す理由 */
export class Fail extends Error {
  readonly kind: string;
  constructor(kind: string, detail = '') {
    super(detail === '' ? kind : detail);
    this.name = 'Fail';
    this.kind = kind;
  }
}

const FELL = 'が途中で終了した';
const SILENT = 'から応答がない';
/** 始め直せば続けられるかもしれない失敗の、名前の作り方。nameは、画面での名前 */
export const fell = (name: string): string => `${name}${FELL}`;
export const silent = (name: string): string => `${name}${SILENT}`;
/** 始め直せば続けられるかもしれない失敗。利用上限、サインイン、設定の誤りは、始め直しても直らない */
export const isPassing = (e: unknown): boolean =>
  e instanceof Fail && (e.kind.endsWith(FELL) || e.kind.endsWith(SILENT));
const RETRY = 'ため、1回だけ自動で再開します。';
export const AGAIN = `ツール${FELL}${RETRY}`;
export function againText(e: unknown): string {
  if (!isPassing(e) || !(e instanceof Fail)) return AGAIN;
  return e.kind.endsWith(SILENT)
    ? `${e.kind.slice(0, -SILENT.length)}から応答がなかった${RETRY}`
    : `${e.kind}${RETRY}`;
}

const OVER_LIMIT =
  /rate.?limit|usage limit|quota|credit|throttl|billing|(?<!context(?: window| length)? )(?<!token )(?<!length )limit reached/i;
const SIGNED_OUT =
  /(?<![a-z])log[ _-]?in(?![a-z])|(?<![a-z])sign[ _-]?in(?![a-z])|not logged in|unauthori[sz]ed|authenticat|oauth|api key/i;
/**
 * ツールが返したエラーの文から、利用上限か、サインインが要るのかを見分ける。どのツールでも、同じ順で調べる。
 * 「logging」や「author」、会話の長さの上限（context limit）は、どちらでもない
 */
export function troubleIn(text: string): 'limit' | 'signin' | null {
  if (OVER_LIMIT.test(text)) return 'limit';
  return SIGNED_OUT.test(text) ? 'signin' : null;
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

/** そのツールにない操作を頼んだ時の理由。nameは、画面でのツールの名前 */
export const unable = (name: string): string => `この操作は、${name}では使えません`;

/** メインセッションが、フォルダがなくて止まった理由 */
export const NO_FOLDER = 'プロジェクトのフォルダが見つからない';
/** 利用者が動かしたか、名前を変えたか、ドライブが外れている */
export const MISSING = 'フォルダが見つかりません: ';
export const missingFolder = (dir: string): string =>
  `${MISSING}${dir}。移動した時は、「フォルダを付け直す」で移動先を選んでください。`;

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
