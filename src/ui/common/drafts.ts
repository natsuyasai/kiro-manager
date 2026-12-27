// 書きかけの文。ほかのページやプロジェクトを開いて戻っても、続きから書けるようにする。
import { createContext, useContext, useState } from 'react';

/** 欄の名前ごとの、書きかけの文。アプリの画面だけが持ち、部品だけの見本では覚えない */
export const DraftContext = createContext<Map<string, string> | null>(null);

export function useDraft(key: string): [string, (text: string) => void] {
  const drafts = useContext(DraftContext);
  const [text, setText] = useState(() => drafts?.get(key) ?? '');
  const keep = (next: string): void => {
    if (next === '') drafts?.delete(key);
    else drafts?.set(key, next);
    setText(next);
  };
  return [text, keep];
}
