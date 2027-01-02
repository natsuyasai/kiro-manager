// このアプリが動いているOSでの、起動や更新に使うファイルの呼び方。
import { consoleName, entryFile, entryPlease, entryThen, gitHelp } from '../../shared/entry.ts';
import type { Entry } from '../../shared/entry.ts';
import { WIN } from './proc.ts';

export const entry = (name: Entry): string => entryFile(name, WIN);
export const thenOf = (name: Entry): string => entryThen(name, WIN);
export const pleaseOf = (name: Entry): string => entryPlease(name, WIN);
export const CONSOLE = consoleName(WIN);
export const GIT_HELP = gitHelp(WIN);

/** 直した後に、同じファイルをもう一度使ってもらう時の文。「もう一度開いてください」 */
export const AGAIN = WIN ? 'もう一度開いてください' : 'もう一度実行してください';

/** 更新を動かしている、文字の画面の呼び名 */
export const HERE = WIN ? 'ウィンドウ' : 'ターミナル';
