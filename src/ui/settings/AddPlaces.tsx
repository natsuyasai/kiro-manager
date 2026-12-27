// ワークスペースを続けて追加する窓。プロジェクトを作った後、ツリー、会話の案内、プロジェクト設定から開く。
import { Folder, MessagesSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { foldName } from '../../shared/names.ts';
import type { FolderItem, Look, PlaceInput, ProjectView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { FolderField } from '../common/FolderField.tsx';
import { Alert, Button, FormDialog, PathText } from '../common/parts.tsx';
import { inputOf, PlaceFields, WhatChanges } from './PlaceFields.tsx';

/** メインセッションが動く所と、作業をする所の違いを、図の形で見せる */
function Layout({ view, project }: { view: View; project: ProjectView }): ReactNode {
  const places = view.places.filter((p) => p.project === project.id);
  return (
    <div className="box map">
      <p className="row">
        <MessagesSquare size={16} aria-hidden="true" />
        <b>メインセッションが動くフォルダ</b>
        <span className="mut">
          <PathText>{project.dir}</PathText>
        </span>
      </p>
      <p className="mut">依頼を受け、下のフォルダのセッションに作業を任せます。</p>
      <ul className="plain branches" aria-label="作業するフォルダ">
        {places.map((p) => (
          <li key={p.id} className="row">
            <Folder size={16} aria-hidden="true" />
            <b>{p.name}</b>
            <span className="mut">
              <PathText>{p.dir}</PathText>
            </span>
          </li>
        ))}
        {places.length === 0 ? <li className="mut">作業するフォルダは、まだありません。</li> : null}
      </ul>
    </div>
  );
}

export function AddPlacesDialog({
  view,
  project,
  onClose,
}: {
  view: View;
  project: ProjectView;
  onClose: () => void;
}): ReactNode {
  const search = useAction();
  const action = useAction();
  const { run: findNear } = useAction();
  const [near, setNear] = useState<readonly FolderItem[]>([]);
  const [dir, setDir] = useState('');
  const [look, setLook] = useState<Look | null>(null);
  const [input, setInput] = useState<PlaceInput | null>(null);
  const { id } = project;
  const places = view.places.filter((p) => p.project === id);
  useEffect(() => {
    let left = false;
    const find = async (): Promise<void> => {
      const found = await findNear('nearby', { project: id });
      if (!left && found !== null) setNear(found.items);
    };
    void find();
    return () => {
      left = true;
    };
  }, [findNear, id]);
  const used = new Set(places.map((p) => foldName(p.dir)));
  const rest = near.filter((f) => !used.has(foldName(f.dir)));
  const show = (at: string, found: Look | null): void => {
    setDir(at);
    setLook(found);
    setInput(found === null ? null : inputOf(found));
  };
  const check = async (at: string): Promise<void> => {
    show(at, null);
    const found = await search.run('look', { project: id, dir: at });
    show(at, found);
  };
  const add = async (): Promise<void> => {
    if (look === null || input === null) return;
    const args = { project: id, dir: look.dir, ...input };
    if ((await action.run('addPlace', args)) !== null) show('', null);
  };
  return (
    <FormDialog
      title={`「${project.name}」で作業するフォルダを追加`}
      action={look === null ? 'フォルダを確認' : 'このフォルダの使用を許可して追加'}
      leave={places.length === 0 ? '後で追加' : '完了'}
      ready={dir.trim() !== ''}
      busy={search.busy || action.busy}
      dirty={dir !== ''}
      onSubmit={() => void (look === null ? check(dir) : add())}
      onClose={onClose}
    >
      <Layout view={view} project={project} />
      <p>
        フロントとバックのように、別々のフォルダをいくつでも追加できます。それぞれのフォルダにある
        .kiro を、その作業のKiroが読み込みます。
      </p>
      {rest.length === 0 ? null : (
        <section className="stack" aria-label="近くのフォルダ">
          <h3>近くのフォルダ</h3>
          <div className="actions">
            {rest.map((f) => (
              <Button key={f.dir} disabled={search.busy} onClick={() => void check(f.dir)}>
                <Folder size={16} aria-hidden="true" />
                {f.name}
              </Button>
            ))}
          </div>
        </section>
      )}
      <FolderField
        label="フォルダのパス（例: C:\work\api）"
        value={dir}
        start={project.dir}
        onChange={(v) => show(v, null)}
        onPick={(v) => void check(v)}
        error={search.error ?? action.errorOf('dir')}
      />
      {look === null || input === null ? null : (
        <div className="box stack">
          <WhatChanges mode={look.git === null ? 'plain' : 'worktree'} place={look} />
          <ul className="notes">
            {look.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <PlaceFields place={look} value={input} onChange={setInput} action={action} />
        </div>
      )}
      <Alert>{action.general(['dir', 'name', 'base'])}</Alert>
    </FormDialog>
  );
}
