// 設定のページを項目ごとに分ける。選んだ項目だけを出し、書きかけの欄は残す。
import { createContext, useContext, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

/** 前に見ていた項目。アプリを開いている間だけ、ページごとに覚えておく */
export const GroupsContext = createContext<Map<string, string> | null>(null);

const MOVES: Readonly<Record<string, (at: number, count: number) => number>> = {
  ArrowRight: (at, count) => (at + 1) % count,
  ArrowLeft: (at, count) => (at + count - 1) % count,
  Home: () => 0,
  End: (_at, count) => count - 1,
};

export function Groups({
  page,
  groups,
}: {
  /** どのページの項目か */
  page: string;
  groups: readonly (readonly [string, ReactNode])[];
}): ReactNode {
  const kept = useContext(GroupsContext);
  const [chosen, setChosen] = useState(() => kept?.get(page));
  const id = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const at = Math.max(
    0,
    groups.findIndex(([name]) => name === chosen),
  );
  const choose = (name: string): void => {
    kept?.set(page, name);
    setChosen(name);
  };
  const move = (e: KeyboardEvent): void => {
    const next = MOVES[e.key]?.(at, groups.length);
    const name = next === undefined ? undefined : groups[next]?.[0];
    if (next === undefined || name === undefined) return;
    e.preventDefault();
    choose(name);
    tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <>
      <div className="tabs groups" role="tablist" aria-label="設定の項目" ref={tabs}>
        {groups.map(([name], i) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`${id}-tab-${i}`}
            aria-controls={`${id}-panel-${i}`}
            aria-selected={i === at}
            tabIndex={i === at ? 0 : -1}
            className="tab"
            onClick={() => choose(name)}
            onKeyDown={move}
          >
            {name}
          </button>
        ))}
      </div>
      {groups.map(([name, body], i) => (
        <div
          key={name}
          role="tabpanel"
          id={`${id}-panel-${i}`}
          aria-labelledby={`${id}-tab-${i}`}
          className="group"
          hidden={i !== at}
        >
          {body}
        </div>
      ))}
    </>
  );
}
