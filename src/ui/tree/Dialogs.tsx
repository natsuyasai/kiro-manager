// 左のツリーから開く、入力の窓。新しいプロジェクト、新しいセッション、表示名の変更。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { folderOf, folderProblem, labelProblem, suggestFolder } from '../../shared/names.ts';
import type { Look, NewSession, PlaceInput, ProjectView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Care, Field, FormDialog } from '../common/parts.tsx';
import { inputOf, PlaceFields, WhatChanges } from '../settings/PlaceFields.tsx';

export function NewProjectDialog({
  view,
  onMade,
  onClose,
}: {
  view: View;
  onMade: (id: string) => void;
  onClose: () => void;
}): ReactNode {
  const action = useAction();
  const [name, setName] = useState('');
  /** 自分で書いたフォルダ名。nullの間は、表示名に合わせて案を作り続ける */
  const [written, setWritten] = useState<string | null>(null);
  const names = view.projects.map((p) => p.name);
  const folders = view.projects.map((p) => folderOf(p.dir));
  const folder = written ?? (name.trim() === '' ? '' : suggestFolder(name, folders));
  // 書いている途中の空欄は、まだ誤りとして出さない
  const problem = name === '' ? null : labelProblem(name.trim(), names);
  const badFolder =
    folder === '' && written === null ? null : folderProblem(folder.trim(), folders);
  const make = async (): Promise<void> => {
    const r = await action.run('newProject', { name: name.trim(), folder: folder.trim() });
    if (r !== null) onMade(r.id);
  };
  return (
    <FormDialog
      title="新しいプロジェクト"
      action="プロジェクトを作成"
      ready={name !== '' && problem === null && badFolder === null}
      busy={action.busy}
      dirty={name !== '' || written !== null}
      onSubmit={() => void make()}
      onClose={onClose}
    >
      <p className="mut">
        プロジェクトごとに、メインセッション、依頼、使用を許可したワークスペースが分かれます。
      </p>
      <Field
        label="表示名"
        value={name}
        onChange={setName}
        hint="画面に表示する名前です。後から変更できます。"
        error={problem ?? action.errorOf('name')}
      />
      <Field
        label="フォルダ名"
        value={folder}
        onChange={setWritten}
        hint={`${view.settings.root} の中に、この名前のフォルダを作成します。すでにあれば、中身を変えずに使います。`}
        error={badFolder ?? action.errorOf('folder')}
      />
      <Alert>{action.general(['name', 'folder'])}</Alert>
    </FormDialog>
  );
}

export function RenameDialog({
  view,
  project,
  onClose,
}: {
  view: View;
  project: ProjectView;
  onClose: () => void;
}): ReactNode {
  const action = useAction();
  const [name, setName] = useState(project.name);
  const others = view.projects.filter((p) => p.id !== project.id).map((p) => p.name);
  const same = name.trim() === project.name;
  const problem = same ? null : labelProblem(name.trim(), others);
  const save = async (): Promise<void> => {
    if ((await action.run('renameProject', { id: project.id, name: name.trim() })) !== null)
      onClose();
  };
  return (
    <FormDialog
      title={`「${project.name}」の表示名を変更`}
      action="表示名を変更"
      ready={!same && problem === null}
      busy={action.busy}
      dirty={false}
      onSubmit={() => void save()}
      onClose={onClose}
    >
      <Field
        label="表示名"
        value={name}
        onChange={setName}
        hint="画面に表示する名前です。フォルダ名は変わりません。"
        error={problem ?? action.errorOf('name')}
      />
      <Alert>{action.general(['name'])}</Alert>
    </FormDialog>
  );
}

const KINDS: readonly [NewSession['kind'], string][] = [
  ['work', 'ファイルを変更する'],
  ['research', '調査だけ（ファイルを変更しない）'],
];

/** 新しいフォルダを選ぶ値。ワークスペースの番号とは重ならない */
const OTHER = '';

export function NewSessionDialog({
  view,
  project,
  place: given = null,
  onMade,
  onClose,
}: {
  view: View;
  project: ProjectView;
  /** 初めに選んでおくワークスペース */
  place?: string | null;
  onMade: (task: string) => void;
  onClose: () => void;
}): ReactNode {
  const action = useAction();
  const search = useAction();
  const [picked, setPicked] = useState(given ?? view.places[0]?.id ?? OTHER);
  const [dir, setDir] = useState('');
  const [look, setLook] = useState<Look | null>(null);
  const [input, setInput] = useState<PlaceInput | null>(null);
  const [kind, setKind] = useState<NewSession['kind']>('work');
  const [goal, setGoal] = useState('');
  const [done, setDone] = useState('');
  const place = view.places.find((p) => p.id === picked) ?? null;
  const where = place ?? look;
  const isNew = place === null;
  const check = async (): Promise<void> => {
    const r = await search.run('look', { project: project.id, dir });
    setLook(r);
    setInput(r === null ? null : inputOf(r));
  };
  const make = async (later: boolean): Promise<void> => {
    const folder = isNew && look !== null && input !== null ? { ...input, dir: look.dir } : null;
    const args = { project: project.id, place: place?.id ?? null, folder, kind, goal, done, later };
    const r = await action.run('newSession', args);
    if (r !== null) onMade(r.id);
  };
  const ready = where !== null && goal.trim() !== '';
  const submit = (): void => {
    if (ready && !action.busy) void make(false);
  };
  return (
    <FormDialog
      quietEnter
      title={`「${project.name}」に新しいセッションを追加`}
      action={isNew ? 'このフォルダの使用を許可して開始' : 'セッションを開始'}
      ready={ready}
      busy={action.busy}
      dirty={goal !== '' || done !== '' || dir !== ''}
      more={
        action.error === null ? null : (
          <Button disabled={!ready || action.busy} onClick={() => void make(true)}>
            今は開始せず、開始待ちにする
          </Button>
        )
      }
      onSubmit={submit}
      onClose={onClose}
    >
      <p className="mut">
        メインセッションを通さずに、1つのワークスペースで作業を直接開始します。複数のワークスペースにまたがる時は、「新しい依頼」を使ってください。
      </p>
      <fieldset className="choices">
        <legend>ワークスペース</legend>
        {[...view.places.map((p) => [p.id, p.name, p.dir]), [OTHER, '別のフォルダを使う', '']].map(
          ([id = '', name, at]) => (
            <label key={id}>
              <input
                type="radio"
                name="place"
                checked={picked === id}
                onChange={() => setPicked(id)}
              />
              <span>
                {name} <span className="mut">{at}</span>
              </span>
            </label>
          ),
        )}
      </fieldset>
      {isNew ? (
        <div className="box">
          <Field
            label="フォルダのパス（例: C:\work\api）"
            value={dir}
            onChange={(v) => {
              setDir(v);
              setLook(null);
            }}
            onEnter={() => {
              if (!search.busy && dir.trim() !== '') void check();
            }}
            error={search.error ?? undefined}
          />
          {look === null || input === null ? (
            <div className="actions">
              <Button disabled={search.busy || dir.trim() === ''} onClick={() => void check()}>
                フォルダを確認
              </Button>
            </div>
          ) : (
            <>
              <ul className="notes">
                {look.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
              <PlaceFields place={look} value={input} onChange={setInput} action={action} />
            </>
          )}
        </div>
      ) : null}
      <fieldset className="choices">
        <legend>種類</legend>
        {KINDS.map(([id, name]) => (
          <label key={id}>
            <input type="radio" name="kind" checked={kind === id} onChange={() => setKind(id)} />
            <span>{name}</span>
          </label>
        ))}
      </fieldset>
      {where === null ? null : (
        <WhatChanges
          mode={kind === 'research' ? 'read' : where.git === null ? 'plain' : 'worktree'}
          place={where}
        />
      )}
      {project.auto && where?.git === null && kind === 'work' ? (
        <Care>
          自動承認がオンです。このフォルダはGitがないため、自動で許可したコマンドによる変更は、元に戻せないことがあります。
        </Care>
      ) : null}
      <Field
        label="作業の内容"
        rows={4}
        value={goal}
        onChange={setGoal}
        onSend={submit}
        sendMode="ctrl-enter"
        error={action.errorOf('goal')}
      />
      <Field
        label="完了の条件（任意）"
        rows={2}
        value={done}
        onChange={setDone}
        onSend={submit}
        sendMode="ctrl-enter"
      />
      <Alert>{action.general(['goal', 'name', 'base'])}</Alert>
    </FormDialog>
  );
}
