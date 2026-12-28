// 書きかけの文。ほかのページやプロジェクトを開いて戻っても、続きから書けるようにする。
import { createContext, useContext, useRef, useState } from 'react';

/** 欄の名前ごとの、書きかけの文。アプリの画面だけが持ち、部品だけの見本では覚えない */
export const DraftContext = createContext<Map<string, string> | null>(null);

/** 書きかけの文、書き換える、送った分を消す。送っている間に書き足した分は残す */
export function useDraft(key: string): [string, (text: string) => void, (sent: string) => void] {
  const drafts = useContext(DraftContext);
  const [text, setText] = useState(() => drafts?.get(key) ?? '');
  /** 送り終えた時に、今の文を読む。押した時の描画の文は、もう古いかもしれない */
  const now = useRef(text);
  const keep = (next: string): void => {
    now.current = next;
    if (next === '') drafts?.delete(key);
    else drafts?.set(key, next);
    setText(next);
  };
  const drop = (sent: string): void => {
    if (now.current.startsWith(sent)) keep(now.current.slice(sent.length).trimStart());
  };
  return [text, keep, drop];
}
