// 切り替えの見出し。詳細と設定で、同じ部品を使う。左右の矢印キーでも移れる。
import { useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

const MOVES: Readonly<Record<string, (at: number, count: number) => number>> = {
  ArrowRight: (at, count) => (at + 1) % count,
  ArrowLeft: (at, count) => (at + count - 1) % count,
  Home: () => 0,
  End: (_at, count) => count - 1,
};

/** 矢印キー、Home、Endで移る先。ほかのキーならnull */
export const tabAfter = (key: string, at: number, count: number): number | null =>
  MOVES[key]?.(at, count) ?? null;

export interface TabItem<T extends string> {
  id: T;
  name: string;
  /** 名前の後ろに添える数 */
  count?: number;
}

/** 見出しに合う中身の枠に付けるもの。idは、TabListと同じにする */
export const panelOf = (
  id: string,
  tab: string,
): { role: 'tabpanel'; id: string; 'aria-labelledby': string } => ({
  role: 'tabpanel',
  id: `${id}-panel-${tab}`,
  'aria-labelledby': `${id}-tab-${tab}`,
});

export function TabList<T extends string>({
  id,
  label,
  items,
  now,
  className = 'row tabs',
  onPick,
}: {
  /** 中身の枠と結ぶための名前 */
  id: string;
  /** 読み上げでの、切り替えの名前 */
  label: string;
  items: readonly TabItem<T>[];
  now: T;
  className?: string;
  onPick: (tab: T) => void;
}): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const at = items.findIndex((i) => i.id === now);
  const move = (e: KeyboardEvent): void => {
    const next = tabAfter(e.key, at, items.length);
    const item = next === null ? undefined : items[next];
    if (next === null || item === undefined) return;
    e.preventDefault();
    onPick(item.id);
    box.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div className={className} role="tablist" aria-label={label} ref={box}>
      {items.map(({ id: tab, name, count = 0 }, i) => (
        <button
          key={tab}
          type="button"
          role="tab"
          id={`${id}-tab-${tab}`}
          aria-controls={i === at ? `${id}-panel-${tab}` : undefined}
          aria-selected={i === at}
          aria-label={count > 0 ? `${name} ${count}つ` : undefined}
          tabIndex={i === at ? 0 : -1}
          className="tab"
          onClick={() => onPick(tab)}
          onKeyDown={move}
        >
          {name}
          {count > 0 ? <span className="mut"> {count}</span> : null}
        </button>
      ))}
    </div>
  );
}
