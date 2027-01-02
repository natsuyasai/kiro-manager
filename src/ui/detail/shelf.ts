// 詳細の開き方を覚える所。詳細を閉じても、設定を開いて戻っても、画面を読み込み直しても、同じ所から続けられるようにする。
import { useCallback, useContext, useRef, useState } from 'react';
import { DraftContext, readForm } from '../common/drafts.ts';

/** 覚えておく内容と、その一部を書き換える関数。書きかけの文と同じ所に残すので、このタブを閉じると消える */
export function useKept<T extends object>(key: string, first: T): [T, (part: Partial<T>) => void] {
  const drafts = useContext(DraftContext);
  const [now, setNow] = useState(() => readForm(drafts?.get(key) ?? '', first));
  /** 1回の操作で続けて書き換えても、前の分をなくさない */
  const latest = useRef(now);
  const keep = useCallback(
    (part: Partial<T>): void => {
      const next = { ...latest.current, ...part };
      latest.current = next;
      drafts?.set(key, JSON.stringify(next));
      setNow(next);
    },
    [drafts, key],
  );
  return [now, keep];
}

const SHELL = 'kiro-manager-shell';

/** 前に選んだシェル。ブラウザーごとに覚える */
export function keptShell(): string | null {
  try {
    return localStorage.getItem(SHELL);
  } catch {
    // 保存を禁じているブラウザーでは、開いている間だけ覚える
    return null;
  }
}

export function keepShell(name: string): void {
  try {
    localStorage.setItem(SHELL, name);
  } catch {
    // 残せないだけにする
  }
}
