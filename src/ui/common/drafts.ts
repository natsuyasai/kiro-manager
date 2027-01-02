// 書きかけの文。ほかのページやプロジェクトを開いて戻っても、画面を読み込み直しても、続きから書けるようにする。
import { createContext, useContext, useRef, useState } from 'react';

/** 読み込み直しの後まで残す所。このタブを閉じると消える */
export type Shelf = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const MARK = 'km-draft:';
/** 送信しなかった添付は、アプリを起動し直すと消える。読み込み直した後に、ないものを付けたままにしない */
const passing = (key: string): boolean => key.startsWith('files:');

const ownShelf = (): Shelf | null => {
  try {
    return sessionStorage;
  } catch {
    // 保存を禁じているブラウザーでは、開いている間だけ覚える
    return null;
  }
};

/** 欄の名前ごとの、書きかけの文。残せない時も、開いている間は覚えている */
export class Drafts extends Map<string, string> {
  readonly #shelf: Shelf | null;

  constructor(shelf: Shelf | null = ownShelf()) {
    super();
    this.#shelf = shelf;
  }

  #try<T>(key: string, act: (shelf: Shelf, name: string) => T): T | undefined {
    if (this.#shelf === null || passing(key)) return undefined;
    try {
      return act(this.#shelf, MARK + key);
    } catch {
      // いっぱいの時などは、残せないだけにする
      return undefined;
    }
  }

  override get(key: string): string | undefined {
    return super.get(key) ?? this.#try(key, (shelf, name) => shelf.getItem(name)) ?? undefined;
  }

  override set(key: string, text: string): this {
    this.#try(key, (shelf, name) => {
      try {
        shelf.setItem(name, text);
      } catch (e) {
        // 前の文だけが残り、後で古い文が出てくることのないようにする
        shelf.removeItem(name);
        throw e;
      }
    });
    return super.set(key, text);
  }

  override delete(key: string): boolean {
    this.#try(key, (shelf, name) => shelf.removeItem(name));
    return super.delete(key);
  }
}

/** 開いている所。ページ、プロジェクト、詳細に出しているもの */
export interface Here<P extends string> {
  page: P;
  project: string;
  picked: string | null;
}

const HERE = 'here';

/** 開いている所を残す。読み込み直した後に、同じ所から始める */
export function keepHere(drafts: Map<string, string>, here: Here<string>): void {
  drafts.set(HERE, JSON.stringify(here));
}

/** 読み込み直す前に開いていた所。残っていないか、読めない時は、初めのページから始める */
export function readHere<P extends string>(
  drafts: Map<string, string>,
  pages: readonly P[],
  start: P,
): Here<P> {
  const first: Record<keyof Here<P>, unknown> = { page: start, project: '', picked: null };
  const kept = readForm(drafts.get(HERE) ?? '', first);
  const page = pages.find((p) => p === kept.page);
  // 知らないページが残っていたら、何も引き継がない
  if (page === undefined || typeof kept.project !== 'string')
    return { page: start, project: '', picked: null };
  return {
    page,
    project: kept.project,
    picked: typeof kept.picked === 'string' ? kept.picked : null,
  };
}

/** アプリの画面だけが持ち、部品だけの見本では覚えない */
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

/** 残しておいた内容。読めないか、形が違えば、初めの内容を使う */
export function readForm<T extends object>(text: string, first: T): T {
  if (text === '') return first;
  try {
    const kept: unknown = JSON.parse(text);
    const fits =
      typeof kept === 'object' && kept !== null && Object.keys(first).every((k) => k in kept);
    return fits ? { ...first, ...kept } : first;
  } catch {
    return first;
  }
}

/** いくつもの欄の、書きかけの内容。今の内容、書き換えたか、書き換える、初めの内容に戻す */
export function useFormDraft<T extends object>(
  key: string,
  first: T,
): { now: T; changed: boolean; change: (part: Partial<T>) => void; reset: () => void } {
  const [text, keep] = useDraft(key);
  const now = readForm(text, first);
  return {
    now,
    changed: text !== '',
    change: (part) => {
      const next = JSON.stringify({ ...now, ...part });
      keep(next === JSON.stringify(first) ? '' : next);
    },
    reset: () => keep(''),
  };
}
