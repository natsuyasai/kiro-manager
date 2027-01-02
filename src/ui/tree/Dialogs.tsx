// 左のツリーから開く、入力の窓。新しいプロジェクト、新しいセッション、表示名の変更。
import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  folderOf,
  foldersIn,
  folderProblem,
  labelProblem,
  suggestFolder,
} from '../../shared/names.ts';
import { KIND_LABEL } from '../../shared/states.ts';
import type {
  Look,
  NewSession,
  PlaceInput,
  ProjectLook,
  ProjectView,
  View,
} from '../../shared/types.ts';
import { FlowChoice } from '../chat/FlowCard.tsx';
import type { Way } from '../chat/FlowCard.tsx';
import { useAction } from '../common/client.ts';
import { FolderField, FolderPicker } from '../common/FolderField.tsx';
import { sampleDir } from '../common/host.ts';
import { toolOf } from '../common/tool.tsx';
import { Alert, Button, Care, Field, FormDialog, PathText } from '../common/parts.tsx';
import { Structure } from '../common/Structure.tsx';
import { inputOf, PlaceFields, WhatChanges } from '../settings/PlaceFields.tsx';

const inside = (root: string, folder: string): string =>
  `${root.replace(/[\\/]+$/, '')}${root.includes('\\') ? '\\' : '/'}${folder}`;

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
  /** 既定のフォルダの中ではなく、フォルダを指定する */
  const [free, setFree] = useState(false);
  const [dir, setDir] = useState('');
  const [look, setLook] = useState<ProjectLook | null>(null);
  const [moving, setMoving] = useState(false);
  const search = useAction();
  const saving = useAction();
  const { root } = view.settings;
  const names = view.projects.map((p) => p.name);
  const folders = foldersIn(
    root,
    view.projects.map((p) => p.dir),
  );
  const folder = written ?? (name.trim() === '' ? '' : suggestFolder(name, folders));
  // 書いている途中の空欄は、まだ誤りとして出さない
  const problem = name === '' ? null : labelProblem(name.trim(), names);
  const badFolder =
    folder === '' && written === null ? null : folderProblem(folder.trim(), folders);
  const make = async (): Promise<void> => {
    const where = free ? { folder: '', dir } : { folder: folder.trim() };
    const r = await action.run('newProject', { name: name.trim(), ...where });
    if (r !== null) onMade(r.id);
  };
  const type = (at: string): void => {
    setDir(at);
    setLook(null);
  };
  const check = async (at: string): Promise<void> => {
    type(at);
    const found = await search.run('lookProject', { dir: at });
    setLook(found);
    if (found !== null) setName((now) => (now === '' ? folderOf(found.dir) : now));
  };
  const moveRoot = async (to: string): Promise<void> => {
    if ((await saving.run('setSettings', { root: to })) !== null) setMoving(false);
  };
  /** 指定したフォルダを、まだ調べていない。調べるまでは、作成できない */
  const unchecked = free && look === null;
  const named = name !== '' && problem === null;
  /** 作成すると使うフォルダ。図で見せる */
  const target = free ? (look?.dir ?? '') : folder === '' ? '' : inside(root, folder);
  /** まだ作成できない時の、次にすること。欄の下に誤りが出ている時は、書かない */
  const why = unchecked
    ? search.error !== null
      ? ''
      : dir.trim() === ''
        ? 'フォルダのパスを入力してください。'
        : '先に「フォルダを確認」を押してください。'
    : name.trim() === ''
      ? '表示名を入力してください。'
      : '';
  return (
    <FormDialog
      title="新しいプロジェクト"
      action="プロジェクトを作成"
      ready={named && (free ? look !== null : badFolder === null)}
      why={why}
      busy={action.busy || search.busy || saving.busy}
      dirty={name !== '' || written !== null || dir !== ''}
      onSubmit={() => void make()}
      onClose={onClose}
    >
      <p className="mut">
        メインセッションが動くフォルダを決めます。frontendやbackendなど、作業をするフォルダ（ワークスペース）は、次の画面で追加します。
      </p>
      <Field
        label="表示名"
        value={name}
        onChange={setName}
        hint="画面に表示する名前です。後から変更できます。"
        error={problem ?? action.errorOf('name')}
      />
      <fieldset className="choices">
        <legend>プロジェクトのフォルダ（メインセッションが動きます）</legend>
        <label>
          <input type="radio" name="where" checked={!free} onChange={() => setFree(false)} />
          <span>既定のフォルダの中に作成</span>
        </label>
        <label>
          <input type="radio" name="where" checked={free} onChange={() => setFree(true)} />
          <span>フォルダを指定</span>
        </label>
      </fieldset>
      {free ? (
        <div className="box">
          <FolderField
            label={`フォルダのパス（例: ${sampleDir('shop')}）`}
            value={dir}
            onChange={type}
            onPick={(at) => void check(at)}
            onEnter={() => {
              if (!search.busy && dir.trim() !== '') void check(dir);
            }}
            hint="このフォルダが、そのままプロジェクトのフォルダになります。まだなければ、新しく作成します。"
            error={search.error ?? action.errorOf('dir')}
          />
          {look === null ? (
            <div className="actions">
              <Button disabled={search.busy || dir.trim() === ''} onClick={() => void check(dir)}>
                フォルダを確認
              </Button>
            </div>
          ) : (
            <ul className="notes">
              {look.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="box">
          <div className="with-button">
            <p>
              <span className="mut">既定のフォルダ: </span>
              <PathText>{root}</PathText>
            </p>
            <Button small onClick={() => setMoving(!moving)}>
              既定のフォルダを変更
            </Button>
          </div>
          {moving ? (
            <>
              <FolderPicker
                start={root}
                action="既定のフォルダにする"
                busy={saving.busy}
                onPick={(to) => void moveRoot(to)}
                onClose={() => setMoving(false)}
              />
              <p className="hint">
                次に作成するプロジェクトから使います。今あるプロジェクトは移動しません。
              </p>
              <Alert>{saving.error}</Alert>
            </>
          ) : null}
          <Field
            label="フォルダ名"
            value={folder}
            onChange={setWritten}
            hint="既定のフォルダの中に、この名前で作成します。すでにあれば、中身を変えずに使います。"
            error={badFolder ?? action.errorOf('folder')}
          />
        </div>
      )}
      {target === '' ? null : (
        <Structure dir={target} places={[]} empty="プロジェクトを作成した後に追加します。" />
      )}
      <Alert>{action.general(['name', free ? 'dir' : 'folder'])}</Alert>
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
  ['work', KIND_LABEL.work],
  ['research', KIND_LABEL.research],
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
  const [way, setWay] = useState<Way>({});
  const place = view.places.find((p) => p.id === picked) ?? null;
  const where = place ?? look;
  const isNew = place === null;
  const type = (at: string): void => {
    setDir(at);
    setLook(null);
  };
  const check = async (at: string): Promise<void> => {
    type(at);
    const r = await search.run('look', { project: project.id, dir: at });
    setLook(r);
    setInput(r === null ? null : inputOf(r));
  };
  const make = async (): Promise<void> => {
    const folder = isNew && look !== null && input !== null ? { ...input, dir: look.dir } : null;
    const base = { project: project.id, place: place?.id ?? null, folder, kind, goal, done };
    const args = { ...base, ...way };
    const r = await action.run('newSession', args);
    if (r !== null) onMade(r.id);
  };
  const ready = where !== null && goal.trim() !== '';
  /** まだ始められない時の、次にすること */
  const why =
    where === null
      ? dir.trim() === ''
        ? 'フォルダのパスを入力してください。'
        : '先に「フォルダを確認」を押してください。'
      : goal.trim() === ''
        ? '作業の内容を入力してください。'
        : '';
  const submit = (): void => {
    if (ready && !action.busy) void make();
  };
  return (
    <FormDialog
      quietEnter
      title={`「${project.name}」に新しいセッションを追加`}
      action={isNew ? 'このフォルダの使用を許可して開始' : 'セッションを開始'}
      ready={ready}
      why={why}
      busy={action.busy}
      dirty={goal !== '' || done !== '' || dir !== ''}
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
                // 窓を開いた時は、選んであるワークスペースから始める
                data-start={picked === id ? '' : undefined}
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
          <FolderField
            label={`フォルダのパス（例: ${sampleDir('api')}）`}
            value={dir}
            start={project.dir}
            onChange={type}
            onPick={(at) => void check(at)}
            onEnter={() => {
              if (!search.busy && dir.trim() !== '') void check(dir);
            }}
            error={search.error ?? undefined}
          />
          {look === null || input === null ? (
            <div className="actions">
              <Button disabled={search.busy || dir.trim() === ''} onClick={() => void check(dir)}>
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
      <FlowChoice tool={toolOf(view, place ?? undefined)} way={way} onChange={setWay} />
      <Alert>{action.general(['goal', 'name', 'base'])}</Alert>
    </FormDialog>
  );
}
