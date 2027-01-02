// アプリを動かしているOSに合わせた、起動のファイルなどの呼び方。
import { consoleName, entryFile } from '../../shared/entry.ts';
import type { Entry } from '../../shared/entry.ts';

let known: boolean | null = null;

/** アプリから状態が届いたら、アプリの側のOSを覚える。WSLでは、ブラウザーのOSと違う */
export function noteHost(windows: boolean): void {
  known = windows;
}

/** まだ届いていない間は、ブラウザーのOSから見当を付ける */
const hostWin = (): boolean => known ?? /Windows/i.test(navigator.userAgent);

export const entry = (name: Entry): string => entryFile(name, hostWin());
export const consoleHere = (): string => consoleName(hostWin());
export const onWindows = (): boolean => hostWin();

/** 欄の名前や見本に書く、フォルダの例 */
export const sampleDir = (name: string): string =>
  onWindows() ? `C:\\work\\${name}` : `/home/me/work/${name}`;
