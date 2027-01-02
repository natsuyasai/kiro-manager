// 左の欄。どのページでも同じ場所に、新しい依頼と、プロジェクトのツリーを置く。作業は、右の一覧に出す。
import { PanelLeftClose, Plus, Search, SquarePen } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectView, View } from '../../shared/types.ts';
import { DeleteDialog } from './DeleteDialog.tsx';
import { RenameDialog } from './Dialogs.tsx';
import { Button, IconButton } from '../common/parts.tsx';
import type { Selected } from '../common/select.ts';
import { Tree } from './Tree.tsx';
import type { RowAction } from './Tree.tsx';

interface Props {
  view: View;
  /** 新しい依頼を送る先 */
  project: ProjectView | undefined;
  /** 開いているもの。プロジェクトのページを開いていなければnull */
  now: Selected | null;
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (id: string, open: boolean) => void;
  onOpen: (project: string, picked: Selected | null) => void;
  onSettings: (project: string) => void;
  onFind: () => void;
  onNewRequest: () => void;
  onNewProject: () => void;
  onAddPlace: (project: string) => void;
  onNewSession: (project: string, place?: string) => void;
  /** 削除した後 */
  onGone: (project: string) => void;
  /** 左の欄を閉じる */
  onClose: () => void;
}

export function Sidebar({
  view,
  project,
  now,
  toggled,
  onToggle,
  onOpen,
  onSettings,
  onFind,
  onNewRequest,
  onNewProject,
  onAddPlace,
  onNewSession,
  onGone,
  onClose,
}: Props): ReactNode {
  const [asked, setAsked] = useState<{ id: string; action: RowAction } | null>(null);
  const close = (): void => setAsked(null);
  const target = view.projects.find((p) => p.id === asked?.id);
  const act = (id: string, action: RowAction, place?: string): void => {
    if (action === 'settings') {
      onSettings(id);
      return;
    }
    if (action === 'place') {
      onAddPlace(id);
      return;
    }
    if (action === 'session') {
      onNewSession(id, place);
      return;
    }
    setAsked({ id, action });
  };
  return (
    <div className="list">
      <div className="list-top">
        <div className="list-first">
          <Button disabled={project === undefined} onClick={onNewRequest}>
            <SquarePen size={16} aria-hidden="true" />
            新しい依頼
          </Button>
          <IconButton label="プロジェクト一覧を閉じる" onClick={onClose}>
            <PanelLeftClose size={16} aria-hidden="true" />
          </IconButton>
        </div>
        {/* 会話を開いていない時は、どこへの依頼になるかが、ここでしか分からない */}
        {project === undefined ? (
          <p className="mut list-to">先にプロジェクトを作成してください。</p>
        ) : now === null ? (
          <p className="mut list-to one-line" title={project.name}>
            「{project.name}」に送信
          </p>
        ) : null}
        <Button tone="quiet" onClick={onFind}>
          <Search size={16} aria-hidden="true" />
          検索
          <kbd aria-hidden="true">Ctrl+K</kbd>
        </Button>
      </div>
      <div className="tree-head">
        <h2>プロジェクト</h2>
        {/* フォルダに＋の絵は、ワークスペースの追加に使う */}
        <IconButton label="新しいプロジェクト" onClick={onNewProject}>
          <Plus size={16} aria-hidden="true" />
        </IconButton>
      </div>
      <Tree
        view={view}
        project={project?.id ?? ''}
        now={now}
        toggled={toggled}
        onToggle={onToggle}
        onOpen={onOpen}
        onAct={act}
      />
      {target === undefined ? null : asked?.action === 'rename' ? (
        <RenameDialog view={view} project={target} onClose={close} />
      ) : (
        <DeleteDialog
          project={target}
          onDone={() => {
            close();
            onGone(target.id);
          }}
          onClose={close}
        />
      )}
    </div>
  );
}
