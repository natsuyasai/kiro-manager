// 右の一覧。依頼と作業の進み具合を、確認が必要、進行中、マージ待ち、完了に分けて並べる。
import { ChevronRight, Play, Square } from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { countText, STEP_LABEL } from '../../shared/plan.ts';
import { outcomes, pressing } from '../../shared/requests.ts';
import { isLive } from '../../shared/states.ts';
import { subsNote } from '../../shared/subs.ts';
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
import { isOwn, MAIN, placeName, spots } from '../common/select.ts';
import type { Selected } from '../common/select.ts';
import {
  factsOf,
  GROUP_LABEL,
  grouped,
  OWN_NAME,
  progressOf,
  single,
  sought,
  WORK_GROUPS,
} from '../common/works.ts';
import type { Work, WorkGroup } from '../common/works.ts';

export interface WorkActions {
  /** 作業か依頼を、右で開く */
  onOpen: (id: string) => void;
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
export function When({ at, over }: { at: string; over: boolean }): ReactNode {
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
  inRequest = false,
  onOpen,
}: {
  view: View;
  task: TaskView;
  /** 計画の手順として並べている */
  step?: boolean;
  /** 依頼の中に並べている */
  inRequest?: boolean;
  onOpen: (task: string) => void;
}): ReactNode {
  const own = isOwn(task);
  /** メインセッションの成果物の記録は、依頼と同じ題名になる。依頼の中では、題名を繰り返さない */
  const plain = own && (inRequest || task.title === OWN_NAME);
  const facts = factsOf([task]);
  const { talk } = task;
  const note = subsNote([...(talk?.marks ?? []), ...(talk?.steps ?? []).flatMap((s) => s.marks)]);
  return (
    <button type="button" className="item work" data-work={task.id} onClick={() => onOpen(task.id)}>
      <span className="work-top">
        <span className="work-name">
          {plain ? OWN_NAME : task.title}
          {/* 見える名前は短くし、読み上げでは、どの依頼のものかも伝える */}
          {plain && task.title !== OWN_NAME ? (
            <span className="sr">（依頼「{task.title}」）</span>
          ) : null}
        </span>
        <When at={task.since} over={task.state === 'done'} />
      </span>
      {own ? (
        <span className="mut one-line">
          {plain ? ownFiles(task) : `${OWN_NAME}: ${ownFiles(task)}`}
        </span>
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
      {note === '' ? null : <span className="mut">{note}</span>}
    </button>
  );
}

/** 依頼の中。計画があれば手順の順に、まだ始まっていないものも並べる */
export function Inside({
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
              <TaskLine view={view} task={task} step inRequest onOpen={onOpen} />
            )}
          </li>
        );
      })}
      {others.toReversed().map((t) => (
        <li key={t.id}>
          <TaskLine view={view} task={t} inRequest onOpen={onOpen} />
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
  // 作業の「停止」と並ぶため、何を止めるかまで書く
  const name = paused ? '依頼を再開' : '依頼を停止';
  return (
    <>
      <Button small label={`${name}: ${title}`} disabled={action.busy} onClick={() => void run()}>
        {paused ? <Play size={12} aria-hidden="true" /> : <Square size={12} aria-hidden="true" />}
        {action.busy && !paused ? '停止しています…' : name}
      </Button>
      <Alert>{action.error}</Alert>
    </>
  );
}

/** 依頼そのもののカードと、停止、再開 */
export function RequestActs({
  project,
  work,
  onShow,
}: {
  project: ProjectView;
  work: Work;
  onShow: WorkActions['onShow'];
}): ReactNode {
  return (
    <div className="work-acts">
      {work.turns.map((t) => (
        <p key={t.id} className={t.calm === true ? 'with-button' : 'with-button waiting'}>
          <span>{t.label}</span>
          <Button small label={`カードを表示: ${t.label}`} onClick={() => onShow(MAIN, t.id)}>
            カードを表示
          </Button>
        </p>
      ))}
      <Halt project={project} work={work} />
    </div>
  );
}

/** 状態、手順の数、変わったもの */
export function RequestFacts({ view, work }: { view: View; work: Work }): ReactNode {
  const steps = progressOf(work, view);
  const facts = isOver(work) ? factsOf(outcomes(work.job?.id, work.tasks)) : '';
  return (
    <>
      <RequestChip state={work.state} />
      {steps === null ? null : <span className="mut">{countText(steps)}</span>}
      {facts === '' ? null : <span className="mut">{facts}</span>}
    </>
  );
}

/** 終わった依頼の結果。終わっていないか、書くことがなければ何も出さない */
export function Outcome({ work }: { work: Work }): ReactNode {
  const { job, tasks } = work;
  if (!isOver(work)) return null;
  const result = job?.result ?? '';
  return (
    <>
      {result === '' ? null : <p className="work-result">{result}</p>}
      {tasks.length === 0 ? <p className="mut">メインセッションだけで進めた依頼です。</p> : null}
    </>
  );
}

const isOver = ({ state }: Work): boolean => state === 'done' || state === 'merge';

/** 依頼1つ。押すと、その場でやり取りできるページが開く。作業をたたんでも、今の作業は分かる */
function RequestWork({
  view,
  project,
  work,
  open,
  onToggle,
  onOpen,
  onShow,
}: WorkActions & {
  view: View;
  project: ProjectView;
  work: Work;
  open: boolean;
  onToggle: (open: boolean) => void;
}): ReactNode {
  const { title, tasks, at } = work;
  const steps = progressOf(work, view);
  const over = isOver(work);
  const doing = tasks.filter((t) => isLive(t.state)).map((t) => t.title);
  return (
    <section className="work-box" aria-label={title}>
      <div className="work-line">
        <button
          type="button"
          className="work-main"
          data-work={work.id}
          onClick={() => onOpen(work.id)}
        >
          {steps === null ? <StateIcon mark={MARK[work.state]} /> : <Ring {...steps} />}
          <span className="work-head">
            <span className="work-top">
              <b className="work-name">{title}</b>
              <When at={at} over={over} />
            </span>
            <span className="row">
              <RequestFacts view={view} work={work} />
            </span>
            {open || doing.length === 0 ? null : (
              <span className="mut one-line">今: {doing.join('、')}</span>
            )}
          </span>
        </button>
        <button
          type="button"
          className="icon work-twist"
          aria-expanded={open}
          aria-label={`${title}の作業`}
          title={open ? '作業をたたむ' : '作業を並べる'}
          onClick={() => onToggle(!open)}
        >
          <ChevronRight className="twist" size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="work-in" hidden={!open}>
        <Outcome work={work} />
        <Inside view={view} work={work} onOpen={onOpen} />
      </div>
      <RequestActs project={project} work={work} onShow={onShow} />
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

/** 完了を、一度に並べる数。何百件もたまっても、画面が重くならないようにする */
export const MANY = 20;
export interface Many {
  /** 完了のうち、並べる数 */
  many: number;
  onMany: (many: number) => void;
}

/** 状態ごとのまとまり。空のまとまりは出さない。完了は、探している時だけ開いておく */
function Groups({
  works,
  opened,
  many,
  onMany,
  children,
}: Many & {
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
        const rest = g === 'done' ? all.length - many : 0;
        const rows = (
          <>
            <ul className="plain">
              {(rest > 0 ? all.slice(0, many) : all).map((w) => (
                <li key={w.id}>{children(w, g)}</li>
              ))}
            </ul>
            {rest <= 0 ? null : (
              <Button small onClick={() => onMany(many + MANY)}>
                さらに{Math.min(rest, MANY)}件を表示
              </Button>
            )}
          </>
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
  toggled,
  onToggle,
  onOpen,
  onShow,
  many,
  onMany,
}: WorkActions &
  Many & {
    view: View;
    project: ProjectView;
    works: readonly Work[];
    find: string;
    /** 利用者が自分で開け閉めした依頼 */
    toggled: ReadonlyMap<string, boolean>;
    onToggle: (id: string, open: boolean) => void;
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
      <Groups
        key={looking ? 'found' : 'all'}
        works={shown}
        opened={looking}
        many={many}
        onMany={onMany}
      >
        {(w, g) => {
          const [only] = w.tasks;
          return w.job === undefined && only !== undefined ? (
            <TaskLine view={view} task={only} onOpen={onOpen} />
          ) : (
            <RequestWork
              view={view}
              project={project}
              work={w}
              open={toggled.get(w.id) ?? (looking || g !== 'done')}
              onToggle={(open) => onToggle(w.id, open)}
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
  const [many, setMany] = useState(MANY);
  if (tasks.length === 0)
    return (
      <p className="mut">
        このワークスペースの作業は、まだありません。依頼するか、下の「新しいセッションを追加」で始められます。
      </p>
    );
  return (
    <Groups works={tasks.map((t) => single(t, []))} opened={false} many={many} onMany={setMany}>
      {(w) => w.tasks.map((t) => <TaskLine key={t.id} view={view} task={t} onOpen={onOpen} />)}
    </Groups>
  );
}
