// 送信のキーの決まり。日本語の変換を確定するEnterでは、どちらの設定でも送信しない。
import type { SendKey } from './types.ts';

export interface KeyPress {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  /** 押したままの繰り返し */
  repeat: boolean;
  /** 変換の途中 */
  isComposing: boolean;
  /** 229は、変換に使われたキー。確定の後に届くブラウザーがある */
  keyCode: number;
}

/** send: 送信する / swallow: 何もしない（改行もしない） / none: 入力欄に任せる */
export type KeyAction = 'send' | 'swallow' | 'none';

export function onEnter(e: KeyPress, mode: SendKey): KeyAction {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return 'none';
  if (e.altKey || e.shiftKey) return 'none';
  const command = e.ctrlKey || e.metaKey;
  if (mode === 'ctrl-enter' && !command) return 'none';
  return e.repeat ? 'swallow' : 'send';
}

export const KEY_HINT: Record<SendKey, string> = {
  enter: 'Enterで送信、Shift+Enterで改行',
  'ctrl-enter': 'Ctrl+Enterで送信、Enterで改行',
};
