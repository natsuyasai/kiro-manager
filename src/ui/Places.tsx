// プロジェクトの設定。場所、名前、片付け、許可の記録。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { folderOf, folderProblem, labelProblem } from '../shared/names.ts';
import type {
  Area,
  CleanupPreview,
  Look,
  Place,
  PlaceInput,
  ProjectView,
  View,
} from '../shared/types.ts';
import { useAction } from './client.ts';
import type { Action } from './client.ts';
import {
  Alert,
  Button,
  Care,
  clock,
  ConfirmDialog,
  Field,
  megabytes,
  StatusChip,
} from './parts.tsx';
import { inputOf, PlaceFields, WhatChanges } from './StartCard.tsx';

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
      <h3>場所を足す</h3>
      <Field
        label="フォルダの場所（例: C:\work\api）"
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
            <dt>本当の場所</dt>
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
          {look === null ? '調べる' : 'この場所を許可する'}
        </Button>
        <Button onClick={onClose}>やめる</Button>
      </div>
    </form>
  );
}

function PlaceRow({ place }: { place: Place }): ReactNode {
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
                <dt>準備</dt>
                <dd>{place.prepare === '' ? 'なし' : <code>{place.prepare}</code>}</dd>
              </>
            )}
            <dt>テスト</dt>
            <dd>{place.test === '' ? 'なし' : <code>{place.test}</code>}</dd>
          </dl>
          <Alert>{action.error}</Alert>
          <div className="actions">
            <Button label={`${place.name}の設定を直す`} onClick={() => setInput(inputOf(place))}>
              設定を直す
            </Button>
            <span className="far" />
            <Button
              label={`${place.name}の許可をやめる`}
              disabled={action.busy}
              onClick={() => void remove()}
            >
              許可をやめる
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
              保存する
            </Button>
            <Button onClick={() => setInput(null)}>やめる</Button>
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
          {plain ? `保管した元の中身（${megabytes(area.bytes)}）` : '作業用の写し'}
        </span>
      </p>
      <p>
        <code>{plain ? area.dir : area.branch}</code>
      </p>
      <Alert>{seen === null ? action.error : null}</Alert>
      <div className="actions">
        <Button label={`${place}を片付ける`} disabled={action.busy} onClick={() => void look()}>
          片付ける
        </Button>
      </div>
      {seen === null ? null : (
        <ConfirmDialog
          title={plain ? '保管した元の中身を消しますか？' : '作業用の写しを消しますか？'}
          action={blocked ? null : plain ? '保管した中身を消す' : '写しを消す'}
          danger
          busy={action.busy}
          onClose={() => setSeen(null)}
          onYes={() => void clean()}
        >
          {plain ? (
            <p>
              消すと、この作業の変更を元に戻せなくなります。フォルダの今のファイルは変わりません。
            </p>
          ) : (
            <p>
              <code>{seen.dir}</code> を消します。ブランチ <code>{seen.branch}</code>{' '}
              とコミットは残ります。
            </p>
          )}
          {blocked ? (
            <>
              <Care>コミットしていない変更があるため、消せません。</Care>
              <pre>{seen.dirty.join('\n')}</pre>
            </>
          ) : null}
          {seen.ignored.length === 0 ? null : (
            <>
              <p>Gitの対象外の、次のものも消えます。</p>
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
  const action = useAction();
  const [hiding, setHiding] = useState(false);
  const { id } = project;
  const others = view.projects.filter((p) => p.id !== id);
  const folder = folderOf(project.dir);
  const hide = async (): Promise<void> => {
    if ((await action.run('hideProject', { id })) !== null) onGone();
  };
  return (
    <section className="stack" aria-label="プロジェクトの名前">
      <h2>名前とフォルダ</h2>
      <Rename
        key={`name ${project.name}`}
        label="表示名"
        hint="この道具の中で見せる名前です。フォルダは変わりません。"
        now={project.name}
        action="表示名を変える"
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
        hint={`今の場所: ${project.dir}。変える時は、このプロジェクトのメインと作業を先に止めてください。`}
        now={folder}
        action="フォルダ名を変える"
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
          一覧から外す
        </Button>
      </div>
      {hiding ? (
        <ConfirmDialog
          title={`「${project.name}」を一覧から外しますか？`}
          action="一覧から外す"
          busy={action.busy}
          onClose={() => setHiding(false)}
          onYes={() => void hide()}
        >
          <p>フォルダも記録も消しません。同じフォルダ名で作り直すと、続きから使えます。</p>
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

export function ProjectSettings({
  view,
  project,
  onGone,
}: {
  view: View;
  project: ProjectView;
  onGone: () => void;
}): ReactNode {
  const [adding, setAdding] = useState(false);
  const open = new Set(
    view.tasks.filter((t) => !['proposed', 'done', 'dropped'].includes(t.state)).map((t) => t.area),
  );
  const areas = view.areas.filter((a) => !a.gone && !open.has(a.id));
  const name = (a: Area): string => view.places.find((p) => p.id === a.place)?.name ?? '';
  return (
    <div className="page">
      <section className="stack" aria-label="使える場所">
        <h2>使える場所</h2>
        <p className="mut">
          このプロジェクトだけの許可です。登録していない場所も、メインに伝えれば、始める前に確かめて使えます。
        </p>
        {view.places.length === 0 ? <p>まだありません。</p> : null}
        <ul className="plain">
          {view.places.map((p) => (
            <PlaceRow key={p.id} place={p} />
          ))}
        </ul>
        {adding ? (
          <AddPlace project={project.id} onClose={() => setAdding(false)} />
        ) : (
          <div className="actions">
            <Button onClick={() => setAdding(true)}>場所を足す</Button>
          </div>
        )}
      </section>
      {areas.length === 0 ? null : (
        <section className="stack" aria-label="片付け">
          <h2>終わった作業の片付け</h2>
          <ul className="plain">
            {areas.map((a) => (
              <Cleanup key={a.id} area={a} place={name(a)} />
            ))}
          </ul>
        </section>
      )}
      <ProjectName view={view} project={project} onGone={onGone} />
      <section className="stack" aria-label="許可の記録">
        <h2>許可の記録</h2>
        {view.perms.length === 0 ? (
          <p className="mut">まだありません。コマンドの許可と、断ったものがここに並びます。</p>
        ) : (
          <ul className="plain rules">
            {view.perms.toReversed().map((p) => (
              <li key={p.id}>
                <span className="row">
                  <StatusChip tone={p.yes ? 'ok' : 'ng'}>{p.yes ? '許可' : '不許可'}</StatusChip>
                  <span className="mut">
                    {clock(p.at)} {p.by}
                  </span>
                </span>
                <code>{p.what}</code>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
