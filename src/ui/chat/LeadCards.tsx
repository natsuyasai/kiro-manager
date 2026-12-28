// メインセッションの計画を承認するカードと、一時停止した計画のカード、入力欄の上の進み具合。
import { ListChecks, Square } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { countSteps, isGoing, STEP_LABEL, stepMark } from '../../shared/plan.ts';
import type { StepMark } from '../../shared/plan.ts';
import type {
  LeadStep,
  Look,
  Place,
  PlaceInput,
  Plan,
  ProjectView,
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
            </span>
            <span className="row mut">
              <PlaceTag>{placeOf(s, places)?.name ?? s.look?.name ?? ''}</PlaceTag>
              <span>{KIND[s.kind]}</span>
              {s.flow === true ? <span>ワークフローを使う</span> : null}
            </span>
            {tasks === undefined ? <span className="lines">{s.what}</span> : null}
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
    (s) => s.kind !== 'research' && (placeOf(s, view.places) ?? s.look)?.git === null,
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
          <PlanSteps plan={plan} places={view.places} />
          <Direct plan={plan} places={view.places} />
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
            <dd>
              作業の開始、Kiroの質問への回答、結果の確認を、メインセッションが進めます。続けて動くのは、Kiroの応答
              {plan.max}回分までです。
            </dd>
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
          <div className="actions">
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
    >
      <dl>
        <dt>理由</dt>
        <dd>{plan.pause?.why}</dd>
        <dt>ここまで</dt>
        <dd>{countSteps(plan.steps.map((s) => stepMark(s, tasks)))}。変更は残っています。</dd>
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

/** 進行中の計画。1つだけ */
export const goingPlan = (view: View, project: string): Plan | undefined =>
  view.plans.find((p) => p.project === project && isGoing(p));

/** 入力欄の上に、進行中の計画の進み具合と、すべてを止めるボタンを出す */
export function PlanStrip({
  view,
  project,
  onOpen,
}: {
  view: View;
  project: ProjectView;
  onOpen: (task: string) => void;
}): ReactNode {
  const action = useAction();
  const plan = goingPlan(view, project.id);
  if (plan?.state !== 'active') return null;
  const marks = plan.steps.map((s) => stepMark(s, view.tasks));
  const stop = async (): Promise<void> => {
    await action.run('stopAll', { project: project.id });
  };
  return (
    <section className="strip" aria-label="計画の進み具合">
      <Fold
        title={
          <span className="row">
            <ListChecks size={16} aria-hidden="true" />
            <b>{plan.goal}</b>
            <span className="mut">{countSteps(marks)}</span>
          </span>
        }
      >
        <PlanSteps plan={plan} places={view.places} tasks={view.tasks} onOpen={onOpen} />
      </Fold>
      <Button small disabled={action.busy} onClick={() => void stop()}>
        <Square size={12} aria-hidden="true" />
        すべて停止
      </Button>
      <Alert>{action.error}</Alert>
    </section>
  );
}
