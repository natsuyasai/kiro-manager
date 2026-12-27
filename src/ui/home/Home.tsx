// ホーム。確認が必要なものと、プロジェクトの一覧。初めての時は、始め方を見せる。
import type { ReactNode } from 'react';
import type { ProjectView, View } from '../../shared/types.ts';
import { Button, Care, Elapsed, StatusChip } from '../common/parts.tsx';
import type { Selected } from '../common/select.ts';

export type OpenProject = (project: string, picked: Selected | null, focus?: boolean) => void;

function State({ project, turns }: { project: ProjectView; turns: number }): ReactNode {
  if (turns > 0) return <StatusChip tone="you">確認が必要 {turns}</StatusChip>;
  if (project.live > 0) return <StatusChip tone="run">{project.live}つの作業を実行中</StatusChip>;
  if (project.main === 'running') return <StatusChip tone="run">応答中</StatusChip>;
  return <StatusChip tone="end">実行中の作業なし</StatusChip>;
}

/** 初めての時の案内。順に3つだけ */
function Guide({
  project,
  onRequest,
  onNewProject,
}: {
  project: ProjectView | undefined;
  onRequest: () => void;
  onNewProject: () => void;
}): ReactNode {
  return (
    <section className="stack" aria-label="始め方">
      <h1 tabIndex={-1} data-turn>
        始め方
      </h1>
      <ol className="steps">
        <li>
          <h2>プロジェクトを選ぶ</h2>
          <p>
            {project === undefined
              ? '仕事ごとの区切りです。'
              : `最初は「${project.name}」をそのまま使えます。仕事ごとに分けたい時は、別に作成します。`}
          </p>
          <div className="actions">
            <Button onClick={onNewProject}>新しいプロジェクト</Button>
          </div>
        </li>
        <li>
          <h2>依頼を入力する</h2>
          <p>
            してほしいことと、使うフォルダの名前かパスを書いて送信します。メインセッションが、作業に分けて提案します。
          </p>
          <div className="actions">
            <Button tone="primary" disabled={project === undefined} onClick={onRequest}>
              依頼を入力する
            </Button>
          </div>
        </li>
        <li>
          <h2>確認して許可する</h2>
          <p>
            作業の開始、コマンド、変更の結果は、確認が必要になると会話の中とホームに表示されます。許可するまで進みません。
          </p>
        </li>
      </ol>
    </section>
  );
}

export function Home({
  view,
  project,
  onOpen,
  onRequest,
  onNewProject,
}: {
  view: View;
  project: ProjectView | undefined;
  onOpen: OpenProject;
  onRequest: () => void;
  onNewProject: () => void;
}): ReactNode {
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
        <Guide project={project} onRequest={onRequest} onNewProject={onNewProject} />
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
                  onClick={() => onOpen(t.project, t.task ?? 'main')}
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
      {first ? null : (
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
                  </span>
                  <span className="mut one-line">{p.dir}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="actions">
            <Button onClick={onNewProject}>新しいプロジェクト</Button>
          </div>
        </section>
      )}
    </div>
  );
}
