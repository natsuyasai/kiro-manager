// メインセッションの計画を承認するカードと、一時停止した計画のカード、入力欄の上の依頼の一覧。
import { ChevronRight, Play, Square } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { isLive, KIND_SHORT } from '../../shared/states.ts';
import { countText, isHalted, stepsOver } from '../../shared/plan.ts';
import { REQUEST_LABEL } from '../../shared/requests.ts';
import type {
  LeadStep,
  Look,
  Place,
  PlaceInput,
  Plan,
  ProjectView,
  RequestState,
  TaskView,
  View,
} from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import type { Action } from '../common/client.ts';
import { useFormDraft } from '../common/drafts.ts';
import {
  Alert,
  Button,
  Card,
  Care,
  Checkbox,
  ConfirmDialog,
  Fold,
  PathText,
  PlaceTag,
  QuietEnterContext,
  StatusChip,
} from '../common/parts.tsx';
import type { ChipTone } from '../common/parts.tsx';
import { toolAt } from '../common/tool.tsx';
import { TOOLS } from '../../shared/tools.ts';
import type { ToolInfo } from '../../shared/tools.ts';
import { openRequests, spots } from '../common/select.ts';
import type { Request } from '../common/select.ts';
import { inputOf, PlaceFields, WhatChanges } from '../settings/PlaceFields.tsx';

/** 同じ言葉を1つにして並べる。「Kiro」「KiroとClaude Code」 */
const several = (words: readonly string[]): string => [...new Set(words)].join('と');

const placeOf = (s: LeadStep, places: readonly Place[]): Place | undefined =>
  places.find((p) => p.id === s.place);

/** 承認する前に読む、計画の手順。始まった後の様子は、右の一覧に出る */
function PlanSteps({ plan, places }: { plan: Plan; places: readonly Place[] }): ReactNode {
  return (
    <ol className="plain steps" aria-label={`計画の手順: ${plan.goal}`}>
      {plan.steps.map((s) => (
        <li key={s.id}>
          <span className="row">
            <b>{s.title}</b>
            <span className="row mut">
              <PlaceTag>{placeOf(s, places)?.name ?? s.look?.name ?? ''}</PlaceTag>
              <span>{KIND_SHORT[s.kind]}</span>
              {s.flow === true ? <span>ワークフローを使う</span> : null}
            </span>
          </span>
          <span className="lines">{s.what}</span>
        </li>
      ))}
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
  const written = useFormDraft<{ inputs: Record<string, PlaceInput>; flows: readonly string[] }>(
    `plan-start:${plan.id}`,
    {
      inputs: Object.fromEntries(looks.map((l) => [l.dir, inputOf(l)])),
      flows: plan.steps.filter((s) => s.flow === true).map((s) => s.id),
    },
  );
  const { inputs, flows } = written.now;
  const over = (): void => {
    written.reset();
    onDone();
  };
  const places = looks.map((l) => ({ ...(inputs[l.dir] ?? inputOf(l)), dir: l.dir }));
  const reads = (l: Look): boolean =>
    plan.steps.every((s) => s.look?.dir !== l.dir || s.kind === 'research');
  const plain = plan.steps.some(
    (s) => s.kind !== 'research' && (placeOf(s, spots(view)) ?? s.look)?.git === null,
  );
  const toolFor = (s: Pick<LeadStep, 'place'>): ToolInfo =>
    TOOLS[toolAt(view, { place: s.place, project: plan.project })];
  /** ワークフローを使えるツールで進める手順 */
  const able = plan.steps.filter((s) => s.kind !== 'agree' && toolFor(s).can.flows);
  const approve = async (): Promise<void> => {
    if ((await action.run('approvePlan', { id: plan.id, places, flows: [...flows] })) !== null)
      over();
  };
  const drop = async (): Promise<void> => {
    if ((await action.run('dropPlan', { id: plan.id })) !== null) over();
  };
  /** 進行中の計画への追加。やめても、進行中の計画は続く */
  const adding = plan.adds !== null;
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
              onChange={(v) => written.change({ inputs: { ...inputs, [l.dir]: v } })}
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
            <dd>作業の開始、作業からの質問への回答、結果の確認を、メインセッションが進めます。</dd>
            <dt>承認した後も確認するもの</dt>
            <dd>コマンド、計画にない作業、元に戻せない変更、マージ。</dd>
          </dl>
          {able.length === 0 ? null : (
            <Fold open={flows.length > 0} title="手順ごとに、ワークフローを使う">
              <p className="hint">
                作業をいくつかの段に分け、段ごとに別のセッションが進めます。始まる前に、段の一覧を確認できます。通常より多く
                {several(able.map((s) => toolFor(s).unit))}を使います。
              </p>
              {able.map((s) => (
                <Checkbox
                  key={s.id}
                  checked={flows.includes(s.id)}
                  onChange={(on) =>
                    written.change({
                      flows: on ? [...flows, s.id] : flows.filter((id) => id !== s.id),
                    })
                  }
                >
                  {s.title}
                </Checkbox>
              ))}
            </Fold>
          )}
          <Alert>{action.general(['name', 'base'])}</Alert>
          <p className="mut">変更したい時は、下の入力欄に、そのまま書いてください。</p>
          {/* 初めて使うフォルダの設定は、読んでから許可してもらう。それ以外は、長い計画でもボタンを見せておく */}
          <div className={looks.length > 0 ? 'actions' : 'actions stuck'}>
            <Button type="submit" tone="primary" disabled={action.busy}>
              {looks.length > 0
                ? 'このフォルダの使用を許可して進める'
                : adding
                  ? '計画に追加して進める'
                  : 'この計画で進める'}
            </Button>
            <span className="far" />
            <Button disabled={action.busy} onClick={() => void drop()}>
              {adding ? '追加しない' : '開始せずに中止'}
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
  const [dropping, setDropping] = useState(false);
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
          計画を再開
        </Button>
        <span className="far" />
        <Button disabled={action.busy} onClick={() => setDropping(true)}>
          計画を中止
        </Button>
      </div>
      {dropping ? (
        <ConfirmDialog
          title={`計画「${plan.goal}」を中止しますか？`}
          action="計画を中止"
          danger
          busy={action.busy}
          onClose={() => setDropping(false)}
          onYes={() => void run('dropPlan')}
        >
          <p>
            中止した計画は再開できません。ここまでの変更は残ります。始めていない手順は始まりません。途中の作業は、1つずつカードで確認します。
          </p>
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : null}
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

/** 状態ごとの数。「進行中 2・一時停止 1」。確認を待つ数は、すぐ横に出ている */
function Counts({ all }: { all: readonly Request[] }): ReactNode {
  const states = [...new Set(all.map((r) => r.state))].filter((s) => s !== 'you');
  return states.map((state) => (
    <StatusChip key={state} tone={REQUEST_TONE[state]}>
      {REQUEST_LABEL[state]} {all.filter((r) => r.state === state).length}
    </StatusChip>
  ));
}

/** 入力欄の上に、進行中の依頼と、すべてを止めるボタンを1行で出す。依頼ごとの様子は、右の一覧で見る */
export function RequestStrip({
  view,
  project,
  onOpen,
  onMore,
}: {
  view: View;
  project: ProjectView;
  onOpen: (task: string) => void;
  /** 右の一覧を開く。依頼を渡せば、そこへ移る */
  onMore: (job?: string) => void;
}): ReactNode {
  const action = useAction();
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
  const [only] = all;
  const planned = many ? undefined : only?.plan;
  const halted = all.filter((r) => r.plan !== undefined && isHalted(r.plan)).length;
  const resume = async (): Promise<void> => {
    await action.run('resumeAll', { project: project.id });
  };
  const stop = async (): Promise<void> => {
    await action.run('stopAll', { project: project.id });
  };
  return (
    <section
      className={`strip slim${!many && planned === undefined ? ' brief' : ''}`}
      aria-label="進行中の依頼"
    >
      <div className="row strip-foot">
        {many ? (
          <button
            type="button"
            className="link strip-open"
            title="依頼ごとの様子を、右の詳細に出す"
            onClick={() => onMore()}
          >
            進行中の依頼 {all.length}件
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        ) : null}
        {many ? <Counts all={all} /> : null}
        {planned === undefined ? null : (
          <button
            type="button"
            className="link strip-open"
            title="手順ごとの様子を、右の詳細に出す"
            onClick={() => onMore(planned.job)}
          >
            {only?.state === 'paused' ? <RequestChip state="paused" /> : null}
            <b>{only?.job.title}</b>
            <span className="mut">{countText(stepsOver(planned, view.tasks))}</span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        )}
        {many
          ? null
          : groups.map((g) => (
              <p key={g.name} className="row running">
                {planned !== undefined && g.name === '作業中' ? null : (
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
            ))}
        <span className="far" />
        {/* 1つだけなら、会話のカードから再開する */}
        {halted > 1 ? (
          <Button small disabled={action.busy} onClick={() => void resume()}>
            <Play size={12} aria-hidden="true" />
            すべて再開
          </Button>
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
