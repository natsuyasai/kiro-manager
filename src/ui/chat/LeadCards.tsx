// メインセッションの計画を承認するカードと、一時停止した計画のカード、入力欄の上の依頼の一覧。
import { ChevronRight, Play, Square } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { isLive } from '../../shared/states.ts';
import { countText, STEP_LABEL, stepMark, stepsOver } from '../../shared/plan.ts';
import type { StepMark } from '../../shared/plan.ts';
import { REQUEST_LABEL } from '../../shared/requests.ts';
import type {
  LeadStep,
  Look,
  Place,
  PlaceInput,
  Plan,
  ProjectView,
  RequestState,
  TaskKind,
  TaskView,
  View,
} from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import type { Action } from '../common/client.ts';
import {
  Alert,
  Button,
  Card,
  Care,
  Checkbox,
  Fold,
  PathText,
  PlaceTag,
  QuietEnterContext,
  StatusChip,
} from '../common/parts.tsx';
import type { ChipTone } from '../common/parts.tsx';
import { FlowNote } from '../common/Flow.tsx';
import { openRequests, spots } from '../common/select.ts';
import type { Request } from '../common/select.ts';
import { inputOf, PlaceFields, WhatChanges } from '../settings/PlaceFields.tsx';

const KIND: Record<TaskKind, string> = {
  agree: '共通仕様を決める',
  work: 'ファイルを変更',
  research: '調べるだけ',
};

const TONE: Record<StepMark, ChipTone> = {
  wait: 'end',
  run: 'run',
  main: 'run',
  you: 'you',
  rest: 'ng',
  merge: 'ok',
  done: 'ok',
  off: 'end',
};

const placeOf = (s: LeadStep, places: readonly Place[]): Place | undefined =>
  places.find((p) => p.id === s.place);

/** 計画の手順。tasksを渡せば、それぞれが今どうなっているかも出す */
export function PlanSteps({
  plan,
  places,
  tasks,
  onOpen,
}: {
  plan: Plan;
  places: readonly Place[];
  tasks?: readonly TaskView[];
  onOpen?: (task: string) => void;
}): ReactNode {
  return (
    <ol className="plain steps" aria-label={`計画の手順: ${plan.goal}`}>
      {plan.steps.map((s) => {
        const mark = tasks === undefined ? null : stepMark(s, tasks);
        const { task } = s;
        return (
          <li key={s.id}>
            <span className="row">
              {task === null || onOpen === undefined ? (
                <b>{s.title}</b>
              ) : (
                <button type="button" className="link" onClick={() => onOpen(task)}>
                  {s.title}
                </button>
              )}
              {mark === null ? null : (
                <span data-step>
                  <StatusChip tone={TONE[mark]}>{STEP_LABEL[mark]}</StatusChip>
                </span>
              )}
              <span className="row mut">
                <PlaceTag>{placeOf(s, places)?.name ?? s.look?.name ?? ''}</PlaceTag>
                <span>{KIND[s.kind]}</span>
                {s.flow === true ? <span>ワークフローを使う</span> : null}
              </span>
            </span>
            {tasks === undefined ? <span className="lines">{s.what}</span> : null}
            <FlowNote task={tasks?.find((t) => t.id === task)} />
          </li>
        );
      })}
    </ol>
  );
}

/** 初めて使うフォルダ。確認を表示せずに動くコマンドは、開かなくても見せる */
function NewFolder({
  look,
  reads,
  value,
  onChange,
  action,
}: {
  look: Look;
  /** 調べるだけの手順でしか使わない */
  reads: boolean;
  value: PlaceInput;
  onChange: (value: PlaceInput) => void;
  action: Action;
}): ReactNode {
  return (
    <section className="box" aria-label={look.name}>
      <h3>{value.name}: 初めて使うフォルダです</h3>
      <PathText>{look.dir}</PathText>
      <WhatChanges mode={reads ? 'read' : look.git === null ? 'plain' : 'worktree'} place={look} />
      <ul className="notes">
        {look.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <dl>
        {look.git === null ? null : (
          <>
            <dt>準備コマンド</dt>
            <dd>{value.prepare === '' ? 'なし' : <code>{value.prepare}</code>}</dd>
          </>
        )}
        <dt>テストコマンド</dt>
        <dd>{value.test === '' ? 'なし' : <code>{value.test}</code>}</dd>
      </dl>
      <Fold
        open={action.field === 'name' || action.field === 'base'}
        title="ワークスペースの名前と、実行するコマンドを変更"
      >
        <PlaceFields place={look} value={value} onChange={onChange} action={action} />
      </Fold>
    </section>
  );
}

/** 使ったことのあるワークスペースのうち、直接変わるもの */
function Direct({ plan, places }: { plan: Plan; places: readonly Place[] }): ReactNode {
  const used = new Set(plan.steps.filter((s) => s.kind !== 'research').map((s) => s.place));
  const plain = places.filter((p) => used.has(p.id) && p.git === null);
  return plain.map((p) => (
    <div key={p.id}>
      <b>{p.name}</b>
      <WhatChanges mode="plain" place={p} />
    </div>
  ));
}

export function ProposedCard({
  view,
  project,
  plan,
  onDone,
}: {
  view: View;
  project: ProjectView;
  plan: Plan;
  onDone: () => void;
}): ReactNode {
  const action = useAction();
  const looks = [
    ...new Map(
      plan.steps.flatMap(({ look }) => (look === null ? [] : [[look.dir, look]])),
    ).values(),
  ];
  const [inputs, setInputs] = useState<Record<string, PlaceInput>>(() =>
    Object.fromEntries(looks.map((l) => [l.dir, inputOf(l)])),
  );
  const [flows, setFlows] = useState<readonly string[]>(() =>
    plan.steps.filter((s) => s.flow === true).map((s) => s.id),
  );
  const places = looks.map((l) => ({ ...(inputs[l.dir] ?? inputOf(l)), dir: l.dir }));
  const reads = (l: Look): boolean =>
    plan.steps.every((s) => s.look?.dir !== l.dir || s.kind === 'research');
  const plain = plan.steps.some(
    (s) => s.kind !== 'research' && (placeOf(s, spots(view)) ?? s.look)?.git === null,
  );
  const approve = async (): Promise<void> => {
    if ((await action.run('approvePlan', { id: plan.id, places, flows: [...flows] })) !== null)
      onDone();
  };
  const drop = async (): Promise<void> => {
    if ((await action.run('dropPlan', { id: plan.id })) !== null) onDone();
  };
  return (
    <Card
      title={
        plan.adds === null
          ? `この計画で進めますか？ ${plan.goal}`
          : `進行中の計画に追加しますか？ ${plan.goal}`
      }
      since={plan.since}
    >
      <QuietEnterContext value>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void approve();
          }}
        >
          <PlanSteps plan={plan} places={spots(view)} />
          <Direct plan={plan} places={spots(view)} />
          {looks.map((l) => (
            <NewFolder
              key={l.dir}
              look={l}
              reads={reads(l)}
              value={inputs[l.dir] ?? inputOf(l)}
              onChange={(v) => setInputs({ ...inputs, [l.dir]: v })}
              action={action}
            />
          ))}
          {project.auto && plain ? (
            <Care>
              自動承認がオンです。Gitのないワークスペースでは、自動で許可したコマンドによる変更は、元に戻せないことがあります。
            </Care>
          ) : null}
          <dl>
            <dt>承認すると</dt>
            <dd>作業の開始、Kiroの質問への回答、結果の確認を、メインセッションが進めます。</dd>
            <dt>承認した後も確認するもの</dt>
            <dd>コマンド、計画にない作業、元に戻せない変更、マージ。</dd>
          </dl>
          <Fold open={flows.length > 0} title="手順ごとに、Kiroのワークフローを使う">
            <p className="hint">
              作業をいくつかの段に分け、段ごとに別のKiroが進めます。始まる前に、段の一覧を確認できます。通常より多くクレジットを使います。
            </p>
            {plan.steps
              .filter((s) => s.kind !== 'agree')
              .map((s) => (
                <Checkbox
                  key={s.id}
                  checked={flows.includes(s.id)}
                  onChange={(on) =>
                    setFlows(on ? [...flows, s.id] : flows.filter((id) => id !== s.id))
                  }
                >
                  {s.title}
                </Checkbox>
              ))}
          </Fold>
          <Alert>{action.general(['name', 'base'])}</Alert>
          <p className="mut">変更したい時は、下の入力欄に、そのまま書いてください。</p>
          {/* 初めて使うフォルダの設定は、読んでから許可してもらう。それ以外は、長い計画でもボタンを見せておく */}
          <div className={looks.length > 0 ? 'actions' : 'actions stuck'}>
            <Button type="submit" tone="primary" disabled={action.busy}>
              {looks.length > 0 ? 'このフォルダの使用を許可して進める' : 'この計画で進める'}
            </Button>
            <span className="far" />
            <Button disabled={action.busy} onClick={() => void drop()}>
              計画を中止
            </Button>
          </div>
        </form>
      </QuietEnterContext>
    </Card>
  );
}

export function PausedCard({
  plan,
  tasks,
  onDone,
}: {
  plan: Plan;
  tasks: readonly TaskView[];
  onDone: () => void;
}): ReactNode {
  const action = useAction();
  const run = async (op: 'resumePlan' | 'dropPlan'): Promise<void> => {
    if ((await action.run(op, { id: plan.id })) !== null) onDone();
  };
  return (
    <Card
      title={`計画を一時停止しています: ${plan.goal}`}
      chip={<StatusChip tone="ng">一時停止</StatusChip>}
      since={plan.since}
    >
      <dl>
        <dt>理由</dt>
        <dd>{plan.pause?.why}</dd>
        <dt>ここまで</dt>
        <dd>{countText(stepsOver(plan, tasks))}。変更は残っています。</dd>
        <dt>再開すると</dt>
        <dd>止まった作業も含めて、メインセッションが続きから進めます。</dd>
      </dl>
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button tone="primary" disabled={action.busy} onClick={() => void run('resumePlan')}>
          続きから再開
        </Button>
        <span className="far" />
        <Button disabled={action.busy} onClick={() => void run('dropPlan')}>
          計画を中止
        </Button>
      </div>
    </Card>
  );
}

const REQUEST_TONE: Record<RequestState, ChipTone> = {
  you: 'you',
  paused: 'ng',
  run: 'run',
  wait: 'end',
  merge: 'ok',
  done: 'ok',
  talk: 'end',
};
export const RequestChip = ({ state }: { state: RequestState }): ReactNode => (
  <StatusChip tone={REQUEST_TONE[state]}>{REQUEST_LABEL[state]}</StatusChip>
);

/** 一度に見せる依頼の数。残りは、詳細で見る */
const MAX_ROWS = 3;

/** 計画がなくても、止めるものがある状態 */
const GOES: ReadonlySet<RequestState> = new Set(['run', 'wait']);

/** 1つの依頼。開くと、計画の手順が出る */
function RequestRow({
  view,
  project,
  request: { job, state, plan },
  alone,
  onOpen,
}: {
  view: View;
  project: string;
  request: Request;
  /** ほかに依頼がない。止めるボタンは「すべて停止」だけでよい */
  alone: boolean;
  onOpen: (task: string) => void;
}): ReactNode {
  const action = useAction();
  const stop = async (): Promise<void> => {
    await action.run('stopRequest', { project, job: job.id });
  };
  const resume = async (): Promise<void> => {
    await action.run('resumePlan', { id: plan?.id ?? '' });
  };
  const head = (
    <span className="row">
      {/* 1つだけで動いている時は、手順の数で分かる */}
      {alone && state !== 'paused' ? null : <RequestChip state={state} />}
      <b>{job.title}</b>
      {plan === undefined ? null : (
        <span className="mut">{countText(stepsOver(plan, view.tasks))}</span>
      )}
    </span>
  );
  return (
    <li>
      {plan === undefined ? (
        <div className="head">{head}</div>
      ) : (
        <Fold title={head}>
          <PlanSteps plan={plan} places={spots(view)} tasks={view.tasks} onOpen={onOpen} />
        </Fold>
      )}
      {alone ? null : plan?.state === 'paused' ? (
        <Button
          small
          label={`再開: ${job.title}`}
          disabled={action.busy}
          onClick={() => void resume()}
        >
          <Play size={12} aria-hidden="true" />
          再開
        </Button>
      ) : plan === undefined && !GOES.has(state) ? null : (
        <Button
          small
          label={`停止: ${job.title}`}
          disabled={action.busy}
          onClick={() => void stop()}
        >
          <Square size={12} aria-hidden="true" />
          停止
        </Button>
      )}
      <Alert>{action.error}</Alert>
    </li>
  );
}

/** たたんだ時に出す、状態ごとの数。「要確認 1・進行中 2」 */
function Counts({ all }: { all: readonly Request[] }): ReactNode {
  const states = [...new Set(all.map((r) => r.state))];
  return states.map((state) => (
    <StatusChip key={state} tone={REQUEST_TONE[state]}>
      {REQUEST_LABEL[state]} {all.filter((r) => r.state === state).length}
    </StatusChip>
  ));
}

/** 入力欄の上に、進めている依頼と、すべてを止めるボタンを出す。会話に高さを譲り、いつもは1行にする */
export function RequestStrip({
  view,
  project,
  onOpen,
  onMore,
}: {
  view: View;
  project: ProjectView;
  onOpen: (task: string) => void;
  /** 詳細で、すべての依頼を見る */
  onMore: () => void;
}): ReactNode {
  const action = useAction();
  const [shown, setShown] = useState(false);
  const all = openRequests(view, project);
  const active = all.some((r) => r.plan?.state === 'active');
  const mine = view.tasks.filter((t) => t.project === project.id && t.own !== true);
  const groups = [
    { name: '作業中', tasks: mine.filter((t) => isLive(t.state) || t.checking) },
    { name: '順番待ち', tasks: mine.filter((t) => t.state === 'queued' || t.next !== undefined) },
  ].filter((g) => g.tasks.length > 0);
  const stoppable = active || groups.length > 0;
  // 1つだけで、動いていなければ、会話のカードで足りる
  if (all.length < 2 && !stoppable) return null;
  const many = all.length > 1;
  const open = many && shown;
  const [only] = all;
  /** 動いている作業の名前だけ。短いので、確認の知らせと同じ行に並べられる */
  const brief = !many && only?.plan === undefined;
  const stop = async (): Promise<void> => {
    await action.run('stopAll', { project: project.id });
  };
  const row = (r: Request): ReactNode => (
    <RequestRow
      key={r.job.id}
      view={view}
      project={project.id}
      request={r}
      alone={!many}
      onOpen={onOpen}
    />
  );
  // 計画があれば、開いた手順から作業へ移れる。なければ、動いている作業の名前を出す
  const works = groups.map((g) => (
    <p key={g.name} className="row running">
      {only?.plan !== undefined && !many && g.name === '作業中' ? null : (
        <span className="mut">{g.name}:</span>
      )}
      {g.tasks.map((t) => (
        <button
          key={t.id}
          type="button"
          className="link one-line"
          title="このセッションの会話を開く"
          onClick={() => onOpen(t.id)}
        >
          {t.title}
        </button>
      ))}
    </p>
  ));
  return (
    <section
      className={open ? 'strip' : `strip slim${brief ? ' brief' : ''}`}
      aria-label="進めている依頼"
    >
      {open ? <ul className="plain">{all.slice(0, MAX_ROWS).map(row)}</ul> : null}
      <div className="row strip-foot">
        {many ? (
          <button
            type="button"
            className="link strip-open"
            aria-expanded={shown}
            onClick={() => setShown(!shown)}
          >
            <ChevronRight className="twist" size={16} aria-hidden="true" />
            進めている依頼 {all.length}件
          </button>
        ) : null}
        {many ? (
          open ? (
            works
          ) : (
            <Counts all={all} />
          )
        ) : only?.plan === undefined ? (
          works
        ) : (
          <>
            <ul className="plain">{row(only)}</ul>
            {works}
          </>
        )}
        <span className="far" />
        {open && all.length > MAX_ROWS ? (
          <button type="button" className="link" onClick={onMore}>
            ほかの依頼 {all.length - MAX_ROWS}件
          </button>
        ) : null}
        {stoppable ? (
          <Button small disabled={action.busy} onClick={() => void stop()}>
            <Square size={12} aria-hidden="true" />
            すべて停止
          </Button>
        ) : null}
      </div>
      <Alert>{action.error}</Alert>
    </section>
  );
}
