// ターミナルの、画面と管理アプリの両方で使う決まり。
export const TERM_COLORS = { background: '#17191e', foreground: '#eceef2' } as const;
/** さかのぼれる行の数 */
export const TERM_LINES = 3000;
/** 同時に開ける数。1つごとにシェルが動く */
export const TERM_MAX = 8;
export const TERM_FIRST = { cols: 80, rows: 24 } as const;

/** Windowsの版の番号（10.0.26100など）から、ビルドの番号を取り出す。Windowsでなければnull */
export function winBuild(os: string): number | null {
  const found = /^\d+\.\d+\.(\d+)/.exec(os)?.[1];
  return found === undefined ? null : Number(found);
}

/** 使える大きさに収める */
export const termSize = (cols: number, rows: number): { cols: number; rows: number } => ({
  cols: Math.min(500, Math.max(10, cols)),
  rows: Math.min(300, Math.max(2, rows)),
});
