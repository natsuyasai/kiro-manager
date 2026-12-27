// ワークフローの進み具合。段を上から順に並べる。
import { Check, CircleSlash, Hourglass, LoaderCircle, MessageCircleQuestion } from 'lucide-react';
import type { ReactNode } from 'react';
import { FLOW_LABEL, flowDone } from '../../shared/states.ts';
import type { FlowRun, FlowStep } from '../../shared/types.ts';

const ICON: Record<FlowStep['state'], typeof Check> = {
  pending: Hourglass,
  running: LoaderCircle,
  paused: MessageCircleQuestion,
  completed: Check,
  failed: CircleSlash,
  aborted: CircleSlash,
  skipped: CircleSlash,
};
/** 印の色と動き。Kiroの操作の一覧と同じ見た目にする */
const LOOK: Partial<Record<FlowStep['state'], string>> = {
  running: 'in_progress',
  completed: 'completed',
  failed: 'failed',
  aborted: 'failed',
};

export function FlowSteps({ run }: { run: FlowRun }): ReactNode {
  const { steps } = run;
  return (
    <section className="stack" aria-label="ワークフロー">
      <h3>
        ワークフロー: {FLOW_LABEL[run.state]}
        {steps.length === 0 ? '' : `（${steps.length}段のうち${flowDone(run)}段が完了）`}
      </h3>
      <ol className="plain tools">
        {steps.map((s) => {
          const Icon = ICON[s.state];
          return (
            <li key={s.id} className={LOOK[s.state]}>
              <Icon size={16} aria-hidden="true" />
              <span>
                {s.title}
                {s.extra === true ? <span className="mut">（計画にない段）</span> : null}
              </span>
              <span className="far" />
              <span className="mut">{FLOW_LABEL[s.state]}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
