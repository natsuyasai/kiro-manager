import type { ReactNode } from 'react';
import { isLive, needsUser } from '../shared/states.ts';
import type { Place, ProjectView, TaskView, View } from '../shared/types.ts';
import { Elapsed, StatusChip, TaskChip } from './parts.tsx';
import { MAIN, mainNeeds, visible } from './select.ts';
import type { Selected } from './select.ts';

export const placeName = (t: TaskView, places: readonly Place[]): string =>
  places.find((p) => p.id === t.place)?.name ?? t.look?.name ?? '';

function MainChip({ project, needs }: { project: ProjectView; needs: boolean }): ReactNode {
  if (project.main === 'stopped') return <StatusChip tone="ng">停止</StatusChip>;
  if (needs) return <StatusChip tone="you">あなたの番</StatusChip>;
  if (project.main === 'running') return <StatusChip tone="run">考え中</StatusChip>;
  return <StatusChip tone="end">待機中</StatusChip>;
}

const waits = (t: TaskView): boolean => t.asking || needsUser(t);

interface Props {
  view: View;
  project: ProjectView;
  now: Selected;
  onPick: (picked: Selected) => void;
}

/** 作業の一覧。「あなたの番」を先頭に集め、待っている時間を出す */
export function TaskList({ view, project, now, onPick }: Props): ReactNode {
  const tasks = view.tasks.filter(visible);
  const yours = tasks.filter(waits).toSorted((a, b) => (a.since < b.since ? -1 : 1));
  const running = tasks.filter((t) => !waits(t) && (isLive(t.state) || t.checking));
  const done = tasks.filter((t) => t.state === 'done').toReversed();
  const main = mainNeeds(project, view);
  const item = (t: TaskView): ReactNode => (
    <li key={t.id}>
      <button
        type="button"
        className="item"
        aria-current={now === t.id ? 'true' : undefined}
        onClick={() => onPick(t.id)}
      >
        <b>{placeName(t, view.places)}</b>
        <span>{t.title}</span>
        <span className="row">
          <TaskChip task={t} />
          {t.state === 'done' ? null : (
            <span className="mut">
              <Elapsed since={t.since} />
            </span>
          )}
        </span>
      </button>
    </li>
  );
  const mainItem = (
    <li>
      <button
        type="button"
        className="item"
        aria-current={now === MAIN ? 'true' : undefined}
        onClick={() => onPick(MAIN)}
      >
        <b>メイン</b>
        <span>分担と、報告のまとめ</span>
        <span className="row">
          <MainChip project={project} needs={main} />
        </span>
      </button>
    </li>
  );
  const count = yours.length + (main ? 1 : 0);
  return (
    <nav className="list" aria-label="作業の一覧">
      <h2>
        あなたの番 <span className="mut">{count}</span>
      </h2>
      {count === 0 ? <p className="mut">いまはありません。</p> : null}
      <ul className="plain">
        {main ? mainItem : null}
        {yours.map(item)}
      </ul>
      <h2>
        動いている{' '}
        <span className="mut">
          {running.length + (project.main === 'running' && !main ? 1 : 0)}
        </span>
      </h2>
      <ul className="plain">
        {main || project.main !== 'running' ? null : mainItem}
        {running.map(item)}
      </ul>
      {main || project.main === 'running' ? null : <ul className="plain">{mainItem}</ul>}
      {done.length === 0 ? null : (
        <details>
          <summary>
            終わった作業 <span className="mut">{done.length}</span>
          </summary>
          <ul className="plain">{done.map(item)}</ul>
        </details>
      )}
    </nav>
  );
}
