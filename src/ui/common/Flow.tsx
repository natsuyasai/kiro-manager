// ワークフローの状況を、1行で見せる部品。
import type { ReactNode } from 'react';
import { flowGoing, flowShown, LOOK_LABEL, lookOf, stepNow } from '../../shared/flow-view.ts';
import type { StepLook } from '../../shared/flow-view.ts';
import { flowDone, flowSteps } from '../../shared/states.ts';
import type { FlowRun, StepTalk, TaskView } from '../../shared/types.ts';

/** 「3段中1段が完了」。計画の段を並べる初めの段は、数えない */
export function doneText(run: Pick<FlowRun, 'steps'>): string {
  const { length } = flowSteps(run);
  return length === 0 ? '' : `${length}段中${flowDone(run)}段が完了`;
}

/** 段の数だけ並ぶ小さな印。塗りの違いで、どこまで進んだかを見せる */
export function FlowBar({ run, talks }: { run: FlowRun; talks: readonly StepTalk[] }): ReactNode {
  return (
    <span className="flow-bar" aria-hidden="true">
      {flowSteps(run).map((s) => (
        <span
          key={s.id}
          className={lookOf(
            run.state,
            s,
            talks.find((t) => t.id === s.id),
          )}
        />
      ))}
    </span>
  );
}

/** 今の段の名前と状態。「画面を直す: 実行中」 */
export function nowText(task: TaskView): { text: string; look: StepLook } | null {
  const shown = flowShown(task);
  if (shown === null || !flowGoing(task)) return null;
  const { run, waits } = shown;
  if (waits) return { text: '開始の知らせを待っています', look: 'pending' };
  const now = stepNow(run, task.talk?.steps ?? []);
  if (now === null)
    return run.state === 'paused'
      ? { text: LOOK_LABEL.paused, look: 'paused' }
      : { text: '次の段の知らせを待っています', look: 'pending' };
  const names = now.steps.map((s) => s.title).join('、');
  return { text: `${names}: ${LOOK_LABEL[now.look]}`, look: now.look };
}

/** 作業の一覧に添える1行。動いている間だけ */
export function FlowNote({ task }: { task: TaskView | undefined }): ReactNode {
  if (task === undefined) return null;
  const now = nowText(task);
  const shown = flowShown(task);
  if (now === null || shown === null) return null;
  return (
    <span className="flow-note mut">
      <FlowBar run={shown.run} talks={task.talk?.steps ?? []} />
      <span>
        ワークフロー {doneText(shown.run)} {now.text}
      </span>
    </span>
  );
}
