// 長い設定のページの上に置く、項目の一覧。押すと、その項目へ移る。
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

const headsIn = (page: Element | null | undefined): HTMLElement[] => [
  ...(page?.querySelectorAll<HTMLElement>('h2') ?? []),
];

export function PageIndex(): ReactNode {
  const nav = useRef<HTMLElement>(null);
  const [names, setNames] = useState<readonly string[]>([]);
  // 項目は、後から増えたり減ったりする。見出しをそのまま使い、名前を2か所に書かない
  useEffect(() => {
    const page = nav.current?.closest('.page');
    if (page === null || page === undefined) return undefined;
    const read = (): void => {
      const next = headsIn(page).map((h) => h.textContent);
      setNames((was) => (was.join('\n') === next.join('\n') ? was : next));
    };
    read();
    const changes = new MutationObserver(read);
    changes.observe(page, { childList: true, subtree: true });
    return () => changes.disconnect();
  }, []);
  const go = (at: number): void => {
    const head = headsIn(nav.current?.closest('.page'))[at];
    if (head === undefined) return;
    head.tabIndex = -1;
    head.focus({ preventScroll: true });
    head.scrollIntoView({ block: 'start' });
  };
  return (
    <nav className="page-index" aria-label="このページの項目" ref={nav}>
      {names.map((name, i) => (
        <button key={name} type="button" className="link" onClick={() => go(i)}>
          {name}
        </button>
      ))}
    </nav>
  );
}
