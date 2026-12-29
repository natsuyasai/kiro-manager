// 「…」のボタンで開くメニュー。
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

const WIDTH = 220;

/** 枠で切れないよう、画面に対して置く */
export function Menu<T extends string>({
  at,
  name,
  items,
  side = 'end',
  onPick,
  onClose,
}: {
  /** 開いたボタンの場所 */
  at: DOMRect;
  name: string;
  /** ボタンの左右どちらの端にそろえるか。startでも、右に入りきらなければendにする */
  side?: 'start' | 'end';
  items: readonly (readonly [T, string])[];
  onPick: (item: T) => void;
  onClose: () => void;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(at.bottom + 2);
  useLayoutEffect(() => {
    // 下に入りきらなければ、ボタンの上に出す
    const height = ref.current?.offsetHeight ?? 0;
    if (at.bottom + 2 + height > window.innerHeight - 8) setTop(Math.max(8, at.top - height - 2));
  }, [at]);
  useEffect(() => {
    // 開いたボタン。押した時も、キーで開いた時も、そのボタンにキーボードの位置がある
    const opener = document.activeElement;
    ref.current?.querySelector('button')?.focus();
    const outside = (e: PointerEvent): void => {
      if (e.target instanceof Node && ref.current?.contains(e.target) !== true) onClose();
    };
    // 欄が動いて、開いたボタンが元の場所から離れた時は閉じる。ボタンが動いていなければ、開いたままにする
    const moved = (): void => {
      if (!(opener instanceof Element) || !opener.isConnected) return;
      const now = opener.getBoundingClientRect();
      if (Math.abs(now.top - at.top) > 2 || Math.abs(now.left - at.left) > 2) onClose();
    };
    document.addEventListener('pointerdown', outside);
    addEventListener('scroll', moved, true);
    addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', outside);
      removeEventListener('scroll', moved, true);
      removeEventListener('resize', onClose);
    };
  }, [onClose, at]);
  const move = (e: KeyboardEvent): void => {
    e.stopPropagation();
    const all = [...(ref.current?.querySelectorAll('button') ?? [])];
    const now = all.findIndex((b) => b === document.activeElement);
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      all[(now + step + all.length) % all.length]?.focus();
    }
  };
  const fits = at.left + WIDTH + 8 <= window.innerWidth;
  const left = side === 'start' && fits ? at.left : at.right - WIDTH;
  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      aria-label={`${name}のメニュー`}
      className="menu"
      style={{ top, left: Math.max(8, left) }}
      onKeyDown={move}
    >
      {items.map(([item, text]) => (
        <button key={item} type="button" role="menuitem" tabIndex={-1} onClick={() => onPick(item)}>
          {text}
        </button>
      ))}
    </div>
  );
}
