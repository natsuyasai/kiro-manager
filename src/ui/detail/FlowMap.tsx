// 詳細の「ワークフロー」。段を上から順に図にし、並べて進む段は横に並べる。
import {
  Check,
  Circle,
  CircleAlert,
  CircleDashed,
  CircleDot,
  CircleSlash,
  LoaderCircle,
  Minus,
  Square,
} from 'lucide-react';
import type { ReactNode } from 'react';
import {
  doingOf,
  flowRows,
  LOOK_LABEL,
  lookOf,
  mutedFor,
  silenceOf,
} from '../../shared/flow-view.ts';
import type { Silence, StepLook } from '../../shared/flow-view.ts';
import { usageText } from '../../shared/models.ts';
import { FLOW_LABEL, flowEnded } from '../../shared/states.ts';
import type { FlowRun, FlowSign, FlowState, FlowStep, TaskView } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { doneText } from '../common/Flow.tsx';
import { Alert, Button, Care, duration, Prose, StatusChip, useNow } from '../common/parts.tsx';
import type { ChipTone } from '../common/parts.tsx';

const ICON: Record<StepLook, typeof Check> = {
  pending: Circle,
  running: LoaderCircle,
  asking: CircleDot,
  mute: CircleDashed,
  paused: CircleDot,
  completed: Check,
  failed: CircleAlert,
  aborted: CircleSlash,
  cut: CircleSlash,
  lost: CircleAlert,
  skipped: Minus,
  unrun: Minus,
};

const TONE: Record<FlowState, ChipTone> = {
  running: 'run',
  paused: 'you',
  completed: 'ok',
  failed: 'ng',
  aborted: 'ng',
};

/** 2つの時刻の間。どちらかが分からなければ空 */
const between = (at: string | undefined, end: string | number | undefined): string => {
  if (at === undefined || at === '' || end === undefined || end === '') return '';
  return duration((typeof end === 'number' ? end : Date.parse(end)) - Date.parse(at));
};

interface Props {
  task: TaskView;
  flow: { run: FlowRun; waits: boolean };
  /** 会話を開ける段の番号 */
  talks: ReadonlySet<string>;
  onTalk: (step: string) => void;
}

function Step({
  step,
  now,
  task,
  flow: { run },
  talks,
  onTalk,
  silent,
}: Props & { step: FlowStep; now: number; silent: boolean }): ReactNode {
  const talk = task.talk?.steps.find((s) => s.id === step.id);
  const muted = mutedFor(step, talk, now);
  const look = lookOf(run.state, step, talk, silent || muted !== null);
  const Icon = ICON[look];
  const works = look === 'running' || look === 'mute';
  const going = works || look === 'asking' || look === 'paused';
  const doing = works ? doingOf(talk) : null;
  const took = going ? between(step.at, now) : between(step.at, step.ended);
  const use = task.act?.stepUses.find((u) => u.title === step.title)?.use;
  const facts = [
    took === '' ? '' : going ? `開始から${took}` : `かかった時間 ${took}`,
    muted === null || silent ? '' : `最後の知らせ ${duration(muted)}前`,
    step.round === undefined ? '' : `${step.round}回目`,
    step.loop === true ? '繰り返す段' : '',
    step.extra === true ? '計画にない段' : '',
    use === undefined ? '' : usageText(use),
  ].filter((f) => f !== '');
  return (
    <li className={`flow-step ${look}`} data-look={look}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <p className="head">
          <b>{step.title}</b>
          <span className="look">{LOOK_LABEL[look]}</span>
        </p>
        {!works ? null : step.watch === true ? (
          <p className="doing">外の変化を待っています</p>
        ) : doing === null ? (
          <p className="doing mut">していることは、まだ届いていません</p>
        ) : (
          <p className="doing">
            {doing.text}
            {doing.tool === undefined ? null : (
              <>
                : <code>{doing.tool}</code>
              </>
            )}
          </p>
        )}
        {facts.length === 0 ? null : <p className="mut facts-line">{facts.join('・')}</p>}
        {talks.has(step.id) ? (
          <button
            type="button"
            className="link"
            aria-label={`会話を開く: ${step.title}`}
            onClick={() => onTalk(step.id)}
          >
            会話を開く
          </button>
        ) : null}
      </div>
    </li>
  );
}

/** 本当に動いているかの手がかり */
function Sign({
  silence,
  sign,
  run,
  now,
}: {
  silence: Silence | null;
  sign: FlowSign | undefined;
  run: FlowRun;
  now: number;
}): ReactNode {
  if (silence !== null)
    return (
      <Care>
        {duration(silence.ms)}、Kiroから知らせがありません。{silence.answer}
        続くようなら、停止してから再開してください。
      </Care>
    );
  if (sign === undefined || run.state !== 'running') return null;
  return <p className="mut">最後の知らせ: {duration(now - Date.parse(sign.heard))}前</p>;
}

export function FlowMap(props: Props): ReactNode {
  const { task, flow } = props;
  const { run, waits } = flow;
  const action = useAction();
  const now = useNow();
  const over = flowEnded(run.state);
  const took = over ? between(run.at, run.ended) : between(run.at, now);
  const stop = async (): Promise<void> => {
    await action.run('stop', { id: task.id });
  };
  const sign = task.talk?.flow;
  const silence = silenceOf(run, sign, task.talk?.steps ?? [], now);
  const silent = silence !== null;
  const step = (s: FlowStep): ReactNode => (
    <Step key={s.id} {...props} step={s} now={now} silent={silent} />
  );
  return (
    <section className="stack" aria-label="ワークフロー">
      <div className="row">
        <StatusChip tone={waits || silent ? 'end' : TONE[run.state]}>
          {waits ? '開始を待っています' : silent ? LOOK_LABEL.mute : FLOW_LABEL[run.state]}
        </StatusChip>
        <span>{doneText(run)}</span>
        {took === '' ? null : <span className="mut">{over ? `かかった時間 ${took}` : took}</span>}
        <span className="far" />
        {over ? null : (
          <Button small disabled={action.busy} onClick={() => void stop()}>
            <Square size={12} aria-hidden="true" />
            停止
          </Button>
        )}
      </div>
      <Alert>{action.error}</Alert>
      {waits ? (
        <p className="mut">
          計画は承認済みです。Kiroから始まりの知らせが届くと、ここが動き始めます。
        </p>
      ) : (
        <Sign silence={silence} sign={sign} run={run} now={now} />
      )}
      {run.state === 'paused' && run.question !== '' ? (
        <div className="box">
          <p className="lines">
            <Prose>{run.question}</Prose>
          </p>
        </div>
      ) : null}
      {run.steps.length === 0 ? (
        <p className="mut">段の一覧は、まだKiroから届いていません。</p>
      ) : (
        <ol className="plain flow-map" aria-label="ワークフローの段">
          {flowRows(run.steps).map((row) =>
            'step' in row ? (
              step(row.step)
            ) : (
              <li key={`side ${row.side}`} className="flow-side">
                <p className="mut">並べて進む段</p>
                <div className="lanes">
                  {row.lanes.map((lane) => (
                    <ol key={lane[0]?.id} className="plain">
                      {lane.map(step)}
                    </ol>
                  ))}
                </div>
              </li>
            ),
          )}
        </ol>
      )}
    </section>
  );
}
