// 画面の中央。開いている作業の、今することと、くわしい内容。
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
import { Alert, Button, Care, clock, ConfirmDialog, duration, TaskChip } from './parts.tsx';
import { PermitCard } from './PermitCard.tsx';
import { Changes, ResultCard } from './ResultCard.tsx';
import { StartCard } from './StartCard.tsx';
import { MAIN, mainNeeds } from './select.ts';
import type { Selected } from './select.ts';
import { placeName } from './TaskList.tsx';

const QUIET_LIMIT = 120;
const TOOL: Record<string, string> = {
  completed: '済み',
  failed: '断ったか失敗',
  in_progress: '実行中',
};

function Quiet({ actor }: { actor: ActorView | null }): ReactNode {
  if (actor === null || actor.quiet < QUIET_LIMIT) return null;
  return (
    <Care>{duration(actor.quiet * 1000)}、動きがありません。止まっているかもしれません。</Care>
  );
}

/** 動いている作業の様子 */
export function Progress({ task, onDone }: { task: TaskView; onDone: () => void }): ReactNode {
  const action = useAction();
  const { act } = task;
  const stop = async (): Promise<void> => {
    if ((await action.run('stop', { id: task.id })) !== null) onDone();
  };
  const now = task.checking
    ? '管理役が、変更とテストを調べています。'
    : task.state === 'preparing'
      ? '作業のフォルダを用意し、Kiroを起動しています。'
      : 'Kiroが作業しています。';
  const live = withoutBlock(act?.live ?? '');
  return (
    <div className="stack">
      <p>{now}</p>
      <Quiet actor={act} />
      {act?.flow === true ? (
        <Care>Kiroがワークフローを始めました。この道具では扱えないため、停止を勧めます。</Care>
      ) : null}
      {act === null || act.tools.length === 0 ? null : (
        <ul className="plain tools" aria-label="Kiroの操作">
          {act.tools.slice(-6).map((t) => (
            <li key={t.id}>
              <span className="mut">{TOOL[t.status] ?? '待ち'}</span>
              <code>{t.title}</code>
            </li>
          ))}
        </ul>
      )}
      {live === '' ? null : <p className="lines box">{live}</p>}
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button disabled={action.busy} onClick={() => void stop()}>
          停止する
        </Button>
      </div>
    </div>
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
    <section className="stack details" aria-label="くわしい内容">
      <details>
        <summary>頼んだ内容と場所</summary>
        <dl>
          <dt>すること</dt>
          <dd className="lines">{task.goal}</dd>
          <dt>完了の条件</dt>
          <dd className="lines">{task.done}</dd>
          <dt>種類</dt>
          <dd>{KIND_LABEL[task.kind]}</dd>
          <dt>場所</dt>
          <dd>
            <code>{place?.dir}</code>
          </dd>
          {area?.mode === 'worktree' ? (
            <>
              <dt>作業用の写し</dt>
              <dd>
                <code>{area.dir}</code>
                {area.gone ? '（片付けました）' : ''}
              </dd>
              <dt>ブランチ</dt>
              <dd>
                <code>{area.branch}</code>
              </dd>
            </>
          ) : null}
        </dl>
      </details>
      {task.prep === null || task.prep.ok ? null : (
        <details open>
          <summary>準備のコマンドの出力</summary>
          <pre>{task.prep.out}</pre>
        </details>
      )}
      {talk.length === 0 ? null : (
        <details open={task.state === 'unread'}>
          <summary>やり取りの原文（{talk.length}件）</summary>
          {talk.map((m) => (
            <div key={m.id}>
              <p className="mut">
                {clock(m.at)} {m.who === task.id ? '作業から' : '管理役から'}
              </p>
              <pre>{m.text}</pre>
            </div>
          ))}
        </details>
      )}
      {canDrop ? (
        <div className="actions end">
          <Button tone="danger" onClick={() => setDropping(true)}>
            この作業を取り下げる
          </Button>
        </div>
      ) : null}
      {dropping ? (
        <ConfirmDialog
          title={`「${task.title}」を取り下げますか？`}
          action="取り下げる"
          danger
          busy={action.busy}
          onClose={() => setDropping(false)}
          onYes={() => void drop()}
        >
          <p>
            Kiroを止めます。変更は消えず、
            {area?.mode === 'plain'
              ? '元のフォルダに残ります。戻したい時は、先に「変更を元に戻す」を使ってください。'
              : '作業用の写しとブランチに残ります。'}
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
      return <StartCard key={task.id} {...shared} place={place} />;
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
  headingRef,
}: Omit<Props, 'now'> & { task: TaskView }): ReactNode {
  const place = view.places.find((p) => p.id === task.place) ?? null;
  const area = view.areas.find((a) => a.id === task.area) ?? null;
  const asks = view.asks.filter((a) => a.actor === task.id);
  const paused = ['question', 'blocked', 'unread', 'stopped'].includes(task.state);
  const busy = isLive(task.state) || task.checking;
  return (
    <>
      <header className="stage-top">
        <p className="mut">
          {project.name} › {placeName(task, view.places)}
        </p>
        <p className="title">
          <b>{task.title}</b> {busy || task.state === 'done' ? <TaskChip task={task} /> : null}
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

function MainStage({ view, project, onDone, headingRef }: Omit<Props, 'now'>): ReactNode {
  const asks = view.asks.filter((a) => a.actor === `main-${project.id}`);
  const card = { project, onDone };
  const busy = project.live + (project.main === 'running' ? 1 : 0);
  const start = view.msgs.length === 0;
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
      {mainNeeds(project, view) ? null : (
        <section className="stack calm">
          <h2 tabIndex={-1} ref={headingRef}>
            {start
              ? 'メインに、頼みたいことを伝えてください'
              : 'いま、あなたの番のものはありません'}
          </h2>
          <p>
            {start
              ? '右の会話に書くと、メインが作業に分ける案を作ります。始める前に、必ずここで確かめられます。'
              : busy > 0
                ? `${busy}つ動いています。あなたの番になると、ここに出ます。`
                : 'メインに伝えると、次の作業の案を作ります。'}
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
