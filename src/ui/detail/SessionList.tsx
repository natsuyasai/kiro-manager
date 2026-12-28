// 詳細に並べる作業。確認が必要なもの、実行中、その他の順。
import type { ReactNode } from 'react';
import { isLive, needsUser } from '../../shared/states.ts';
import type { TaskView } from '../../shared/types.ts';
import { FlowNote } from '../common/Flow.tsx';
import { TaskChip } from '../common/parts.tsx';
import { resultText } from '../common/Structure.tsx';

const rank = (t: TaskView): number =>
  t.asking || needsUser(t) ? 0 : isLive(t.state) || t.checking ? 1 : 2;

export function SessionList({
  tasks,
  placeOf,
  onOpen,
}: {
  tasks: readonly TaskView[];
  /** ワークスペースの名前も出す時だけ */
  placeOf?: (task: TaskView) => string;
  onOpen: (task: string) => void;
}): ReactNode {
  return (
    <ul className="plain">
      {tasks
        .toReversed()
        .toSorted((a, b) => rank(a) - rank(b))
        .map((t) => (
          <li key={t.id}>
            <button type="button" className="item wide" onClick={() => onOpen(t.id)}>
              <span className="one-line">{t.title}</span>
              <span className="row">
                <TaskChip task={t} />
                {placeOf === undefined ? null : <span className="mut">{placeOf(t)}</span>}
                <span className="mut">{resultText(t)}</span>
              </span>
              <FlowNote task={t} />
            </button>
          </li>
        ))}
    </ul>
  );
}
