// アプリを入れている器。インストール、鍵の受け渡し、読み込み直し。
import { createContext, useContext, useSyncExternalStore } from 'react';

/** window: インストールしたウィンドウで開いている / done: 今インストールした / ready: ボタンでインストールできる / manual: ブラウザーのメニューから */
export type Install = 'window' | 'done' | 'ready' | 'manual';

export interface Shell {
  install: () => Install;
  subscribe: (changed: () => void) => () => void;
  /** ブラウザーのインストールの確認を開く */
  askInstall: () => Promise<void>;
  /** 貼り付けられたURLから鍵を受け取る。使えなければ、その理由を返す */
  takeUrl: (text: string) => Promise<string | null>;
  /** 同じブラウザーのほかの画面が、新しい鍵を受け取った */
  onKey: (changed: () => void) => () => void;
  /** 今の画面のほかに、インストールしたウィンドウも開いている */
  beside: () => Promise<boolean>;
  /** 利用者が、この画面を見ているか */
  front: () => boolean;
  onFront: (changed: () => void) => () => void;
  reload: () => void;
  close: () => void;
  /** 終了したアプリが、もう一度起動するまで待つ */
  restarted: (signal: AbortSignal) => Promise<void>;
}

/** URLの#の後ろにある鍵 */
export const keyIn = (text: string): string | null =>
  /#k=([\w-]{16,})\s*$/.exec(text.trim())?.[1] ?? null;

/** 貼り付けられたURLを調べる。アドレスが違えば、この画面からは使えない */
export function readUrl(text: string, origin: string): { key: string } | { error: string } {
  const key = keyIn(text);
  if (key === null)
    return {
      error: 'URLの中に鍵が見つかりません。#k= から後ろも含めて、全部をコピーしてください。',
    };
  const at = /^(https?:\/\/[^/#]+)/.exec(text.trim())?.[1];
  if (at !== undefined && at !== origin)
    return {
      error:
        'アドレスがこの画面と違います。アプリが今回だけ別のアドレスで開いているので、そのURLをブラウザーで開いてください。',
    };
  return { key };
}

const nothing = (): (() => void) => () => undefined;
export const ShellContext = createContext<Shell>({
  install: () => 'manual',
  subscribe: nothing,
  askInstall: async () => await Promise.resolve(),
  takeUrl: async () => await Promise.resolve(null),
  onKey: nothing,
  beside: async () => await Promise.resolve(false),
  front: () => true,
  onFront: nothing,
  reload: () => undefined,
  close: () => undefined,
  restarted: async () => await Promise.resolve(),
});

/** この画面を見ているか。別のウィンドウに移っている間はfalse */
export function useFront(): boolean {
  const shell = useContext(ShellContext);
  return useSyncExternalStore(shell.onFront, shell.front);
}

export function useInstall(): Install {
  const shell = useContext(ShellContext);
  return useSyncExternalStore(shell.subscribe, shell.install);
}
