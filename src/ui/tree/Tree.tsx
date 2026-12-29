// 左のツリー。プロジェクトと、その中のメインセッションとワークスペースを、1行ずつ並べる。
import { ChevronRight, Ellipsis, Folder, FolderPlus, MessagesSquare, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { currentRow, moveBy, rowsOf, spoken } from '../../shared/tree.ts';
import type { Row, RowKind } from '../../shared/tree.ts';
import type { View } from '../../shared/types.ts';
import { StateIcon } from '../common/icons.tsx';
import { Menu } from '../common/Menu.tsx';
import { IconButton } from '../common/parts.tsx';
import { MAIN } from '../common/select.ts';
import type { Selected } from '../common/select.ts';

/** プロジェクトの行のボタンとメニューからできること */
export type RowAction = 'session' | 'place' | 'rename' | 'settings' | 'delete';

interface Props {
  view: View;
  project: string;
  /** プロジェクトのページを開いていなければnull */
  now: Selected | null;
  find: string;
  /** 利用者が自分で開け閉めした行 */
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (id: string, open: boolean) => void;
  /** soughtは、検索に合う依頼や作業があるプロジェクトを開いた時の、検索の言葉 */
  onOpen: (project: string, picked: Selected | null, sought?: string) => void;
  /** placeは、ワークスペースの行から始める時だけ */
  onAct: (project: string, action: RowAction, place?: string) => void;
}

const MENU: readonly [RowAction, string][] = [
  ['session', '新しいセッションを追加'],
  ['place', 'ワークスペースを追加'],
  ['rename', '表示名を変更'],
  ['settings', 'プロジェクト設定を開く'],
  ['delete', 'プロジェクトを削除'],
];

/** 何の行かを示す絵 */
const KIND_ICON: Partial<Record<RowKind, typeof Folder>> = {
  main: MessagesSquare,
  place: Folder,
  add: FolderPlus,
};

function Line({ row }: { row: Row }): ReactNode {
  // 検索の数を出している間は、確認の数と取り違えないように、印を付けない
  const mark = row.hits > 0 ? 'none' : row.mark;
  const Icon = KIND_ICON[row.kind];
  return (
    <>
      <span className="twist" aria-hidden="true">
        {row.open === null ? null : <ChevronRight size={16} />}
      </span>
      {Icon === undefined ? null : <Icon className="kind" size={16} aria-hidden="true" />}
      <span className="title">{row.title}</span>
      {mark === 'none' ? null : <StateIcon mark={mark} />}
      <span className={`state ${mark}`} aria-hidden="true">
        {row.text}
      </span>
    </>
  );
}

export function Tree({
  view,
  project,
  now,
  find,
  toggled,
  onToggle,
  onOpen,
  onAct,
}: Props): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ row: Row; at: DOMRect } | null>(null);
  const closeMenu = useCallback((back = true) => {
    setMenu(null);
    // 開いた行へ戻す
    if (back) box.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, []);
  const dismiss = useCallback(() => closeMenu(), [closeMenu]);
  const input = {
    // 開いているプロジェクトの返事は、今読んでいる
    projects:
      now === null
        ? view.projects
        : view.projects.map((p) => (p.id === project ? { ...p, fresh: 0 } : p)),
    places: view.treePlaces,
    tasks: view.tree,
    turns: view.turns,
    project,
    picked: now === MAIN ? null : now,
    toggled,
    find,
  };
  const rows = rowsOf(input);
  const current = currentRow(rows, input);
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
    if (row.kind === 'add') onAct(row.project, 'place');
    else if (row.kind === 'main') onOpen(row.project, MAIN);
    else if (row.kind === 'place') onOpen(row.project, row.id);
    else if (row.hits > 0) onOpen(row.id, null, find);
    // ほかのプロジェクトは、最初の画面から開く時と同じに、いちばん待っているものから開く
    else onOpen(row.id, row.id === project ? MAIN : null);
  };
  const onKeyDown = (e: KeyboardEvent, row: Row): void => {
    // 行の中のボタンのキーは、行の動きにしない
    if (e.target !== e.currentTarget) return;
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
    <nav aria-label="プロジェクトの一覧">
      {rows.length > 0 ? null : (
        <p className="mut pad">
          {find.trim() === ''
            ? 'プロジェクトはまだありません。上の＋から作成します。'
            : `「${find}」に一致するものはありません。`}
        </p>
      )}
      <div className="tree" role="tree" aria-label="プロジェクトとワークスペース" ref={box}>
        {rows.map((row) => (
          <div
            key={row.id}
            role="treeitem"
            className={`node ${row.kind} level${row.level}`}
            tabIndex={row.id === stop ? 0 : -1}
            aria-label={[row.title, spoken(row)].filter(Boolean).join(' ')}
            aria-level={row.level}
            aria-setsize={row.size}
            aria-posinset={row.position}
            aria-expanded={row.open ?? undefined}
            aria-selected={now !== null && row.id === current}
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
            {row.kind === 'project' ? (
              // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- 中のボタンを押した時に、行まで開かないようにするだけ
              <span className="tools-of-row" onClick={(e) => e.stopPropagation()}>
                <IconButton
                  label={`${row.title}のメニューを開く`}
                  tabIndex={row.id === stop ? 0 : -1}
                  menu={menu?.row.id === row.id}
                  onClick={(e) => setMenu({ row, at: e.currentTarget.getBoundingClientRect() })}
                >
                  <Ellipsis size={16} aria-hidden="true" />
                </IconButton>
              </span>
            ) : row.kind === 'place' ? (
              // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- 同じ理由
              <span className="tools-of-row" onClick={(e) => e.stopPropagation()}>
                <IconButton
                  label={`${row.title}に新しいセッションを追加`}
                  tabIndex={row.id === stop ? 0 : -1}
                  onClick={() => onAct(row.project, 'session', row.id)}
                >
                  <Plus size={16} aria-hidden="true" />
                </IconButton>
              </span>
            ) : null}
          </div>
        ))}
      </div>
      {menu === null ? null : (
        <Menu
          items={MENU}
          at={menu.at}
          name={menu.row.title}
          onClose={dismiss}
          onPick={(action) => {
            closeMenu();
            onAct(menu.row.id, action);
          }}
        />
      )}
    </nav>
  );
}
