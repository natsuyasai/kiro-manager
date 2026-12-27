// 横のツリー。プロジェクト、頼みごと、作業を、1行ずつ並べる。
import { ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { currentRow, moveBy, rowsOf, spoken } from '../shared/tree.ts';
import type { Row } from '../shared/tree.ts';
import type { View } from '../shared/types.ts';
import { StateIcon } from './icons.tsx';
import { MAIN } from './select.ts';
import type { Selected } from './select.ts';

interface Props {
  view: View;
  project: string;
  now: Selected;
  /** 利用者が自分で開け閉めした行 */
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (id: string, open: boolean) => void;
  onOpen: (project: string, picked: Selected | null) => void;
}

function Line({ row }: { row: Row }): ReactNode {
  return (
    <>
      <span className="twist" aria-hidden="true">
        {row.open === null ? null : <ChevronRight size={16} />}
      </span>
      {row.kind === 'task' ? <StateIcon mark={row.mark} /> : null}
      <span className="title">{row.title}</span>
      {row.kind === 'task' ? null : row.mark === 'none' ? null : <StateIcon mark={row.mark} />}
      <span className={`state ${row.mark}`} aria-hidden="true">
        {row.text}
      </span>
      <span className="sr">{spoken(row)}</span>
    </>
  );
}

export function Tree({ view, project, now, toggled, onToggle, onOpen }: Props): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const task = now === MAIN ? null : now;
  const rows = rowsOf({
    projects: view.projects,
    tasks: view.tree,
    turns: view.turns,
    project,
    task,
    toggled,
  });
  const current = currentRow(rows, project, task);
  // Tabで入る行は1つだけ。動かした行が消えていたら、開いている行に戻す
  const stop = rows.some((r) => r.id === cursor) ? cursor : current;
  const wanted = useRef(false);
  useEffect(() => {
    if (!wanted.current) return;
    wanted.current = false;
    box.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [cursor]);
  const toggle = (row: Row): void => {
    if (row.open !== null) onToggle(row.id, !row.open);
  };
  const pick = (row: Row): void => {
    if (row.kind === 'job') toggle(row);
    // ほかのプロジェクトは、最初の画面から開く時と同じに、いちばん待っているものから開く
    else if (row.kind === 'project') onOpen(row.id, row.id === project ? MAIN : null);
    else onOpen(row.project, row.task);
  };
  const onKeyDown = (e: KeyboardEvent, row: Row): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(row);
      return;
    }
    const move = moveBy(rows, row.id, e.key);
    if (move === null) {
      // 端まで来ていても、画面は動かさない
      if (e.key.startsWith('Arrow')) e.preventDefault();
      return;
    }
    e.preventDefault();
    if ('toggle' in move) toggle(row);
    else if (move.focus !== stop) {
      wanted.current = true;
      setCursor(move.focus);
    }
  };
  return (
    <nav className="list" aria-label="作業の一覧">
      <div className="tree" role="tree" aria-label="プロジェクトと作業" ref={box}>
        {rows.map((row) => (
          <div
            key={row.id}
            role="treeitem"
            className={`node ${row.kind}`}
            tabIndex={row.id === stop ? 0 : -1}
            aria-level={row.level}
            aria-setsize={row.size}
            aria-posinset={row.position}
            aria-expanded={row.open ?? undefined}
            aria-selected={row.id === current}
            title={row.place === '' ? row.title : `${row.title}（${row.place}）`}
            onFocus={() => setCursor(row.id)}
            onKeyDown={(e) => onKeyDown(e, row)}
            onClick={(e) => {
              const onTwist = e.target instanceof Element && e.target.closest('.twist') !== null;
              if (onTwist && row.open !== null) toggle(row);
              else pick(row);
            }}
          >
            <Line row={row} />
          </div>
        ))}
      </div>
    </nav>
  );
}
