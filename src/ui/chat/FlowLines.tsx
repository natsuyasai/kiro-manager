// 入力欄の上に出す、動いているワークフロー。押すと、右の詳細に段ごとの様子が開く。
import { ChevronRight, Workflow } from 'lucide-react';
import type { ReactNode } from 'react';
import { flowShown, silenceOf } from '../../shared/flow-view.ts';
import type { ProjectView, TaskView, View } from '../../shared/types.ts';
import { doneText, FlowBar, nowText } from '../common/Flow.tsx';
import { duration, useNow } from '../common/parts.tsx';
import { toolOfTask, ToolScope, useToolName } from '../common/tool.tsx';

/** 一度に見せる数。会話に高さを譲る */
const MAX = 2;

function Line({ task, onOpen }: { task: TaskView; onOpen: (task: string) => void }): ReactNode {
  const now = useNow();
  const name = useToolName();
  const shown = flowShown(task);
  const at = nowText(task);
  if (shown === null || at === null) return null;
  const { run, waits } = shown;
  const talks = task.talk?.steps ?? [];
  const silence = silenceOf(run, task.talk?.flow, talks, now);
  return (
    <li>
      <button
        type="button"
        className={`flow-line ${silence === null ? at.look : 'silent'}`}
        title="段ごとの様子を、詳細で開く"
        onClick={() => onOpen(task.id)}
      >
        <Workflow size={16} aria-hidden="true" />
        <span className="sr">ワークフロー</span>
        <b>{task.title}</b>
        <FlowBar run={run} talks={talks} />
        {silence === null ? <span className="over mut">{doneText(run)}</span> : null}
        <span className="at">
          {silence === null ? at.text : `${duration(silence.ms)}、${name}から知らせがありません`}
        </span>
        <span className="far" />
        {waits ? null : <span className="mut">{duration(now - Date.parse(run.at))}</span>}
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </li>
  );
}

export function FlowLines({
  view,
  project,
  onOpen,
  onMore,
}: {
  view: View;
  project: ProjectView;
  onOpen: (task: string) => void;
  /** 詳細で、すべての作業を見る */
  onMore: () => void;
}): ReactNode {
  const going = view.tasks.filter((t) => t.project === project.id && nowText(t) !== null);
  if (going.length === 0) return null;
  return (
    <ul className="plain flow-lines" aria-label="動いているワークフロー">
      {going.slice(0, MAX).map((t) => (
        <ToolScope key={t.id} tool={toolOfTask(view, t)}>
          <Line task={t} onOpen={onOpen} />
        </ToolScope>
      ))}
      {going.length > MAX ? (
        <li>
          <button type="button" className="link" onClick={onMore}>
            ほかのワークフロー {going.length - MAX}件
          </button>
        </li>
      ) : null}
    </ul>
  );
}
