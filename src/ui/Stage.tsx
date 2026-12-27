// 画面の中央。開いている作業の、今することと、くわしい内容。
import {
  Check,
  ChevronRight,
  CircleSlash,
  GitBranch,
  Hourglass,
  LoaderCircle,
  Square,
} from 'lucide-react';
import { useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { isLive, KIND_LABEL } from '../shared/states.ts';
import type { ActorView, Area, Place, ProjectView, TaskView, View } from '../shared/types.ts';
import {
  FinishCard,
  MainQuestionCard,
  MainStoppedCard,
  ReplyCard,
  StoppedCard,
} from './AnswerCards.tsx';
import { useAction } from './client.ts';
import { withoutBlock } from './Conversation.tsx';
import {
  Alert,
  Button,
  Care,
  clock,
  ConfirmDialog,
  duration,
  Fold,
  PathText,
  PlaceTag,
  TaskChip,
} from './parts.tsx';
import { PermitCard } from './PermitCard.tsx';
import { Changes, ResultCard } from './ResultCard.tsx';
import { StartCard } from './StartCard.tsx';
import { MAIN, mainNeeds, placeName } from './select.ts';
import type { Selected } from './select.ts';

const QUIET_LIMIT = 120;
const TOOL = {
  completed: { text: '完了', icon: Check },
  failed: { text: '拒否または失敗', icon: CircleSlash },
  in_progress: { text: '実行中', icon: LoaderCircle },
  pending: { text: '待機中', icon: Hourglass },
} as const;
const toolState = (s: string): (typeof TOOL)[keyof typeof TOOL] =>
  s === 'completed' || s === 'failed' || s === 'in_progress' ? TOOL[s] : TOOL.pending;

function Quiet({ actor }: { actor: ActorView | null }): ReactNode {
  if (actor === null || actor.quiet < QUIET_LIMIT) return null;
  return (
    <Care>
      {duration(actor.quiet * 1000)}
      、Kiroから応答がありません。続くようなら、停止してから再開してください。
    </Care>
  );
}

/** 動いている作業の様子 */
export function Progress({ task, onDone }: { task: TaskView; onDone: () => void }): ReactNode {
  const action = useAction();
  const { act } = task;
  const stop = async (): Promise<void> => {
    if ((await action.run('stop', { id: task.id })) !== null) onDone();
  };
  const now = task.asking
    ? 'Kiroの操作'
    : task.checking
      ? 'このアプリが、変更とテスト結果を検査しています。'
      : task.state === 'preparing'
        ? '作業フォルダを準備し、Kiroを起動しています。'
        : 'Kiroが作業を実行しています。';
  const live = withoutBlock(act?.live ?? '');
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
      {act?.flow === true ? (
        <Care>
          Kiroがワークフローを開始しました。このアプリはワークフローに対応していないため、停止してください。
        </Care>
      ) : null}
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
      {live === '' ? null : <p className="lines box">{live}</p>}
      <Alert>{action.error}</Alert>
    </section>
  );
}

function Details({
  task,
  view,
  place,
  area,
  onDone,
}: {
  task: TaskView;
  view: View;
  place: Place | null;
  area: Area | null;
  onDone: () => void;
}): ReactNode {
  const action = useAction();
  const [dropping, setDropping] = useState(false);
  const talk = view.msgs.filter((m) => m.who === task.id || m.to === task.id);
  const canDrop = !isLive(task.state) && !task.checking && task.state !== 'done';
  const drop = async (): Promise<void> => {
    if ((await action.run('dropTask', { id: task.id })) !== null) {
      setDropping(false);
      onDone();
    }
  };
  return (
    <section className="stack details" aria-label="詳細">
      <Fold title="作業の内容とワークスペース">
        <dl>
          <dt>内容</dt>
          <dd className="lines">{task.goal}</dd>
          <dt>完了の条件</dt>
          <dd className="lines">{task.done}</dd>
          <dt>種類</dt>
          <dd>{KIND_LABEL[task.kind]}</dd>
          <dt>ワークスペース</dt>
          <dd>
            <PathText>{place?.dir ?? ''}</PathText>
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
      {task.prep === null || task.prep.ok ? null : (
        <Fold open title="準備コマンドの出力">
          <pre>{task.prep.out}</pre>
        </Fold>
      )}
      {talk.length === 0 ? null : (
        <Fold open={task.state === 'unread'} title={`Kiroとのやり取り（全文、${talk.length}件）`}>
          {talk.map((m) => (
            <div key={m.id}>
              <p className="mut">
                {clock(m.at)} {m.who === task.id ? 'Kiroから' : 'このアプリからKiroへ'}
              </p>
              <pre>{m.text}</pre>
            </div>
          ))}
        </Fold>
      )}
      {canDrop ? (
        <div className="actions end">
          <Button tone="danger" onClick={() => setDropping(true)}>
            この作業を中止
          </Button>
        </div>
      ) : null}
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
            中止した作業は再開できません。変更は削除されず、
            {area?.mode === 'plain'
              ? '元のフォルダに残ります。元に戻す時は、中止する前に「変更を元に戻す」を使ってください。'
              : '作業用コピーとブランチに残ります。'}
          </p>
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

interface Props {
  view: View;
  project: ProjectView;
  now: Selected;
  /** 答え終わった時 */
  onDone: () => void;
  /** プロジェクトのいちばん上へ戻る */
  onMain?: () => void;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}

function TaskCard({
  view,
  project,
  task,
  place,
  area,
  onDone,
  headingRef,
}: Omit<Props, 'now'> & { task: TaskView; place: Place | null; area: Area | null }): ReactNode {
  const name = placeName(task, view.places);
  const shared = { task, onDone, headingRef };
  switch (task.state) {
    case 'proposed':
      return <StartCard key={task.id} {...shared} place={place} auto={project.auto} />;
    case 'question':
      return <ReplyCard {...shared} place={name} thinking={project.main === 'running'} />;
    case 'blocked':
    case 'unread':
      return <ReplyCard {...shared} place={name} />;
    case 'stopped':
      return <StoppedCard {...shared} place={name} plain={area?.mode === 'plain'} />;
    case 'agree':
    case 'check':
    case 'ready':
      return (
        <>
          {task.proposal === null ? null : (
            <ReplyCard task={{ ...task, state: 'running' }} place={name} onDone={onDone} />
          )}
          <ResultCard {...shared} place={place} area={area} />
        </>
      );
    case 'preparing':
    case 'running':
    case 'done':
    case 'dropped':
      return null;
  }
}

function TaskStage({
  view,
  project,
  task,
  onDone,
  onMain,
  headingRef,
}: Omit<Props, 'now'> & { task: TaskView }): ReactNode {
  const place = view.places.find((p) => p.id === task.place) ?? null;
  const area = view.areas.find((a) => a.id === task.area) ?? null;
  const asks = view.asks.filter((a) => a.actor === task.id);
  const job = project.jobs?.find((j) => j.id === task.job);
  const paused = ['question', 'blocked', 'unread', 'stopped'].includes(task.state);
  const busy = isLive(task.state) || task.checking;
  return (
    <>
      <header className="stage-top">
        <p className="trail">
          <button type="button" className="link" onClick={onMain}>
            {project.name}
          </button>
          {job === undefined ? null : (
            <>
              <ChevronRight size={16} aria-hidden="true" />
              <span>{job.title}</span>
            </>
          )}
        </p>
        <h1>{task.title}</h1>
        <p className="meta">
          <PlaceTag>{placeName(task, view.places)}</PlaceTag>
          {area?.mode === 'worktree' && !area.gone ? (
            <span className="tag">
              <GitBranch size={16} aria-hidden="true" />
              {area.branch}
            </span>
          ) : null}
          {(busy && !task.asking) || task.state === 'done' ? <TaskChip task={task} /> : null}
        </p>
      </header>
      {task.warn === '' ? null : <Care>{task.warn}</Care>}
      {asks.map((a, i) => (
        <PermitCard
          key={a.id}
          ask={a}
          place={area?.cwd ?? place?.dir ?? ''}
          onDone={onDone}
          headingRef={i === 0 ? headingRef : undefined}
        />
      ))}
      {task.checking ? null : (
        <TaskCard
          view={view}
          project={project}
          task={task}
          place={place}
          area={area}
          onDone={onDone}
          headingRef={asks.length === 0 ? headingRef : undefined}
        />
      )}
      {busy ? <Progress task={task} onDone={onDone} /> : null}
      {paused && !task.checking ? <Changes task={task} area={area} /> : null}
      {task.state === 'done' ? (
        <section className="stack" aria-label="結果">
          <h2 tabIndex={-1} ref={headingRef}>
            結果
          </h2>
          <p className="lines">{task.result === '' ? task.report?.summary : task.result}</p>
          {task.merged === '' ? null : <p className="mut">{task.merged}</p>}
          {area?.gone === true ? null : <Changes task={task} area={area} />}
        </section>
      ) : null}
      {task.state === 'proposed' ? null : (
        <Details task={task} view={view} place={place} area={area} onDone={onDone} />
      )}
    </>
  );
}

function MainStage({
  view,
  project,
  onDone,
  headingRef,
}: Omit<Props, 'now' | 'onMain'>): ReactNode {
  const asks = view.asks.filter((a) => a.actor === `main-${project.id}`);
  const card = { project, onDone };
  const busy = project.live + (project.main === 'running' ? 1 : 0);
  const start = !view.msgs.some((m) => m.who === 'user');
  return (
    <>
      {asks.map((a) => (
        <PermitCard
          key={a.id}
          ask={a}
          place={project.dir}
          onDone={onDone}
          headingRef={headingRef}
        />
      ))}
      {project.main === 'stopped' ? <MainStoppedCard {...card} headingRef={headingRef} /> : null}
      {project.question === null ? null : (
        <MainQuestionCard key={project.question.text} {...card} headingRef={headingRef} />
      )}
      {project.finish === null ? null : <FinishCard {...card} headingRef={headingRef} />}
      {mainNeeds(project, view) ? null : start ? (
        <section className="stack calm">
          <h2 tabIndex={-1} ref={headingRef}>
            依頼を入力してください
          </h2>
          <ol className="steps">
            <li>
              <h3>依頼を送信する</h3>
              <p>
                「メインセッション」の入力欄に、してほしいことと、使うフォルダのパスを書いて送信します。
              </p>
            </li>
            <li>
              <h3>作業を確認して開始する</h3>
              <p>
                メインセッションが提案した作業が、ここに表示されます。開始するまで何も変更しません。
              </p>
            </li>
            <li>
              <h3>許可と結果を確認する</h3>
              <p>コマンドの許可、質問、変更の結果も、ここに表示されます。</p>
            </li>
          </ol>
        </section>
      ) : (
        <section className="stack calm">
          <h2 tabIndex={-1} ref={headingRef}>
            確認が必要なものはありません
          </h2>
          <p>
            {busy > 0
              ? `${busy}つ実行中です。確認が必要になると、ここに表示されます。`
              : '次の依頼は、「メインセッション」の入力欄から送信できます。'}
          </p>
        </section>
      )}
    </>
  );
}

export function Stage({ now, ...rest }: Props): ReactNode {
  const task = rest.view.tasks.find((t) => t.id === now);
  return now === MAIN || task === undefined ? (
    <MainStage {...rest} />
  ) : (
    <TaskStage key={task.id} {...rest} task={task} />
  );
}
