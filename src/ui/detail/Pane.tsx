// 画面の右。選んだ作業の様子、やり取り、変更。選んでいなければ、プロジェクトの全体。確認に答えるのは、中央の会話。
import {
  Check,
  CircleSlash,
  GitBranch,
  Hourglass,
  LoaderCircle,
  SendHorizontal,
  Square,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { isLive, isOpen, KIND_LABEL, PANE, paneWidth } from '../../shared/states.ts';
import type {
  ActorView,
  Area,
  KiroPick,
  KiroUse,
  Message,
  Place,
  ProjectView,
  TaskView,
  View,
} from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { withoutBlock } from '../chat/Chat.tsx';
import {
  Alert,
  Button,
  Care,
  clock,
  ConfirmDialog,
  duration,
  Field,
  Fold,
  IconButton,
  PathText,
  PlaceTag,
  StatusChip,
  TaskChip,
} from '../common/parts.tsx';
import { isQuiet, quietNote } from '../../shared/quiet.ts';
import { withoutHalf } from '../../shared/replies.ts';
import { changeAhead, NO_PICK, usageText } from '../../shared/models.ts';
import { Reply } from '../common/Reply.tsx';
import { ModelSection } from '../common/Models.tsx';
import { Changes } from './Changes.tsx';
import { FlowSteps } from './FlowSteps.tsx';
import { PlacePane } from './PlacePane.tsx';
import { SessionList } from './SessionList.tsx';
import { Structure } from '../common/Structure.tsx';
import { PlanSteps, RequestChip } from '../chat/LeadCards.tsx';
import { isRunning } from '../../shared/requests.ts';
import { countSteps, stepMark } from '../../shared/plan.ts';
import {
  isOwn,
  MAIN,
  openRequests,
  placeName,
  requestRows,
  spots,
  turnOf,
  visible,
} from '../common/select.ts';
import type { Request, Selected } from '../common/select.ts';

const TOOL = {
  completed: { text: '完了', icon: Check },
  failed: { text: '拒否または失敗', icon: CircleSlash },
  in_progress: { text: '実行中', icon: LoaderCircle },
  pending: { text: '待機中', icon: Hourglass },
} as const;
const toolState = (s: string): (typeof TOOL)[keyof typeof TOOL] =>
  s === 'completed' || s === 'failed' || s === 'in_progress' ? TOOL[s] : TOOL.pending;

function Quiet({ actor }: { actor: ActorView | null }): ReactNode {
  if (!isQuiet(actor)) return null;
  return (
    <Care>
      {duration(actor.quiet * 1000)}
      、Kiroから応答がありません。{actor.stage === undefined ? null : quietNote(actor)}
      続くようなら、停止してから再開してください。モデルは、ワークスペースの「モデルとエフォート」で変えられます。
    </Care>
  );
}

/** 動いている作業の様子 */
function Progress({ task }: { task: TaskView }): ReactNode {
  const action = useAction();
  const { act } = task;
  const stop = async (): Promise<void> => {
    await action.run('stop', { id: task.id });
  };
  const now = task.asking
    ? 'Kiroの操作'
    : task.checking
      ? 'このアプリが、変更とテスト結果を検査しています。'
      : task.state === 'preparing'
        ? '作業フォルダを準備し、Kiroを起動しています。'
        : 'Kiroが作業を実行しています。';
  const live = withoutHalf(withoutBlock(act?.live ?? ''));
  return (
    <section className="stack progress" aria-label="作業の様子">
      <div className="with-button">
        <h2>{now}</h2>
        <Button small disabled={action.busy} onClick={() => void stop()}>
          <Square size={12} aria-hidden="true" />
          停止
        </Button>
      </div>
      <Quiet actor={act} />
      {act === null || act.tools.length === 0 ? null : (
        <ul className="plain tools" aria-label="Kiroの操作">
          {act.tools.slice(-6).map((t) => {
            const { text, icon: Icon } = toolState(t.status);
            return (
              <li key={t.id} className={t.status}>
                <Icon size={16} aria-hidden="true" />
                <code>{t.title}</code>
                <span className={t.status === 'completed' ? 'sr' : 'mut'}>{text}</span>
              </li>
            );
          })}
        </ul>
      )}
      {live === '' ? null : (
        <div className="box">
          <Reply top={3}>{live}</Reply>
        </div>
      )}
      <Alert>{action.error}</Alert>
    </section>
  );
}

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

/** やり取りの1つ。このアプリが送った文は決まり書きが長いので、たたんでおく */
function Said({ m, task }: { m: Message; task: TaskView }): ReactNode {
  if (m.who !== task.id) {
    return (
      <li className="event">
        <div>
          <Fold title="Kiroへ送信した指示">
            <pre>{m.text}</pre>
          </Fold>
        </div>
        <time dateTime={m.at}>{clock(m.at)}</time>
      </li>
    );
  }
  const body = withoutBlock(m.text);
  return (
    <li className="said">
      <span className="sr">Kiro: </span>
      {body === '' ? null : <Reply top={4}>{body}</Reply>}
      {body === m.text.trim() ? null : (
        <Fold open={task.state === 'unread'} title="報告を含む全文">
          <pre>{m.text}</pre>
        </Fold>
      )}
      <time dateTime={m.at}>{clock(m.at)}</time>
    </li>
  );
}

/** このセッションへ直接書く欄 */
function Direct({ task }: { task: TaskView }): ReactNode {
  const action = useAction();
  const [text, setText] = useDraft(`tell:${task.id}`);
  const queued = task.queued ?? [];
  const send = async (): Promise<void> => {
    if (action.busy || task.checking || text.trim() === '') return;
    if ((await action.run('tell', { id: task.id, text })) !== null) setText('');
  };
  if (task.state === 'proposed') return null;
  if (!isOpen(task.state)) {
    return (
      <p className="mut">
        このセッションは終わっています。続きは、メインセッションに依頼するか、新しいセッションを追加してください。
      </p>
    );
  }
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {queued.length === 0 ? null : (
        <ul className="plain" aria-label="送信待ちの指示">
          {queued.map((q, i) => (
            <li key={i} className="mut">
              送信待ち: {q}
            </li>
          ))}
        </ul>
      )}
      <Field
        label="このセッションに直接送信"
        rows={2}
        value={text}
        onChange={setText}
        onSend={() => void send()}
        hint={
          task.checking
            ? '検査が終わると送信できます。'
            : isLive(task.state)
              ? '実行中のため、今の応答が終わった後に渡します。'
              : '送信すると、このセッションが続きを始めます。'
        }
        error={action.error ?? undefined}
      />
      <div className="actions end">
        <Button type="submit" disabled={action.busy || task.checking || text.trim() === ''}>
          <SendHorizontal size={16} aria-hidden="true" />
          送信
        </Button>
      </div>
    </form>
  );
}

function Drop({ task, area }: { task: TaskView; area: Area | null }): ReactNode {
  const action = useAction();
  const [dropping, setDropping] = useState(false);
  if (isLive(task.state) || task.checking || task.state === 'done') return null;
  const drop = async (): Promise<void> => {
    if ((await action.run('dropTask', { id: task.id })) !== null) setDropping(false);
  };
  return (
    <>
      <div className="actions end">
        <Button tone="danger" onClick={() => setDropping(true)}>
          この作業を中止
        </Button>
      </div>
      {dropping ? (
        <ConfirmDialog
          title={`「${task.title}」を中止しますか？`}
          action="作業を中止"
          danger
          busy={action.busy}
          onClose={() => setDropping(false)}
          onYes={() => void drop()}
        >
          <p>
            中止した作業は再開できません。
            {area === null
              ? 'まだ何も変更していません。'
              : `変更は削除されず、${
                  area.mode === 'plain'
                    ? '元のフォルダに残ります。元に戻す時は、中止する前に「変更を元に戻す」を使ってください。'
                    : '作業用コピーとブランチに残ります。'
                }`}
          </p>
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** 答える場所は会話の中だけにする。ここからは、そのカードへ移る */
function Waiting({ onShow }: { onShow: () => void }): ReactNode {
  return (
    <p className="with-button waiting">
      <span>確認が必要です。会話の中のカードで回答します。</span>
      <Button small onClick={onShow}>
        カードを表示
      </Button>
    </p>
  );
}

function TaskPane({
  view,
  project,
  task,
  onShow,
}: {
  view: View;
  project: ProjectView;
  task: TaskView;
  onShow: () => void;
}): ReactNode {
  const place = spots(view).find((p) => p.id === task.place) ?? null;
  const area = view.areas.find((a) => a.id === task.area) ?? null;
  const talk = view.msgs.filter((m) => m.who === task.id || m.to === task.id);
  const perms = view.perms.filter((p) => p.actor === task.id);
  const live = isLive(task.state) || task.checking;
  const use = task.act?.use ?? task.used;
  return (
    <>
      <div className="stack">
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
        {turnOf(view, project.id, task.id) === undefined ? null : <Waiting onShow={onShow} />}
        {use === undefined ? null : (
          <Used use={use} pick={place?.pick} view={view} over={!isOpen(task.state)} />
        )}
        {task.warn === '' ? null : <Care>{task.warn}</Care>}
      </div>
      {live ? <Progress task={task} /> : null}
      {task.flow?.run ? <FlowSteps run={task.flow.run} uses={task.act?.stepUses ?? []} /> : null}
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
      <section className="stack" aria-label="Kiroとのやり取り">
        <h3>Kiroとのやり取り</h3>
        {talk.length === 0 ? <p className="mut">まだありません。</p> : null}
        <ol className="plain exchange">
          {talk.map((m) => (
            <Said key={m.id} m={m} task={task} />
          ))}
        </ol>
        <Direct key={task.id} task={task} />
      </section>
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
    <section className="stack request" aria-label={job.title}>
      <div className="row">
        <h4>{job.title}</h4>
        <RequestChip state={state} />
      </div>
      {plan === undefined ? null : (
        <>
          <p className="mut">
            {countSteps(plan.steps.map((s) => stepMark(s, view.tasks)))}。続けて動いた回数は、
            {plan.max}回のうち{plan.used}回です。
          </p>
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

/** 何も選んでいない時。プロジェクトの構成の図と、依頼ごとの作業 */
function Overview({
  view,
  project,
  onOpen,
  onAddPlace,
}: {
  view: View;
  project: ProjectView;
  onOpen: (picked: Selected) => void;
  onAddPlace: () => void;
}): ReactNode {
  const { agreement } = project;
  const use = view.main?.use ?? project.used;
  return (
    <>
      <Requests view={view} project={project} onOpen={onOpen} />
      <OwnWork tasks={view.tasks.filter((t) => isOwn(t) && visible(t))} onOpen={onOpen} />
      <Structure
        dir={project.dir}
        disk={project.disk}
        main={project.main}
        places={view.places}
        tasks={view.tasks}
        empty="ありません。なくても、メインセッションだけで依頼を進められます。追加するか、依頼に書いたフォルダを許可すると、ここに出ます。"
        onPick={onOpen}
        onAdd={onAddPlace}
      />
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
  width: number;
  onWidth: (width: number) => void;
  onKeep: (width: number) => void;
  onPick: (now: Selected) => void;
  /** 会話の中の、この作業のカードを見せる */
  onShow: (now: Selected) => void;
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
  return (
    <aside className="pane" aria-label="詳細">
      <Resizer width={width} onWidth={onWidth} onKeep={onKeep} />
      <div className="pane-scroll" key={now}>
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
            <h2>{title ?? `${project.name}の構成`}</h2>
          </div>
          <IconButton label="詳細を閉じる" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        </header>
        {place !== undefined ? (
          <PlacePane
            place={place}
            models={view.models}
            standard={view.settings.pick}
            tasks={view.tasks.filter((t) => t.place === place.id && visible(t))}
            onOpen={onPick}
            onSession={() => onSession(place.id)}
            onSettings={onSettings}
          />
        ) : task === undefined ? (
          <Overview view={view} project={project} onOpen={onPick} onAddPlace={onAddPlace} />
        ) : isOwn(task) ? (
          <OwnPane key={task.id} view={view} task={task} />
        ) : (
          <TaskPane
            key={task.id}
            view={view}
            project={project}
            task={task}
            onShow={() => onShow(task.id)}
          />
        )}
      </div>
    </aside>
  );
}
