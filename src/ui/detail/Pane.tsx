// 画面の右。選んだ作業の様子、やり取り、変更。選んでいなければ、プロジェクトの全体。確認に答えるのは、中央の会話。
import { GitBranch, X } from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { isLive, isOpen, KIND_LABEL, PANE, paneWidth } from '../../shared/states.ts';
import type {
  Area,
  KiroPick,
  KiroUse,
  Place,
  ProjectView,
  StepTalk,
  TaskView,
  View,
} from '../../shared/types.ts';
import {
  Button,
  Care,
  clock,
  Fold,
  IconButton,
  PathText,
  PlaceTag,
  StatusChip,
  TaskChip,
} from '../common/parts.tsx';
import { changeAhead, NO_PICK, usageText } from '../../shared/models.ts';
import { Reply } from '../common/Reply.tsx';
import { DropTask } from '../common/DropTask.tsx';
import { ModelSection } from '../common/Models.tsx';
import { Changes } from './Changes.tsx';
import { ChatList, TaskChat } from './Chats.tsx';
import { FlowMap } from './FlowMap.tsx';
import { PlacePane } from './PlacePane.tsx';
import { SessionList } from './SessionList.tsx';
import { Talk } from './Talk.tsx';
import { Structure } from '../common/Structure.tsx';
import { PlanSteps, RequestChip } from '../chat/LeadCards.tsx';
import { isRunning } from '../../shared/requests.ts';
import { countText, stepsOver } from '../../shared/plan.ts';
import { flowGoing, flowShown } from '../../shared/flow-view.ts';
import {
  isOwn,
  MAIN,
  openRequests,
  placeName,
  requestRows,
  requestSpot,
  spots,
  turnOf,
  visible,
} from '../common/select.ts';
import type { Request, Selected } from '../common/select.ts';

/** Kiroが知らせた、実際に使ったモデル */
function Used({
  use,
  pick = NO_PICK,
  view,
  over = false,
}: {
  use: KiroUse;
  pick: KiroPick | undefined;
  view: View;
  /** もう続きのない作業 */
  over?: boolean;
}): ReactNode {
  const next = over ? null : changeAhead(use, pick, view.settings.pick, view.models);
  return (
    <>
      <p>
        <span className="mut">使ったモデル: </span>
        {usageText(use)}
      </p>
      {next === null ? null : <p className="mut">{next}</p>}
    </>
  );
}

/** 作業の内容と、使っているフォルダ */
function About({
  task,
  place,
  area,
}: {
  task: TaskView;
  place: Place | null;
  area: Area | null;
}): ReactNode {
  return (
    <Fold open={task.state === 'proposed'} title="作業の内容とワークスペース">
      <dl>
        <dt>内容</dt>
        <dd className="lines">{task.goal}</dd>
        <dt>完了の条件</dt>
        <dd className="lines">{task.done}</dd>
        <dt>種類</dt>
        <dd>{KIND_LABEL[task.kind]}</dd>
        <dt>ワークスペース</dt>
        <dd>
          <PathText>{place?.dir ?? task.look?.dir ?? ''}</PathText>
        </dd>
        {area?.mode === 'worktree' ? (
          <>
            <dt>作業用コピー</dt>
            <dd>
              <PathText>{area.dir}</PathText>
              {area.gone ? '（削除済み）' : ''}
            </dd>
            <dt>ブランチ</dt>
            <dd>
              <code>{area.branch}</code>
            </dd>
          </>
        ) : null}
      </dl>
    </Fold>
  );
}

function Drop({ task, area }: { task: TaskView; area: Area | null }): ReactNode {
  if (isLive(task.state) || task.checking || task.state === 'done') return null;
  return (
    <div className="actions end">
      <DropTask task={task} area={area} tone="danger" />
    </div>
  );
}

/** 答える場所は会話の中だけにする。ここからは、そのカードへ移る */
function Waiting({ children, onShow }: { children: ReactNode; onShow: () => void }): ReactNode {
  return (
    <p className="with-button waiting">
      <span>{children}</span>
      <Button small onClick={onShow}>
        カードを表示
      </Button>
    </p>
  );
}

const READS: ReadonlySet<TaskView['state']> = new Set([
  'proposed',
  'check',
  'agree',
  'ready',
  'done',
  'dropped',
]);
/** 会話は、今話しているか、返事を待っている作業で先に見せる。結果が出た後は、変更を先に見せる */
const talksFirst = (task: TaskView): boolean => !task.checking && !READS.has(task.state);

type Tab = 'talk' | 'flow' | 'info';
/** 段を選んでいない時の、会話の相手 */
const WHOLE = '';

const run = (now: boolean): string => (now ? '（実行中）' : '');

/** 会話の相手を選ぶ欄。ほかの作業へも、段へも、ここから移る */
function Partner({
  view,
  task,
  steps,
  step,
  onStep,
  onPick,
}: {
  view: View;
  task: TaskView;
  steps: readonly StepTalk[];
  step: string;
  onStep: (step: string) => void;
  onPick: (task: string) => void;
}): ReactNode {
  const others = view.tasks.filter(
    (t) => t.id !== task.id && !isOwn(t) && t.state !== 'proposed' && isOpen(t.state),
  );
  if (steps.length + others.length === 0) return null;
  return (
    <label className="send-to partner">
      会話の相手
      <select
        value={step === WHOLE ? task.id : `${task.id}:${step}`}
        onChange={(e) => {
          const [id = '', to = WHOLE] = e.target.value.split(/:(.*)/);
          if (id === task.id) onStep(to);
          else onPick(id);
        }}
      >
        {steps.length === 0 ? (
          <option value={task.id}>{task.title}</option>
        ) : (
          <optgroup label={task.title}>
            <option value={task.id}>作業の全体</option>
            {steps.map((s) => (
              <option key={s.id} value={`${task.id}:${s.id}`}>
                段「{s.title}」{run(s.state === 'running')}
              </option>
            ))}
          </optgroup>
        )}
        {others.length === 0 ? null : (
          <optgroup label="ほかのセッション">
            {others.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
                {run(isLive(t.state))}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

/** 会話に出せる段。動いている間はKiroから、終わった後は記録から */
function stepsOf(view: View, task: TaskView): StepTalk[] {
  const live = task.talk?.steps ?? [];
  const kept = (task.flow?.run?.steps ?? []).filter(
    (s) =>
      live.every((l) => l.id !== s.id) &&
      view.msgs.some((m) => m.task === task.id && m.step === s.id),
  );
  return [
    ...kept.map(({ id, title, state }) => ({ id, title, state, text: '', marks: [] })),
    ...live,
  ];
}

function TaskPane({
  view,
  project,
  task,
  top,
  onPick,
  onShow,
}: {
  view: View;
  project: ProjectView;
  task: TaskView;
  /** 見出し */
  top: ReactNode;
  onPick: (task: string) => void;
  onShow: (now: Selected, turn?: string) => void;
}): ReactNode {
  const flow = flowShown(task);
  // ワークフローの間は、段ごとの様子から見せる。会話へは、そこから入れる
  const [picked, setTab] = useState<Tab>(
    flowGoing(task) ? 'flow' : talksFirst(task) ? 'talk' : 'info',
  );
  const tab = picked === 'flow' && flow === null ? 'talk' : picked;
  const steps = stepsOf(view, task);
  const running = steps.find((s) => s.state === 'running')?.id ?? WHOLE;
  /** 選ぶまでは、動いている段を追いかける */
  const [chosen, setChosen] = useState<string | null>(null);
  const step = steps.find((s) => s.id === (chosen ?? running));
  const waits = turnOf(view, project.id, task.id);
  const area = view.areas.find((a) => a.id === task.area) ?? null;
  /** 一緒に止まっている計画 */
  const halted =
    task.state === 'stopped' && task.paused === true
      ? view.plans.find((p) => p.id === task.plan && p.state === 'paused')
      : undefined;
  const tabs: readonly [Tab, string][] = [
    ['talk', '会話'],
    ...(flow === null ? [] : [['flow', 'ワークフロー'] as [Tab, string]]),
    ['info', '変更と情報'],
  ];
  return (
    <div className={tab === 'talk' ? 'pane-talk' : 'pane-scroll'}>
      <div className="pane-head">
        {top}
        <p className="meta">
          <TaskChip task={task} />
          <PlaceTag>{placeName(task, view.places)}</PlaceTag>
          {area?.mode === 'worktree' && !area.gone ? (
            <span className="tag">
              <GitBranch size={16} aria-hidden="true" />
              {area.branch}
            </span>
          ) : null}
        </p>
        {waits === undefined ? null : (
          <Waiting onShow={() => onShow(task.id)}>
            {waits.calm === true
              ? 'マージを待っています。会話の中のカードで、完了にできます。'
              : '確認が必要です。会話の中のカードで回答します。'}
          </Waiting>
        )}
        {halted === undefined ? null : (
          <Waiting onShow={() => onShow(MAIN, halted.id)}>
            計画と一緒に止まっています。計画の続きから再開すると、この作業も進みます。
          </Waiting>
        )}
        <div className="row tabs">
          {tabs.map(([id, name]) => (
            <button
              key={id}
              type="button"
              className="tab"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              {name}
            </button>
          ))}
        </div>
        {tab === 'talk' ? (
          <Partner
            view={view}
            task={task}
            steps={steps}
            step={step?.id ?? WHOLE}
            onStep={setChosen}
            onPick={onPick}
          />
        ) : null}
        {tab === 'talk' && step !== undefined ? (
          <TaskChat task={task} step={step.id} />
        ) : (
          <TaskChat task={task} />
        )}
      </div>
      {tab === 'talk' ? (
        <Talk key={step?.id ?? WHOLE} view={view} task={task} step={step} />
      ) : tab === 'flow' && flow !== null ? (
        <FlowMap
          task={task}
          flow={flow}
          talks={new Set(steps.map((s) => s.id))}
          onTalk={(id) => {
            setChosen(id);
            setTab('talk');
          }}
        />
      ) : (
        <Info view={view} task={task} area={area} />
      )}
    </div>
  );
}

/** 作業の内容、変更、許可の履歴 */
function Info({ view, task, area }: { view: View; task: TaskView; area: Area | null }): ReactNode {
  const place = spots(view).find((p) => p.id === task.place) ?? null;
  const perms = view.perms.filter((p) => p.actor === task.id);
  const use = task.act?.use ?? task.used;
  return (
    <>
      {use === undefined && task.warn === '' ? null : (
        <div className="stack">
          {use === undefined ? null : (
            <Used use={use} pick={place?.pick} view={view} over={!isOpen(task.state)} />
          )}
          {task.warn === '' ? null : <Care>{task.warn}</Care>}
        </div>
      )}
      <About task={task} place={place} area={area} />
      {task.prep === null || task.prep.ok ? null : (
        <Fold open title="準備コマンドの出力">
          <pre>{task.prep.out}</pre>
        </Fold>
      )}
      {task.state === 'done' ? (
        <section className="stack" aria-label="結果">
          <h3>結果</h3>
          <Reply top={4}>{task.result === '' ? (task.report?.summary ?? '') : task.result}</Reply>
          {task.merged === '' ? null : <p className="mut">{task.merged}</p>}
        </section>
      ) : null}
      {task.check === null || task.checking || area?.gone === true ? null : (
        <section className="stack" aria-label="変更">
          <h3>変更</h3>
          <Changes task={task} area={area} />
        </section>
      )}
      {perms.length === 0 ? null : (
        <Fold title={`許可の履歴（${perms.length}件）`}>
          <ul className="plain rules">
            {perms.toReversed().map((p) => (
              <li key={p.id}>
                <span className="row">
                  <StatusChip tone={p.yes ? 'ok' : 'ng'}>{p.yes ? '許可' : '拒否'}</StatusChip>
                  <span className="mut">
                    {clock(p.at)} {p.by}
                  </span>
                </span>
                <code>{p.what}</code>
              </li>
            ))}
          </ul>
        </Fold>
      )}
      <Drop task={task} area={area} />
    </>
  );
}

/** メインセッションが、プロジェクトのフォルダに自分で書いた分。差分を見て、元に戻せる */
function OwnPane({ view, task }: { view: View; task: TaskView }): ReactNode {
  const area = view.areas.find((a) => a.id === task.area) ?? null;
  return (
    <section className="stack" aria-label="成果物">
      <p>メインセッションが、プロジェクトのフォルダで変更したファイルです。</p>
      <Changes task={task} area={area} />
      {area?.gone === true ? (
        <p className="mut">変更前のバックアップは削除済みのため、元に戻せません。</p>
      ) : null}
    </section>
  );
}

/** メインセッションの成果物。依頼ごとに1行 */
function OwnWork({
  tasks,
  onOpen,
}: {
  tasks: readonly TaskView[];
  onOpen: (task: string) => void;
}): ReactNode {
  if (tasks.length === 0) return null;
  return (
    <section className="stack" aria-label="メインセッションの成果物">
      <h3>メインセッションの成果物</h3>
      <ul className="plain">
        {tasks.toReversed().map((t) => {
          const files = (t.check?.files ?? []).filter((f) => !f.undone).map((f) => f.file);
          return (
            <li key={t.id}>
              <button
                type="button"
                className="item wide"
                aria-label={t.title}
                onClick={() => onOpen(t.id)}
              >
                <span className="one-line">{t.title}</span>
                <span className="mut one-line">
                  {files.length === 0 ? '元に戻しました' : files.join('、')}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 1つの依頼。計画があれば手順、なければ作業を並べる */
function RequestBox({
  view,
  request: { job, state, plan },
  tasks,
  onOpen,
}: {
  view: View;
  request: Request;
  tasks: readonly TaskView[];
  onOpen: (task: string) => void;
}): ReactNode {
  // 計画にない作業も、見落とさないように並べる
  const others = tasks.filter((t) => plan?.steps.every((s) => s.task !== t.id) !== false);
  return (
    <section
      className="stack request"
      id={requestSpot(job.id)}
      tabIndex={-1}
      aria-label={job.title}
    >
      <div className="row">
        <h4>{job.title}</h4>
        <RequestChip state={state} />
      </div>
      {plan === undefined ? null : (
        <>
          <p className="mut">{countText(stepsOver(plan, view.tasks))}</p>
          <PlanSteps plan={plan} places={spots(view)} tasks={view.tasks} onOpen={onOpen} />
        </>
      )}
      {others.length === 0 ? null : (
        <SessionList tasks={others} placeOf={(t) => placeName(t, view.places)} onOpen={onOpen} />
      )}
    </section>
  );
}

/** 依頼と作業。終わった依頼は、たたんでおく */
function Requests({
  view,
  project,
  onOpen,
}: {
  view: View;
  project: ProjectView;
  onOpen: (task: string) => void;
}): ReactNode {
  const tasks = view.tasks.filter((t) => visible(t) && !isOwn(t));
  const of = (id: string): TaskView[] => tasks.filter((t) => t.job === id);
  const open = openRequests(view, project);
  const over = requestRows(view, project)
    .filter((r) => !isRunning(r.state) && of(r.job.id).length > 0)
    .toReversed();
  const jobs = project.jobs ?? [];
  const direct = new Set(jobs.filter((j) => j.direct === true).map((j) => j.id));
  const known = new Set(jobs.map((j) => j.id));
  const rest = [
    { title: '直接追加したセッション', tasks: tasks.filter((t) => direct.has(t.job ?? '')) },
    { title: '以前の作業', tasks: tasks.filter((t) => !known.has(t.job ?? '')) },
  ].filter((g) => g.tasks.length > 0);
  const box = (r: Request): ReactNode => (
    <RequestBox key={r.job.id} view={view} request={r} tasks={of(r.job.id)} onOpen={onOpen} />
  );
  return (
    <section className="stack" aria-label="依頼と作業">
      <h3>依頼と作業</h3>
      {open.map(box)}
      {over.length === 0 ? null : (
        <Fold title={`終わった依頼 ${over.length}件`}>{over.map(box)}</Fold>
      )}
      {rest.map((g) => (
        <section key={g.title} className="stack request" aria-label={g.title}>
          <h4>{g.title}</h4>
          <SessionList tasks={g.tasks} placeOf={(t) => placeName(t, view.places)} onOpen={onOpen} />
        </section>
      ))}
      {open.length + over.length + rest.length === 0 ? (
        <p className="mut">まだありません。依頼を送信すると、作業がここに並びます。</p>
      ) : null}
    </section>
  );
}

/** 何も選んでいない時。依頼ごとの作業。構成の図は、依頼が始まったらたたむ */
function Overview({
  view,
  project,
  mapped,
  onOpen,
  onAddPlace,
}: {
  view: View;
  project: ProjectView;
  /** 構成の図を、頼まれて開いた回数 */
  mapped: number;
  onOpen: (picked: Selected) => void;
  onAddPlace: () => void;
}): ReactNode {
  const { agreement } = project;
  const places = view.places.filter((p) => p.project === project.id);
  const idle = !view.tasks.some(visible) && openRequests(view, project).length === 0;
  const use = view.main?.use ?? project.used;
  return (
    <>
      <Requests view={view} project={project} onOpen={onOpen} />
      <OwnWork tasks={view.tasks.filter((t) => isOwn(t) && visible(t))} onOpen={onOpen} />
      <ChatList view={view} project={project} onOpen={onOpen} />
      <Fold
        key={mapped}
        open={mapped > 0 || idle}
        title={
          <>
            <b>構成</b>{' '}
            <span className="mut">
              {places.length === 0 ? 'ワークスペースなし' : `ワークスペース ${places.length}つ`}
            </span>
          </>
        }
      >
        <Structure
          dir={project.dir}
          disk={project.disk}
          main={project.main}
          places={places}
          tasks={view.tasks}
          empty="ありません。なくても、メインセッションだけで依頼を進められます。追加するか、依頼に書いたフォルダを許可すると、ここに出ます。"
          onPick={onOpen}
          onAdd={onAddPlace}
        />
      </Fold>
      <ModelSection
        target={{
          name: 'メインセッション',
          project: project.id,
          place: null,
          pick: project.pick,
        }}
        models={view.models}
        standard={view.settings.pick}
      >
        {use === undefined ? null : <Used use={use} pick={project.pick} view={view} />}
      </ModelSection>
      {agreement === null ? null : (
        <section className="stack" aria-label="共通仕様">
          <h3>共通仕様</h3>
          <p>
            {agreement.placeName}: {agreement.files.join('、')}
          </p>
        </section>
      )}
    </>
  );
}

const at = (e: PointerEvent): number => paneWidth(document.documentElement.clientWidth - e.clientX);

/** 幅を変えるつまみ。引いても、左右の矢印キーでも動かせる */
function Resizer({
  width,
  onWidth,
  onKeep,
}: {
  width: number;
  onWidth: (width: number) => void;
  onKeep: (width: number) => void;
}): ReactNode {
  const onKeyDown = (e: KeyboardEvent): void => {
    const step = e.key === 'ArrowLeft' ? PANE.step : e.key === 'ArrowRight' ? -PANE.step : 0;
    if (step === 0) return;
    e.preventDefault();
    onKeep(paneWidth(width + step));
  };
  return (
    <div
      className="resizer"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- 操作できる仕切りは、hrでは表せない
      role="separator"
      aria-orientation="vertical"
      aria-label="詳細の幅"
      aria-valuenow={width}
      aria-valuemin={PANE.min}
      aria-valuemax={PANE.max}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 同じ理由
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onWidth(at(e));
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onKeep(at(e));
      }}
    />
  );
}

interface Props {
  view: View;
  project: ProjectView;
  now: Selected;
  /** 会話の中から開くたびに増える。作業の今の様子に合うほうを、改めて見せる */
  opened: number;
  mapped: number;
  width: number;
  onWidth: (width: number) => void;
  onKeep: (width: number) => void;
  onPick: (now: Selected) => void;
  /** 会話の中の、この作業のカードを見せる */
  onShow: (now: Selected, turn?: string) => void;
  onClose: () => void;
  onAddPlace: () => void;
  /** ワークスペースで、セッションを直接追加する */
  onSession: (place: string) => void;
  onSettings: () => void;
}

export function Pane({
  view,
  project,
  now,
  opened,
  mapped,
  width,
  onWidth,
  onKeep,
  onPick,
  onShow,
  onClose,
  onAddPlace,
  onSession,
  onSettings,
}: Props): ReactNode {
  const task = view.tasks.find((t) => t.id === now);
  const place = view.places.find((p) => p.id === now);
  const title = task?.title ?? place?.name;
  const job = project.jobs?.find((j) => j.id === task?.job);
  const top = (
    <header className="pane-top">
      <div>
        {title === undefined ? null : (
          <p className="trail">
            <button type="button" className="link" onClick={() => onPick(MAIN)}>
              {project.name}
            </button>
            {job === undefined || job.title === title ? null : (
              <span className="one-line">{job.title}</span>
            )}
          </p>
        )}
        <h2>{title ?? project.name}</h2>
      </div>
      <IconButton label="詳細を閉じる" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </IconButton>
    </header>
  );
  return (
    <aside className="pane" aria-label="詳細">
      <Resizer width={width} onWidth={onWidth} onKeep={onKeep} />
      {task !== undefined && !isOwn(task) ? (
        <TaskPane
          key={`${task.id}:${opened}`}
          view={view}
          project={project}
          task={task}
          top={top}
          onPick={onPick}
          onShow={onShow}
        />
      ) : (
        <div className="pane-scroll" key={now}>
          {top}
          {place !== undefined ? (
            <PlacePane
              project={project}
              place={place}
              models={view.models}
              standard={view.settings.pick}
              tasks={view.tasks.filter((t) => t.place === place.id && visible(t))}
              onOpen={onPick}
              onSession={() => onSession(place.id)}
              onSettings={onSettings}
            />
          ) : task === undefined ? (
            <Overview
              view={view}
              project={project}
              mapped={mapped}
              onOpen={onPick}
              onAddPlace={onAddPlace}
            />
          ) : (
            <OwnPane key={task.id} view={view} task={task} />
          )}
        </div>
      )}
    </aside>
  );
}
