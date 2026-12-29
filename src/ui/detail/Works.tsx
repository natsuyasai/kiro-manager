// 右の一覧。依頼と作業の進み具合を、確認が必要、進行中、マージ待ち、完了に分けて並べる。
import { ChevronRight, Play, Square } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import { countText, STEP_LABEL } from '../../shared/plan.ts';
import { outcomes, pressing } from '../../shared/requests.ts';
import { isLive } from '../../shared/states.ts';
import type { ProjectView, RequestState, TaskView, View } from '../../shared/types.ts';
import { RequestChip } from '../chat/LeadCards.tsx';
import { useAction } from '../common/client.ts';
import { FlowNote } from '../common/Flow.tsx';
import { StateIcon } from '../common/icons.tsx';
import {
  Alert,
  Button,
  day,
  Fold,
  PlaceTag,
  roughly,
  StatusChip,
  TaskChip,
  useNow,
} from '../common/parts.tsx';
import { isOwn, MAIN, placeName, requestSpot, spots } from '../common/select.ts';
import type { Selected } from '../common/select.ts';
import {
  factsOf,
  GROUP_LABEL,
  grouped,
  progressOf,
  single,
  sought,
  WORK_GROUPS,
} from '../common/works.ts';
import type { Work, WorkGroup } from '../common/works.ts';

export interface WorkActions {
  onOpen: (task: string) => void;
  /** 会話の中の、確認のカードを見せる */
  onShow: (now: Selected, turn?: string) => void;
}

/** 手順の数だけ区切った輪。終わった分を塗る。数は、隣に文字でも出す */
function Ring({ all, over }: { all: number; over: number }): ReactNode {
  const gap = all > 1 ? 0.16 : 0;
  const cut = `${1 - gap} ${gap}`;
  return (
    <svg className="ring" viewBox="0 0 20 20" width={20} height={20} aria-hidden="true">
      <circle cx={10} cy={10} r={8} pathLength={all} strokeDasharray={cut} />
      {over === 0 ? null : (
        <circle
          className="over"
          cx={10}
          cy={10}
          r={8}
          pathLength={all}
          strokeDasharray={`${`${cut} `.repeat(over)}0 ${all}`}
        />
      )}
    </svg>
  );
}

const MARK = {
  you: 'you',
  paused: 'ng',
  run: 'run',
  wait: 'end',
  merge: 'done',
  done: 'done',
  talk: 'end',
} as const satisfies Record<RequestState, string>;

/** 今の状態になってからの長さ。終わったものは、終わった日時 */
function When({ at, over }: { at: string; over: boolean }): ReactNode {
  if (at === '') return null;
  return (
    <time className="mut when" dateTime={at} title={day(at)}>
      {over ? day(at) : <Ago at={at} />}
    </time>
  );
}
function Ago({ at }: { at: string }): ReactNode {
  const now = useNow();
  return `${roughly(now - Date.parse(at))}前`;
}

const ownFiles = (t: TaskView): string => {
  const files = (t.check?.files ?? []).filter((f) => !f.undone).map((f) => f.file);
  return files.length === 0 ? '元に戻しました' : files.join('、');
};

/** 作業1つ。押すと、その会話と変更が開く */
export function TaskLine({
  view,
  task,
  step = false,
  onOpen,
}: {
  view: View;
  task: TaskView;
  /** 計画の手順として並べている */
  step?: boolean;
  onOpen: (task: string) => void;
}): ReactNode {
  const own = isOwn(task);
  const facts = factsOf([task]);
  return (
    <button
      type="button"
      className="item work"
      data-work={task.id}
      aria-label={own ? task.title : undefined}
      onClick={() => onOpen(task.id)}
    >
      <span className="work-top">
        <span className="work-name">{task.title}</span>
        <When at={task.since} over={task.state === 'done'} />
      </span>
      {own ? (
        <span className="mut one-line">メインセッションの成果物: {ownFiles(task)}</span>
      ) : (
        <span className="row">
          <span data-step={step ? '' : undefined}>
            <TaskChip task={task} />
          </span>
          <PlaceTag>{placeName(task, view.places)}</PlaceTag>
          {facts === '' ? null : <span className="mut">{facts}</span>}
        </span>
      )}
      <FlowNote task={task} />
    </button>
  );
}

/** 依頼の中。計画があれば手順の順に、まだ始まっていないものも並べる */
function Inside({
  view,
  work: { plan, tasks },
  onOpen,
}: {
  view: View;
  work: Work;
  onOpen: (task: string) => void;
}): ReactNode {
  const steps = plan?.steps ?? [];
  const others = tasks.filter((t) => steps.every((s) => s.task !== t.id));
  const places = spots(view);
  if (steps.length + others.length === 0) return null;
  return (
    <ul className="plain work-steps">
      {steps.map((s) => {
        const task = view.tasks.find((t) => t.id === s.task);
        return (
          <li key={s.id}>
            {task === undefined ? (
              <div className="work idle">
                <span className="work-name">{s.title}</span>
                <span className="row">
                  <span data-step>
                    <StatusChip tone="end">{STEP_LABEL.wait}</StatusChip>
                  </span>
                  <PlaceTag>
                    {places.find((p) => p.id === s.place)?.name ?? s.look?.name ?? ''}
                  </PlaceTag>
                </span>
              </div>
            ) : (
              <TaskLine view={view} task={task} step onOpen={onOpen} />
            )}
          </li>
        );
      })}
      {others.toReversed().map((t) => (
        <li key={t.id}>
          <TaskLine view={view} task={t} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}

/** 停止と再開。会話の中の「すべて停止」とは別に、この依頼だけを止める */
function Halt({ project, work }: { project: ProjectView; work: Work }): ReactNode {
  const action = useAction();
  const { plan, state, title, id } = work;
  const paused = plan?.state === 'paused';
  if (!paused && plan === undefined && state !== 'run' && state !== 'wait') return null;
  const run = async (): Promise<void> => {
    if (paused) await action.run('resumePlan', { id: plan.id });
    else await action.run('stopRequest', { project: project.id, job: id });
  };
  const name = paused ? '再開' : '停止';
  return (
    <>
      <Button small label={`${name}: ${title}`} disabled={action.busy} onClick={() => void run()}>
        {paused ? <Play size={12} aria-hidden="true" /> : <Square size={12} aria-hidden="true" />}
        {name}
      </Button>
      <Alert>{action.error}</Alert>
    </>
  );
}

/** 依頼1つ。閉じていても、状態、手順の数、今の作業が分かる */
function RequestWork({
  view,
  project,
  work,
  open,
  onOpen,
  onShow,
}: WorkActions & {
  view: View;
  project: ProjectView;
  work: Work;
  open: boolean;
}): ReactNode {
  const { state, title, tasks, turns, at, job } = work;
  const steps = progressOf(work, view);
  const over = state === 'done' || state === 'merge';
  const doing = tasks.filter((t) => isLive(t.state)).map((t) => t.title);
  const facts = over ? factsOf(outcomes(job?.id, tasks)) : '';
  return (
    <section
      className="work-box"
      id={requestSpot(work.id)}
      tabIndex={-1}
      aria-label={title}
      data-state={state}
    >
      <details open={open}>
        <summary>
          {steps === null ? <StateIcon mark={MARK[state]} /> : <Ring {...steps} />}
          <span className="work-head">
            <span className="work-top">
              <b className="work-name">{title}</b>
              <When at={at} over={over} />
            </span>
            <span className="row">
              <RequestChip state={state} />
              {steps === null ? null : <span className="mut">{countText(steps)}</span>}
              {facts === '' ? null : <span className="mut">{facts}</span>}
            </span>
            {doing.length === 0 ? null : (
              <span className="mut one-line doing">今: {doing.join('、')}</span>
            )}
          </span>
          <ChevronRight className="twist" size={16} aria-hidden="true" />
        </summary>
        <div className="work-in">
          {over && job?.result !== undefined && job.result !== '' ? (
            <p className="work-result">{job.result}</p>
          ) : null}
          <Inside view={view} work={work} onOpen={onOpen} />
          {tasks.length === 0 && over ? (
            <p className="mut">メインセッションだけで進めた依頼です。</p>
          ) : null}
        </div>
      </details>
      <div className="work-acts">
        {turns.map((t) => (
          <p key={t.id} className={t.calm === true ? 'with-button' : 'with-button waiting'}>
            <span>{t.label}</span>
            <Button small label={`カードを表示: ${t.label}`} onClick={() => onShow(MAIN, t.id)}>
              カードを表示
            </Button>
          </p>
        ))}
        <Halt project={project} work={work} />
      </div>
    </section>
  );
}

const usable = (e: HTMLElement): boolean => e.checkVisibility();

/** 上下の矢印キーでも、行を移れるようにする */
const onArrow = (e: KeyboardEvent<HTMLElement>): void => {
  const to = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('summary, [data-work]')].filter(
    usable,
  );
  const at = rows.findIndex((r) => r === e.target);
  if (at === -1) return;
  e.preventDefault();
  rows[at + to]?.focus();
};

/** 状態ごとのまとまり。空のまとまりは出さない。完了は、探している時だけ開いておく */
function Groups({
  works,
  opened,
  children,
}: {
  works: readonly Work[];
  /** 完了も開いて見せる */
  opened: boolean;
  children: (work: Work, group: WorkGroup) => ReactNode;
}): ReactNode {
  const groups = grouped(works);
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- 中のボタンの間を、矢印キーでも移れるようにするだけ
    <div className="works" onKeyDown={onArrow}>
      {WORK_GROUPS.map((g) => {
        const all = groups[g];
        if (all.length === 0) return null;
        const name = `${GROUP_LABEL[g]} ${all.length}件`;
        const rows = (
          <ul className="plain">
            {all.map((w) => (
              <li key={w.id}>{children(w, g)}</li>
            ))}
          </ul>
        );
        return g === 'done' ? (
          <Fold key={g} className="work-group" open={opened} title={name}>
            {rows}
          </Fold>
        ) : (
          <section key={g} className="work-group" aria-label={GROUP_LABEL[g]}>
            <h3>{name}</h3>
            {rows}
          </section>
        );
      })}
    </div>
  );
}

export function WorkList({
  view,
  project,
  works,
  find,
  onOpen,
  onShow,
}: WorkActions & {
  view: View;
  project: ProjectView;
  works: readonly Work[];
  find: string;
}): ReactNode {
  const looking = find.trim() !== '';
  const shown = looking ? sought(works, find, view) : works;
  // どの依頼のものでもない、メインセッションの用
  const loose = pressing(view.turns).filter(
    (t) => t.project === project.id && t.task === null && t.job === undefined,
  );
  return (
    <>
      {looking || loose.length === 0 ? null : (
        <ul className="plain">
          {loose.map((t) => (
            <li key={t.id} className="with-button waiting">
              <span>{t.label}</span>
              <Button small label={`カードを表示: ${t.label}`} onClick={() => onShow(MAIN, t.id)}>
                カードを表示
              </Button>
            </li>
          ))}
        </ul>
      )}
      {shown.length === 0 ? (
        <p className="mut">
          {looking
            ? `「${find}」に一致する依頼と作業はありません。`
            : 'まだありません。依頼を送信すると、進み具合がここに並びます。'}
        </p>
      ) : null}
      <Groups key={looking ? 'found' : 'all'} works={shown} opened={looking}>
        {(w, g) => {
          const [only] = w.tasks;
          return w.job === undefined && only !== undefined ? (
            <TaskLine view={view} task={only} onOpen={onOpen} />
          ) : (
            <RequestWork
              view={view}
              project={project}
              work={w}
              open={looking || g !== 'done'}
              onOpen={onOpen}
              onShow={onShow}
            />
          );
        }}
      </Groups>
    </>
  );
}

/** 1つのワークスペースの作業。依頼をまたいで、状態ごとに並べる */
export function TaskGroups({
  view,
  tasks,
  onOpen,
}: {
  view: View;
  tasks: readonly TaskView[];
  onOpen: (task: string) => void;
}): ReactNode {
  if (tasks.length === 0) return <p className="mut">まだありません。</p>;
  return (
    <Groups works={tasks.map((t) => single(t, []))} opened={false}>
      {(w) => w.tasks.map((t) => <TaskLine key={t.id} view={view} task={t} onOpen={onOpen} />)}
    </Groups>
  );
}
