// 詳細の、ワークスペースを選んだ時の中身。
import type { ReactNode } from 'react';
import type { KiroPick, ModelItem, PlaceView, ProjectView, TaskView } from '../../shared/types.ts';
import { Button, PathText } from '../common/parts.tsx';
import { ModelSection } from '../common/Models.tsx';
import { MissingPlace } from '../common/MoveDialog.tsx';
import { gitText } from '../common/Structure.tsx';
import { SessionList } from './SessionList.tsx';

const command = (text: string): ReactNode => (text === '' ? 'なし' : <code>{text}</code>);

export function PlacePane({
  project,
  place,
  models,
  standard,
  tasks,
  onOpen,
  onSession,
  onSettings,
}: {
  project: ProjectView;
  place: PlaceView;
  models: readonly ModelItem[] | null;
  standard: KiroPick;
  tasks: readonly TaskView[];
  onOpen: (task: string) => void;
  onSession: () => void;
  onSettings: () => void;
}): ReactNode {
  return (
    <>
      <section className="stack" aria-label="ワークスペースの内容">
        <p>
          作業をするフォルダです。
          {place.git === null
            ? 'Gitがないため、バックアップを作成してから、このフォルダを直接変更します。'
            : '作業ごとに、作業用コピーを作成して変更します。元のフォルダは変わりません。'}
        </p>
        <MissingPlace project={project} place={place} />
        <dl>
          <dt>フォルダ</dt>
          <dd>
            <PathText>{place.dir}</PathText>
          </dd>
          <dt>Git</dt>
          <dd>{gitText(place)}</dd>
          <dt>.kiro</dt>
          <dd>{place.disk.kiro ? 'あり。このワークスペースの作業で使います' : 'なし'}</dd>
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
        <div className="actions">
          <Button label={`${place.name}で新しいセッションを追加`} onClick={onSession}>
            新しいセッションを追加
          </Button>
          <Button label={`${place.name}の設定を開く`} onClick={onSettings}>
            設定を開く
          </Button>
        </div>
      </section>
      <ModelSection
        key={place.id}
        target={{ name: place.name, project: place.project, place: place.id, pick: place.pick }}
        models={models}
        standard={standard}
      />
      <section className="stack" aria-label="このワークスペースの作業">
        <h3>作業</h3>
        {tasks.length === 0 ? <p className="mut">まだありません。</p> : null}
        <SessionList tasks={tasks} onOpen={onOpen} />
      </section>
    </>
  );
}
