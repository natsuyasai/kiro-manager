// 左の欄。どのページでも同じ場所に、新しい依頼と、プロジェクトのツリーを置く。作業は、右の一覧に出す。
import { FolderPlus, SquarePen } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectView, View } from '../../shared/types.ts';
import { DeleteDialog } from './DeleteDialog.tsx';
import { RenameDialog } from './Dialogs.tsx';
import { Button, Field, IconButton } from '../common/parts.tsx';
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
  /** soughtは、右の一覧も同じ言葉で絞る時だけ */
  onOpen: (project: string, picked: Selected | null, sought?: string) => void;
  onSettings: (project: string) => void;
  onNewRequest: () => void;
  onNewProject: () => void;
  onAddPlace: (project: string) => void;
  onNewSession: (project: string, place?: string) => void;
  /** 削除した後 */
  onGone: (project: string) => void;
}

export function Sidebar({
  view,
  project,
  now,
  toggled,
  onToggle,
  onOpen,
  onSettings,
  onNewRequest,
  onNewProject,
  onAddPlace,
  onNewSession,
  onGone,
}: Props): ReactNode {
  const [find, setFind] = useState('');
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
