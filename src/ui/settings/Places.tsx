// プロジェクトの設定。場所、名前、片付け、許可の記録。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { folderOf, folderProblem, labelProblem } from '../../shared/names.ts';
import type {
  Area,
  CleanupPreview,
  Look,
  Place,
  PlaceInput,
  ProjectView,
  View,
} from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import type { Action } from '../common/client.ts';
import { NewSessionDialog } from '../tree/Dialogs.tsx';
import {
  Alert,
  Button,
  Care,
  Checkbox,
  day,
  ConfirmDialog,
  Field,
  megabytes,
  StatusChip,
} from '../common/parts.tsx';
import { HideDialog } from '../tree/Sidebar.tsx';
import { inputOf, PlaceFields, WhatChanges } from '../chat/StartCard.tsx';

/** 前もって場所を足す。調べた結果を見てから決める */
function AddPlace({ project, onClose }: { project: string; onClose: () => void }): ReactNode {
  const action = useAction();
  const [dir, setDir] = useState('');
  const [look, setLook] = useState<Look | null>(null);
  const [input, setInput] = useState<PlaceInput | null>(null);
  const check = async (): Promise<void> => {
    const r = await action.run('look', { project, dir });
    setLook(r);
    setInput(r === null ? null : inputOf(r));
  };
  const add = async (): Promise<void> => {
    if (look === null || input === null) return;
    if ((await action.run('addPlace', { project, dir: look.dir, ...input })) !== null) onClose();
  };
  return (
    <form
      className="box stack"
      onSubmit={(e) => {
        e.preventDefault();
        void (look === null ? check() : add());
      }}
    >
      <h3>ワークスペースを追加</h3>
      <Field
        label="フォルダのパス（例: C:\work\api）"
        value={dir}
        onChange={(v) => {
          setDir(v);
          setLook(null);
        }}
        error={action.errorOf('dir')}
      />
      {look === null || input === null ? null : (
        <>
          <dl>
            <dt>フォルダ</dt>
            <dd>
              <code>{look.dir}</code>
            </dd>
          </dl>
          <WhatChanges mode={look.git === null ? 'plain' : 'worktree'} place={look} />
          <ul className="notes">
            {look.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <PlaceFields place={look} value={input} onChange={setInput} action={action} />
        </>
      )}
      <Alert>{action.general(['dir', 'name', 'base'])}</Alert>
      <div className="actions">
        <Button type="submit" tone="primary" disabled={action.busy || dir.trim() === ''}>
          {look === null ? 'フォルダを確認' : 'このフォルダの使用を許可して追加'}
        </Button>
        <Button onClick={onClose}>キャンセル</Button>
      </div>
    </form>
  );
}

function PlaceRow({ place, onSession }: { place: Place; onSession: () => void }): ReactNode {
  const action = useAction();
  const [input, setInput] = useState<PlaceInput | null>(null);
  const save = async (): Promise<void> => {
    if (input !== null && (await action.run('savePlace', { id: place.id, ...input })) !== null) {
      setInput(null);
    }
  };
  const remove = async (): Promise<void> => {
    await action.run('removePlace', { id: place.id });
  };
  return (
    <li className="box stack">
      <p className="row">
        <b>{place.name}</b>
        <span className="mut">
          {place.git === null ? 'Gitなし' : `Gitあり（${place.git.base}）`}
        </span>
      </p>
      <p>
        <code>{place.dir}</code>
      </p>
      {input === null ? (
        <>
          <dl>
            {place.git === null ? null : (
              <>
                <dt>準備コマンド</dt>
                <dd>{place.prepare === '' ? 'なし' : <code>{place.prepare}</code>}</dd>
              </>
            )}
            <dt>テストコマンド</dt>
            <dd>{place.test === '' ? 'なし' : <code>{place.test}</code>}</dd>
          </dl>
          <Alert>{action.error}</Alert>
          <div className="actions">
            <Button label={`${place.name}で新しいセッションを追加`} onClick={onSession}>
              新しいセッションを追加
            </Button>
            <Button label={`${place.name}の設定を編集`} onClick={() => setInput(inputOf(place))}>
              設定を編集
            </Button>
            <span className="far" />
            <Button
              label={`${place.name}の使用許可を取り消す`}
              disabled={action.busy}
              onClick={() => void remove()}
            >
              使用許可を取り消す
            </Button>
          </div>
        </>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <PlaceFields place={place} value={input} onChange={setInput} action={action} />
          <Alert>{action.general(['name', 'base'])}</Alert>
          <div className="actions">
            <Button type="submit" tone="primary" disabled={action.busy}>
              保存
            </Button>
            <Button onClick={() => setInput(null)}>キャンセル</Button>
          </div>
        </form>
      )}
    </li>
  );
}

/** 片付け。消えるものを先に全部見せる */
function Cleanup({ area, place }: { area: Area; place: string }): ReactNode {
  const action = useAction();
  const [seen, setSeen] = useState<CleanupPreview | null>(null);
  const look = async (): Promise<void> => {
    const r = await action.run('cleanup', { id: area.id, sure: false });
    if (r !== null) setSeen(r.preview);
  };
  const clean = async (): Promise<void> => {
    if ((await action.run('cleanup', { id: area.id, sure: true })) !== null) setSeen(null);
  };
  const plain = area.mode === 'plain';
  const blocked = seen !== null && seen.dirty.length > 0;
  return (
    <li className="box stack">
      <p className="row">
        <b>{place}</b>
        <span className="mut">
          {plain ? `変更前のバックアップ（${megabytes(area.bytes)}）` : '作業用コピー'}
        </span>
      </p>
      <p>
        <code>{plain ? area.dir : area.branch}</code>
      </p>
      <Alert>{seen === null ? action.error : null}</Alert>
      <div className="actions">
        <Button
          label={`${place}の${plain ? 'バックアップ' : '作業用コピー'}: 削除する内容を確認`}
          disabled={action.busy}
          onClick={() => void look()}
        >
          削除する内容を確認
        </Button>
      </div>
      {seen === null ? null : (
        <ConfirmDialog
          title={plain ? '変更前のバックアップを削除しますか？' : '作業用コピーを削除しますか？'}
          action={blocked ? null : plain ? 'バックアップを削除' : '作業用コピーを削除'}
          danger
          busy={action.busy}
          onClose={() => setSeen(null)}
          onYes={() => void clean()}
        >
          {plain ? (
            <p>
              削除すると、この作業の変更を元に戻せなくなります。フォルダの現在のファイルは変わりません。
            </p>
          ) : (
            <p>
              <code>{seen.dir}</code> を削除します。ブランチ <code>{seen.branch}</code>{' '}
              とコミットは残ります。
            </p>
          )}
          {blocked ? (
            <>
              <Care>
                コミットしていない変更があるため、削除できません。コミットするか、変更を取り消してから、もう一度試してください。
              </Care>
              <pre>{seen.dirty.join('\n')}</pre>
            </>
          ) : null}
          {seen.ignored.length === 0 ? null : (
            <>
              <p>Gitで管理していない、次のファイルも削除されます。</p>
              <pre>{seen.ignored.join('\n')}</pre>
            </>
          )}
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      )}
    </li>
  );
}

/** 1つの名前を直す欄 */
function Rename({
  label,
  hint,
  now,
  action: text,
  problemOf,
  field,
  onSave,
}: {
  label: string;
  hint: string;
  now: string;
  action: string;
  problemOf: (value: string) => string | null;
  field: string;
  onSave: (action: Action, value: string) => Promise<void>;
}): ReactNode {
  const action = useAction();
  const [value, setValue] = useState(now);
  const problem = value === now ? null : problemOf(value);
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(action, value);
      }}
    >
      <Field
        label={label}
        value={value}
        onChange={setValue}
        hint={hint}
        error={problem ?? action.errorOf(field)}
      />
      <Alert>{action.general([field])}</Alert>
      <div className="actions">
        <Button type="submit" disabled={action.busy || value === now || problem !== null}>
          {text}
        </Button>
      </div>
    </form>
  );
}

function ProjectName({
  view,
  project,
  onGone,
}: {
  view: View;
  project: ProjectView;
  onGone: () => void;
}): ReactNode {
  const [hiding, setHiding] = useState(false);
  const { id } = project;
  const others = view.projects.filter((p) => p.id !== id);
  const folder = folderOf(project.dir);
  return (
    <section className="stack" aria-label="プロジェクトの名前">
      <h2>プロジェクトの名前とフォルダ</h2>
      <Rename
        key={`name ${project.name}`}
        label="表示名"
        hint="画面に表示する名前です。フォルダ名は変わりません。"
        now={project.name}
        action="表示名を変更"
        field="name"
        problemOf={(v) =>
          labelProblem(
            v,
            others.map((p) => p.name),
          )
        }
        onSave={async (a, name) => {
          await a.run('renameProject', { id, name });
        }}
      />
      <Rename
        key={`folder ${folder}`}
        label="フォルダ名"
        hint={`現在のパス: ${project.dir}。このプロジェクトのメインセッションと作業を停止してから変更してください。`}
        now={folder}
        action="フォルダ名を変更"
        field="folder"
        problemOf={(v) =>
          folderProblem(
            v,
            others.map((p) => folderOf(p.dir)),
          )
        }
        onSave={async (a, name) => {
          await a.run('moveProject', { id, folder: name });
        }}
      />
      <div className="actions end">
        <Button tone="danger" onClick={() => setHiding(true)}>
          プロジェクトを一覧から外す
        </Button>
      </div>
      {hiding ? (
        <HideDialog project={project} onDone={onGone} onClose={() => setHiding(false)} />
      ) : null}
    </section>
  );
}

export function ProjectSettings({
  view,
  project,
  onGone,
  onMade,
}: {
  view: View;
  project: ProjectView;
  onGone: () => void;
  /** 新しいセッションを始めた時 */
  onMade: (task: string) => void;
}): ReactNode {
  const [adding, setAdding] = useState(false);
  const [session, setSession] = useState<string | null>(null);
  const [onlyAuto, setOnlyAuto] = useState(false);
  const perms = view.perms.filter((p) => !onlyAuto || p.by === '自動承認');
  const open = new Set(
    view.tasks.filter((t) => !['proposed', 'done', 'dropped'].includes(t.state)).map((t) => t.area),
  );
  const areas = view.areas.filter((a) => !a.gone && !open.has(a.id));
  const name = (a: Area): string => view.places.find((p) => p.id === a.place)?.name ?? '';
  return (
    <div className="page">
      <h1>プロジェクト設定: {project.name}</h1>
      <section className="stack" aria-label="ワークスペース">
        <h2>ワークスペース</h2>
        <p className="mut">
          作業を実行するフォルダです。使用の許可は、このプロジェクトだけに有効です。ここで追加しなくても、依頼にフォルダのパスを書けば、開始する前に確認して追加できます。
        </p>
        {view.places.length === 0 ? <p>まだありません。</p> : null}
        <ul className="plain">
          {view.places.map((p) => (
            <PlaceRow key={p.id} place={p} onSession={() => setSession(p.id)} />
          ))}
        </ul>
        {adding ? (
          <AddPlace project={project.id} onClose={() => setAdding(false)} />
        ) : (
          <div className="actions">
            <Button onClick={() => setAdding(true)}>ワークスペースを追加</Button>
          </div>
        )}
      </section>
      {areas.length === 0 ? null : (
        <section className="stack" aria-label="不要なデータの削除">
          <h2>不要なデータの削除</h2>
          <p className="mut">完了した作業の、作業用コピーと変更前のバックアップです。</p>
          <ul className="plain">
            {areas.map((a) => (
              <Cleanup key={a.id} area={a} place={name(a)} />
            ))}
          </ul>
        </section>
      )}
      <ProjectName view={view} project={project} onGone={onGone} />
      <section className="stack" aria-label="許可の履歴">
        <h2>許可の履歴</h2>
        {view.perms.some((p) => p.by === '自動承認') ? (
          <Checkbox checked={onlyAuto} onChange={setOnlyAuto}>
            自動承認で許可したものだけを表示
          </Checkbox>
        ) : null}
        {view.perms.length === 0 ? (
          <p className="mut">
            まだありません。許可または拒否したコマンドと操作が、ここに表示されます。
          </p>
        ) : (
          <ul className="plain rules">
            {perms.toReversed().map((p) => (
              <li key={p.id}>
                <span className="row">
                  <StatusChip tone={p.yes ? 'ok' : 'ng'}>{p.yes ? '許可' : '拒否'}</StatusChip>
                  <span className="mut">
                    {day(p.at)} {p.by}
                    {p.label === undefined ? '' : ` / ${p.label}`}
                  </span>
                </span>
                <code>{p.what}</code>
              </li>
            ))}
          </ul>
        )}
      </section>
      {session === null ? null : (
        <NewSessionDialog
          view={view}
          project={project}
          place={session}
          onMade={onMade}
          onClose={() => setSession(null)}
        />
      )}
    </div>
  );
}
