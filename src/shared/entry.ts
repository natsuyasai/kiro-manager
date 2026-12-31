// 起動や更新に使うファイルの呼び方。Windowsでは .cmd、ほかのOSでは .sh を使う。

export type Entry = 'start' | 'update' | 'back' | 'practice' | 'sample';

/** 案内に書く、ファイルの名前。Windowsのほかでは、ターミナルに打つ形にする */
export const entryFile = (name: Entry, win: boolean): string =>
  win ? `${name}.cmd` : `./${name}.sh`;

/** 「〜を開くと」。Windowsのほかでは、ターミナルで実行する */
export const entryThen = (name: Entry, win: boolean): string =>
  `${entryFile(name, win)} を${win ? '開くと' : '実行すると'}`;

/** 「〜を開いてください」 */
export const entryPlease = (name: Entry, win: boolean): string =>
  `${entryFile(name, win)} を${win ? '開いてください' : '実行してください'}`;

/** アプリを起動した時に開いている、文字の画面の呼び名 */
export const consoleName = (win: boolean): string => (win ? 'コンソールウィンドウ' : 'ターミナル');

/** Gitがない時に勧める、入れ方 */
export const gitHelp = (win: boolean): string =>
  win
    ? 'Git for Windowsをインストールしてください。'
    : 'Gitをインストールしてください（Ubuntuなら sudo apt install git）。';
