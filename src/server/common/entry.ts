// このアプリが動いているOSでの、起動や更新に使うファイルの呼び方。
import { consoleName, entryFile, entryPlease, entryThen, gitHelp } from '../../shared/entry.ts';
import type { Entry } from '../../shared/entry.ts';
import { WIN } from './proc.ts';

export const entry = (name: Entry): string => entryFile(name, WIN);
export const thenOf = (name: Entry): string => entryThen(name, WIN);
export const pleaseOf = (name: Entry): string => entryPlease(name, WIN);
export const CONSOLE = consoleName(WIN);
export const GIT_HELP = gitHelp(WIN);
