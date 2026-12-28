// ホーム。確認が必要なものと、プロジェクトの一覧。初めての時は、始め方を見せる。
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { PlaceView, ProjectView, ShelfProject, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Care, Elapsed, PathText, StatusChip } from '../common/parts.tsx';
import type { Selected } from '../common/select.ts';
import { Structure } from '../common/Structure.tsx';
import { DeleteDialog } from '../tree/DeleteDialog.tsx';
import { Setup } from './Setup.tsx';

export type OpenProject = (
  project: string,
  picked: Selected | null,
  focus?: boolean,
  /** 見せるカード */
  turn?: string,
) => void;

function State({ project, turns }: { project: ProjectView; turns: number }): ReactNode {
  if (turns > 0) return <StatusChip tone="you">確認が必要 {turns}</StatusChip>;
  if (project.live > 0) return <StatusChip tone="run">{project.live}つの作業を実行中</StatusChip>;
  if (project.main === 'running') return <StatusChip tone="run">応答中</StatusChip>;
  return <StatusChip tone="end">実行中の作業なし</StatusChip>;
}

const EXAMPLE = ['frontend', 'backend'].map((name) => ({
  id: name,
  name,
  dir: `C:\\work\\shop\\${name}`,
  git: { top: '', sub: '', base: 'main' },
  disk: { found: true, kiro: true },
}));

/** 初めての時の案内。手順と、できあがる構成の例 */
function Guide({
  project,
  places,
  onRequest,
  onNewProject,
  onAddPlace,
}: {
  project: ProjectView | undefined;
  places: readonly PlaceView[];
  onRequest: () => void;
  onNewProject: () => void;
  onAddPlace: (project: string) => void;
}): ReactNode {
  return (
    <section className="stack" aria-label="始め方">
      <h1 tabIndex={-1} data-turn>
        始め方
      </h1>
      <div className="guide">
        {' '}
        <Setup
          top
          project={project?.name ?? null}
          places={places.map((p) => p.name)}
          create={
            project === undefined ? (
              <div className="actions">
                <Button tone="primary" onClick={onNewProject}>
                  最初のプロジェクトを作成
                </Button>
              </div>
            ) : null
          }
          add={
            project === undefined ? null : (
              <div className="actions">
                <Button onClick={() => onAddPlace(project.id)}>ワークスペースを追加</Button>
              </div>
            )
          }
          ask={
            <div className="actions">
              <Button tone="primary" onClick={onRequest}>
                依頼を入力する
              </Button>
            </div>
          }
        />
        <div className="stack">
          <h2>{project === undefined ? 'できあがる構成の例' : '今の構成'}</h2>
          {project === undefined ? (
            <Structure
              dir={String.raw`C:\work\shop`}
              disk={{ found: true, kiro: false }}
              places={EXAMPLE}
            />
          ) : (
            <Structure dir={project.dir} disk={project.disk} places={places} />
          )}
        </div>
      </div>
    </section>
  );
}

function Shelved({ project }: { project: ShelfProject }): ReactNode {
  const action = useAction();
  const [asking, setAsking] = useState(false);
  const { id, name, dir, left } = project;
  return (
    <li className="box stack">
      <p className="row">
        <b>{name}</b>
        <span className="mut">
          {left === null ? '前の版で、一覧から外しました' : '削除しきれなかったものがあります'}
        </span>
      </p>
      {left === null ? (
        <PathText>{dir}</PathText>
      ) : (
        <ul className="notes">
          {left.map((x) => (
            <li key={x.dir}>
              <PathText>{x.dir}</PathText> {x.why}
            </li>
          ))}
        </ul>
      )}
      <Alert>{action.error}</Alert>
      <div className="actions">
        {left === null ? (
          <Button
            label={`${name}を一覧に戻す`}
            disabled={action.busy}
            onClick={() => void action.run('showProject', { id })}
          >
            一覧に戻す
          </Button>
        ) : null}
        <Button
          tone="danger"
          label={`${left === null ? 'プロジェクトを削除' : 'もう一度削除'}: ${name}`}
          onClick={() => setAsking(true)}
        >
          {left === null ? 'プロジェクトを削除' : 'もう一度削除'}
        </Button>
      </div>
      {asking ? (
        <DeleteDialog
          project={project}
          onDone={() => setAsking(false)}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </li>
  );
}

export function Home({
  view,
  project,
  onOpen,
  onRequest,
  onNewProject,
  onAddPlace,
}: {
  view: View;
  project: ProjectView | undefined;
  onOpen: OpenProject;
  onRequest: () => void;
  onNewProject: () => void;
  onAddPlace: (project: string) => void;
}): ReactNode {
  const placesOf = (id: string): string[] =>
    view.treePlaces.filter((p) => p.project === id).map((p) => p.name);
  const first =
    view.turns.length === 0 && view.tree.length === 0 && view.projects.every((p) => !p.started);
  return (
    <div className="page">
      {view.riskyDir !== null ? (
        <Care>
          プロジェクトが、このアプリを展開したフォルダの中（{view.riskyDir}
          ）にあります。そのフォルダを削除すると、プロジェクトも失われます。新しい版に入れ替える時は、READMEの「新しい版に入れ替える」の手順で移動してください。
        </Care>
      ) : null}
      {first ? (
        <Guide
          project={project}
          places={view.places.filter((p) => p.project === project?.id)}
          onRequest={onRequest}
          onNewProject={onNewProject}
          onAddPlace={onAddPlace}
        />
      ) : (
        <section className="stack" aria-label="確認が必要なもの">
          <h1 tabIndex={-1} data-turn>
            確認が必要なもの <span className="mut">{view.turns.length}件</span>
          </h1>
          {view.turns.length === 0 ? (
            <p>ありません。作業が確認を待つと、ここに表示されます。</p>
          ) : null}
          <ul className="plain">
            {view.turns.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="item wide"
                  onClick={() => onOpen(t.project, t.task ?? 'main', true, t.id)}
                >
                  <span className="row">
                    <StatusChip tone="you">{t.label}</StatusChip>
                    <b>{t.projectName}</b>
                    <span className="mut">
                      <Elapsed since={t.since} />
                      前から
                    </span>
                  </span>
                  <span className="one-line">{t.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {view.projects.length === 0 ? null : (
        <section className="stack" aria-label="プロジェクト">
          <h2>プロジェクト</h2>
          <ul className="plain">
            {view.projects.map((p) => (
              <li key={p.id}>
                <button type="button" className="item wide" onClick={() => onOpen(p.id, null)}>
                  <span className="row">
                    <b>{p.name}</b>
                    <State
                      project={p}
                      turns={view.turns.filter((t) => t.project === p.id).length}
                    />
                    {p.disk.found ? null : (
                      <StatusChip tone="ng">フォルダが見つかりません</StatusChip>
                    )}
                  </span>
                  <span className="mut one-line">プロジェクトのフォルダ: {p.dir}</span>
                  <span className="mut">
                    ワークスペース:{' '}
                    {placesOf(p.id).length === 0 ? 'なし' : placesOf(p.id).join('、')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="actions">
            <Button onClick={onNewProject}>新しいプロジェクト</Button>
          </div>
        </section>
      )}
      {view.shelf.length === 0 ? null : (
        <section className="stack" aria-label="一覧にないプロジェクト">
          <h2>一覧にないプロジェクト</h2>
          <ul className="plain">
            {view.shelf.map((p) => (
              <Shelved key={p.id} project={p} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
