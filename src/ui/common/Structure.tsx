// 構成の図。メインセッションが動くフォルダと、作業を任せるワークスペースのつながりを見せる。
import { ArrowDown, Folder, MessagesSquare } from 'lucide-react';
import type { ReactNode } from 'react';
import { isLive, needsUser } from '../../shared/states.ts';
import type { Disk, Place, PlaceView, ProjectView, TaskView } from '../../shared/types.ts';
import { Button, PathText, StatusChip } from './parts.tsx';

export const gitText = (p: Pick<Place, 'git'>): string =>
  p.git === null ? 'Gitなし' : `Gitあり（${p.git.base}）`;

/** 変更する作業のKiroが、どこで起動するか */
const startsIn = (p: Pick<Place, 'git'>): string =>
  p.git === null ? 'このフォルダで起動' : '作業ごとの作業用コピーで起動';

function Facts({ disk, git }: { disk: Disk; git?: string }): ReactNode {
  if (!disk.found) return <StatusChip tone="ng">フォルダが見つかりません</StatusChip>;
  return (
    <span className="facts">
      {git === undefined ? null : <span>{git}</span>}
      <span>{disk.kiro ? '.kiroあり' : '.kiroなし'}</span>
    </span>
  );
}

function Work({ tasks }: { tasks: readonly TaskView[] }): ReactNode {
  const waits = tasks.filter((t) => t.asking || needsUser(t)).length;
  const live = tasks.filter((t) => !t.asking && (isLive(t.state) || t.checking)).length;
  return (
    <>
      {waits === 0 ? null : <StatusChip tone="you">確認が必要 {waits}</StatusChip>}
      {live === 0 ? null : <StatusChip tone="run">{live}つの作業を実行中</StatusChip>}
    </>
  );
}

const MAIN_STATE = {
  idle: null,
  running: <StatusChip tone="run">応答中</StatusChip>,
  stopped: <StatusChip tone="ng">停止中</StatusChip>,
};

export function Structure({
  dir,
  disk,
  main = 'idle',
  places,
  tasks = [],
  empty = 'まだありません。',
  onPick,
  onAdd,
}: {
  /** プロジェクトのフォルダ */
  dir: string;
  /** まだ作っていなければ書かない */
  disk?: Disk;
  main?: ProjectView['main'];
  places: readonly Pick<PlaceView, 'id' | 'name' | 'dir' | 'git' | 'disk'>[];
  tasks?: readonly TaskView[];
  /** ワークスペースが1つもない時の文 */
  empty?: string;
  onPick?: (place: string) => void;
  onAdd?: () => void;
}): ReactNode {
  return (
    <figure className="map" aria-label="構成の図">
      <div className="map-box main" data-box="メインセッション">
        <span className="row">
          <MessagesSquare size={16} aria-hidden="true" />
          <b>メインセッション</b>
          {MAIN_STATE[main]}
        </span>
        <span className="mut">
          依頼する相手です。作業に分けて任せます。プロジェクトのフォルダで起動
        </span>
        <PathText>{dir}</PathText>
        {disk === undefined ? null : <Facts disk={disk} />}
      </div>
      <p className="map-arrow">
        <ArrowDown size={16} aria-hidden="true" />
        作業ごとに、別のKiroをワークスペースで起動
      </p>
      <div className="map-spaces">
        <p>
          <b>ワークスペース</b> <span className="mut">作業をするフォルダ</span>
        </p>
        {places.length === 0 ? <p className="mut">{empty}</p> : null}
        <ul className="plain" aria-label="ワークスペースの一覧">
          {places.map((p) => {
            const inside = (
              <>
                <span className="row">
                  <Folder size={16} aria-hidden="true" />
                  <b>{p.name}</b>
                  <Work tasks={tasks.filter((t) => t.place === p.id)} />
                </span>
                <PathText>{p.dir}</PathText>
                <Facts disk={p.disk} git={gitText(p)} />
                <span className="mut">{startsIn(p)}</span>
              </>
            );
            return (
              <li key={p.id} data-box={p.name}>
                {onPick === undefined ? (
                  <div className="map-box">{inside}</div>
                ) : (
                  <button type="button" className="map-box" onClick={() => onPick(p.id)}>
                    {inside}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {onAdd === undefined ? null : (
          <div className="actions">
            <Button small onClick={onAdd}>
              ワークスペースを追加
            </Button>
          </div>
        )}
      </div>
    </figure>
  );
}
