// 左の欄。どのページでも同じ場所に、新しい依頼と、プロジェクトのツリーを置く。
import { FolderPlus, SquarePen } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { NewSessionDialog, RenameDialog } from './Dialogs.tsx';
import { Alert, Button, ConfirmDialog, Field, IconButton, PathText } from '../common/parts.tsx';
import type { Selected } from '../common/select.ts';
import { Tree } from './Tree.tsx';
import type { RowAction } from './Tree.tsx';

interface Props {
  view: View;
  /** 選んだプロジェクトの中身が届いている */
  ready: boolean;
  /** 新しい依頼を送る先 */
  project: ProjectView | undefined;
  /** 開いているもの。プロジェクトのページを開いていなければnull */
  now: Selected | null;
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (id: string, open: boolean) => void;
  onOpen: (project: string, picked: Selected | null) => void;
  onSettings: (project: string) => void;
  onNewRequest: () => void;
  onNewProject: () => void;
  onAddPlace: (project: string) => void;
}

/** 一覧から外す前に、消えないものを伝える */
export function HideDialog({
  project,
  onDone,
  onClose,
}: {
  project: ProjectView;
  onDone: () => void;
  onClose: () => void;
}): ReactNode {
  const action = useAction();
  const hide = async (): Promise<void> => {
    if ((await action.run('hideProject', { id: project.id })) !== null) onDone();
  };
  return (
    <ConfirmDialog
      title={`「${project.name}」を一覧から外しますか？`}
      action="一覧から外す"
      busy={action.busy}
      onClose={onClose}
      onYes={() => void hide()}
    >
      <p>
        フォルダと記録は削除しません。新しいプロジェクトを作成する時に、同じフォルダを使うと、続きから使えます。
      </p>
      <p>
        <PathText>{project.dir}</PathText>
      </p>
      <Alert>{action.error}</Alert>
    </ConfirmDialog>
  );
}

export function Sidebar({
  view,
  ready,
  project,
  now,
  toggled,
  onToggle,
  onOpen,
  onSettings,
  onNewRequest,
  onNewProject,
  onAddPlace,
}: Props): ReactNode {
  const [find, setFind] = useState('');
  const [asked, setAsked] = useState<{ id: string; action: RowAction } | null>(null);
  const close = (): void => setAsked(null);
  const target = view.projects.find((p) => p.id === asked?.id);
  // ほかのプロジェクトのワークスペースは、開いてから届く
  const loaded = target !== undefined && target.id === project?.id && ready;
  const act = (id: string, action: RowAction): void => {
    if (action === 'settings') {
      onSettings(id);
      return;
    }
    if (action === 'place') {
      onAddPlace(id);
      return;
    }
    if (action === 'session' && id !== project?.id) onOpen(id, null);
    setAsked({ id, action });
  };
  return (
    <div className="list">
      <div className="list-top">
        <Button disabled={project === undefined} onClick={onNewRequest}>
          <SquarePen size={16} aria-hidden="true" />
          新しい依頼
        </Button>
        <Field label="プロジェクト、依頼、作業を検索" value={find} onChange={setFind} />
      </div>
      <div className="tree-head">
        <h2>プロジェクト</h2>
        <IconButton label="新しいプロジェクト" onClick={onNewProject}>
          <FolderPlus size={16} aria-hidden="true" />
        </IconButton>
      </div>
      <Tree
        view={view}
        project={project?.id ?? ''}
        now={now}
        find={find}
        toggled={toggled}
        onToggle={onToggle}
        onOpen={onOpen}
        onAct={act}
      />
      {target === undefined ? null : asked?.action === 'rename' ? (
        <RenameDialog view={view} project={target} onClose={close} />
      ) : asked?.action === 'hide' ? (
        <HideDialog project={target} onDone={close} onClose={close} />
      ) : loaded ? (
        <NewSessionDialog
          view={view}
          project={target}
          onClose={close}
          onMade={(task) => {
            close();
            onOpen(target.id, task);
          }}
        />
      ) : null}
    </div>
  );
}
