// 詳細の、ワークスペースを選んだ時の中身。
import { useId } from 'react';
import type { ReactNode } from 'react';
import { TOOLS } from '../../shared/tools.ts';
import type { PlaceView, ProjectView, TaskView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, PathText } from '../common/parts.tsx';
import { AgentPicker } from '../common/Kit.tsx';
import { ModelSection } from '../common/Models.tsx';
import { MissingPlace } from '../common/MoveDialog.tsx';
import { toolOf } from '../common/tool.tsx';
import { gitText } from '../common/Structure.tsx';
import { TaskGroups } from './Works.tsx';

const command = (text: string): ReactNode => (text === '' ? 'なし' : <code>{text}</code>);

export function PlacePane({
  view,
  project,
  place,
  tasks,
  shell,
  onOpen,
  onSession,
  onSettings,
  onTerm,
}: {
  view: View;
  project: ProjectView;
  place: PlaceView;
  tasks: readonly TaskView[];
  /** ターミナルの欄で選んだシェル。なければ、初めのもの */
  shell: string | null;
  onOpen: (task: string) => void;
  onSession: () => void;
  onSettings: () => void;
  /** ターミナルを開いた */
  onTerm: (id: string) => void;
}): ReactNode {
  const action = useAction();
  const id = useId();
  const tool = toolOf(view, place);
  const target = { name: place.name, project: place.project, place: place.id, tool };
  const openTerm = async (): Promise<void> => {
    const made = await action.run('openTerm', {
      project: project.id,
      place: place.id,
      shell: view.shells.find((s) => s === shell) ?? null,
    });
    if (made !== null) onTerm(made.id);
  };
  return (
    <>
      <MissingPlace project={project} place={place} />
      <section className="stack" aria-labelledby={`${id}-works`}>
        <h3 id={`${id}-works`}>作業</h3>
        <TaskGroups view={view} tasks={tasks} onOpen={onOpen} />
        <div className="actions">
          <Button label={`${place.name}で新しいセッションを追加`} onClick={onSession}>
            新しいセッションを追加
          </Button>
        </div>
      </section>
      <section className="stack" aria-labelledby={`${id}-folder`}>
        <h3 id={`${id}-folder`}>フォルダと設定</h3>
        <p>
          作業をするフォルダです。
          {place.git === null
            ? 'Gitがないため、バックアップを作成してから、このフォルダを直接変更します。'
            : '作業ごとに、作業用コピーを作成して変更します。元のフォルダは変わりません。'}
        </p>
        <dl>
          <dt>フォルダ</dt>
          <dd>
            <PathText>{place.dir}</PathText>
          </dd>
          <dt>Git</dt>
          <dd>{gitText(place)}</dd>
          <dt>{TOOLS[tool].folder}</dt>
          <dd>{place.disk[tool] ? 'あり。このワークスペースの作業で使います' : 'なし'}</dd>
          <dt>起動する所</dt>
          <dd>
            {place.git === null
              ? 'このフォルダ'
              : '変更する作業は、作業用コピーの中の同じ位置。調査だけの作業は、このフォルダ'}
          </dd>
          {place.about === '' ? null : (
            <>
              <dt>説明</dt>
              <dd>{place.about}</dd>
            </>
          )}
          {place.git === null ? null : (
            <>
              <dt>準備コマンド</dt>
              <dd>{command(place.prepare)}</dd>
            </>
          )}
          <dt>テストコマンド</dt>
          <dd>{command(place.test)}</dd>
        </dl>
        <Alert>{action.error}</Alert>
        <div className="actions">
          <Button label={`${place.name}をプロジェクト設定で編集`} onClick={onSettings}>
            プロジェクト設定で編集
          </Button>
          <Button
            label={`${place.name}でターミナルを開く`}
            disabled={action.busy}
            onClick={() => void openTerm()}
          >
            ターミナルを開く
          </Button>
        </div>
      </section>
      <ModelSection
        key={`${place.id} ${tool}`}
        target={{ ...target, pick: place.pick }}
        view={view}
      />
      {TOOLS[tool].can.agents ? (
        <AgentPicker key={`agent ${place.id}`} target={{ ...target, agent: place.agent }} headed />
      ) : null}
    </>
  );
}
