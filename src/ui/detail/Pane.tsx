// 画面の右。何も選んでいなければ、依頼と作業の一覧。作業を選ぶと、その様子、やり取り、変更。確認に答えるのは、中央の会話。
import { ArrowLeft, ChevronLeft, ChevronRight, GitBranch, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { isLive, isOpen, KIND_LABEL, PANE, paneWidth } from '../../shared/states.ts';
import type {
  Area,
  KiroPick,
  KiroUse,
  MainState,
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
  Field,
  Fold,
  IconButton,
  PathText,
  PlaceTag,
  StatusChip,
  TaskChip,
} from '../common/parts.tsx';
import { changeAhead, NO_PICK, standardFor, usageText } from '../../shared/models.ts';
import { Reply } from '../common/Reply.tsx';
import { DropTask } from '../common/DropTask.tsx';
import { AgentPicker } from '../common/Kit.tsx';
import { ModelSection } from '../common/Models.tsx';
import { Changes } from './Changes.tsx';
import { ChatList, TaskChat } from './Chats.tsx';
import { FileList } from './FileList.tsx';
import { FlowMap } from './FlowMap.tsx';
import { LaterSection } from './Later.tsx';
import { PlacePane } from './PlacePane.tsx';
import { RequestPane } from './RequestPane.tsx';
import { TalkFoot, TalkLog } from './Talk.tsx';
import { panelOf, TabList } from '../common/Tabs.tsx';
import { Structure } from '../common/Structure.tsx';
import { HOME, Terms, termsOf } from './Terms.tsx';
import { keepShell, keptShell, useKept } from './shelf.ts';
import { MANY, When, WorkList } from './Works.tsx';
import type { Many } from './Works.tsx';
import { grouped, OWN_NAME, sought, worksOf } from '../common/works.ts';
import type { Work } from '../common/works.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import { toolOf, toolOfTask, ToolScope } from '../common/tool.tsx';
import { flowGoing, flowShown } from '../../shared/flow-view.ts';
import { isOwn, MAIN, placeName, spots, stepsOf, turnOf, visible } from '../common/select.ts';
import type { Selected } from '../common/select.ts';

/** Kiroが知らせた、実際に使ったモデル */
function Used({
  use,
  tool,
  pick = NO_PICK,
  view,
  over = false,
}: {
  use: KiroUse;
  tool: ToolId;
  pick: KiroPick | undefined;
  view: View;
  /** もう続きのない作業 */
  over?: boolean;
}): ReactNode {
  const next = over
    ? null
    : changeAhead(use, pick, standardFor(tool, view.settings), view.models[tool] ?? null);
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
      <DropTask task={task} area={area} />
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
/** 止まった理由を、見出しにも出す状態。順番待ちの理由は、下の「今していること」に出る */
const WHYS: ReadonlySet<TaskView['state']> = new Set(['stopped', 'blocked', 'unread']);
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

function TaskPane({
  view,
  project,
  task,
  top,
  onPick,
  onShow,
  onRequest,
  onModel,
}: {
  view: View;
  project: ProjectView;
  task: TaskView;
  /** 見出し */
  top: ReactNode;
  onPick: (task: string) => void;
  onShow: (now: Selected, turn?: string) => void;
  /** この作業の依頼を開く。依頼の記録がなければundefined */
  onRequest: (() => void) | undefined;
  /** この作業のモデルを選ぶ所を開く */
  onModel: () => void;
}): ReactNode {
  const id = useId();
  const flow = flowShown(task);
  // ワークフローの間は、段ごとの様子から見せる。会話へは、そこから入れる
  const [picked, setTab] = useState<Tab>(
    flowGoing(task) ? 'flow' : talksFirst(task) ? 'talk' : 'info',
  );
  const tab = picked === 'flow' && flow === null ? 'talk' : picked;
  /** 1度でも見た欄。切り替えても消さずに隠し、読んでいた所、読み込んだ前の会話、開いた差分、付けたチェックを残す */
  const [seen, setSeen] = useState<readonly Tab[]>([tab]);
  if (!seen.includes(tab)) setSeen([...seen, tab]);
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
  // ワークフローは後から増えるので、終わりに足す。前からある見出しの位置を動かさない
  const tabs: readonly [Tab, string][] = [
    ['talk', '会話'],
    ['info', '変更と情報'],
    ...(flow === null ? [] : [['flow', 'ワークフロー'] as [Tab, string]]),
  ];
  return (
    <div className="pane-talk">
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
          <When at={task.since} over={task.state === 'done'} />
        </p>
        {WHYS.has(task.state) && task.why !== '' ? <p className="lines">理由: {task.why}</p> : null}
        {waits === undefined ? null : (
          <Waiting onShow={() => onShow(task.id)}>
            {waits.calm === true
              ? 'マージを待っています。会話の中のカードで、完了にできます。'
              : task.state === 'stopped'
                ? '停止しています。会話の中のカードで、再開か中止を選びます。'
                : '確認が必要です。会話の中のカードで回答します。'}
          </Waiting>
        )}
        {halted === undefined ? null : (
          <Waiting onShow={() => onShow(MAIN, halted.id)}>
            計画と一緒に止まっています。計画の続きから再開すると、この作業も進みます。
          </Waiting>
        )}
        <TabList
          id={id}
          label="作業の見せ方"
          items={tabs.map(([to, name]) => ({ id: to, name }))}
          now={tab}
          onPick={setTab}
        />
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
      {seen.includes('talk') ? (
        <div {...panelOf(id, 'talk')} className="pane-body" hidden={tab !== 'talk'}>
          <TalkLog
            key={step?.id ?? WHOLE}
            view={view}
            task={task}
            step={step}
            shown={tab === 'talk'}
          />
        </div>
      ) : null}
      {seen.includes('info') ? (
        <div {...panelOf(id, 'info')} className="pane-body" hidden={tab !== 'info'}>
          <div className="pane-scroll">
            <Info view={view} task={task} area={area} carded={waits !== undefined} />
          </div>
        </div>
      ) : null}
      {tab === 'flow' && flow !== null ? (
        <div {...panelOf(id, 'flow')} className="pane-body">
          <div className="pane-scroll">
            <ToolScope tool={toolOfTask(view, task)}>
              <FlowMap
                task={task}
                flow={flow}
                talks={new Set(steps.map((s) => s.id))}
                onTalk={(id) => {
                  setChosen(id);
                  setTab('talk');
                }}
              />
            </ToolScope>
          </div>
        </div>
      ) : null}
      {/* 書いている間に段が替わっても、相手が入れ替わらないようにする */}
      <div
        className="foot-hold"
        onFocusCapture={(e) => {
          if (tab === 'talk' && e.target instanceof HTMLTextAreaElement)
            setChosen(step?.id ?? WHOLE);
        }}
      >
        <TalkFoot
          view={view}
          task={task}
          step={tab === 'talk' ? step : undefined}
          away={tab !== 'talk'}
          onModel={onModel}
          onward={
            onRequest === undefined
              ? undefined
              : { text: '続きは、依頼に送信します。', action: '依頼を開く', go: onRequest }
          }
        />
      </div>
    </div>
  );
}

/** その作業のプロジェクトで、メインセッションが今していること */
const mainOf = (view: View, task: TaskView): MainState =>
  view.projects.find((p) => p.id === task.project)?.main ?? 'idle';

/** まだ検査していない作業の、「変更」に出す文 */
function noCheckText(task: TaskView, carded: boolean): string {
  if (task.state === 'done') return '変更の記録はありません。';
  if (task.state !== 'stopped')
    return 'まだありません。作業が終わると、変更したファイルがここに並びます。';
  if (task.area === null) return 'まだ何も変更していません。';
  return carded
    ? '停止中のため、まだ検査していません。会話の中のカードの「ここまでの変更を検査」を押すと、ここまでの変更がここに並びます。'
    : '停止中のため、まだ検査していません。再開して作業が終わると、変更したファイルがここに並びます。';
}

/** 作業の内容、変更、許可の履歴 */
function Info({
  view,
  task,
  area,
  carded,
}: {
  view: View;
  task: TaskView;
  area: Area | null;
  /** 会話の中に、この作業のカードが出ている */
  carded: boolean;
}): ReactNode {
  const place = spots(view).find((p) => p.id === task.place) ?? null;
  const perms = view.perms.filter((p) => p.actor === task.id);
  const use = task.act?.use ?? task.used;
  return (
    <>
      {use === undefined && task.warn === '' ? null : (
        <div className="stack">
          {use === undefined ? null : (
            <Used
              use={use}
              tool={toolOfTask(view, task)}
              pick={place?.pick}
              view={view}
              over={!isOpen(task.state)}
            />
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
      {task.kind === 'research' || task.state === 'proposed' ? null : (
        <section className="stack" aria-label="変更">
          <h3>変更</h3>
          {task.checking ? (
            <p className="mut">検査が終わると、変更したファイルがここに並びます。</p>
          ) : task.check === null ? (
            <p className="mut">{noCheckText(task, carded)}</p>
          ) : (
            <Changes task={task} area={area} main={mainOf(view, task)} />
          )}
        </section>
      )}
      {perms.length === 0 ? null : (
        <Fold title={`許可の履歴（${perms.length}件）`}>
          {view.permsLeft === 0 ? null : (
            <p className="mut">
              このプロジェクトの新しい{view.perms.length}
              件の中から表示しています。これより古い履歴は、記録にだけ残っています。
            </p>
          )}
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
      <p>
        {task.title === OWN_NAME ? '' : `依頼「${task.title}」で、`}
        メインセッションが、プロジェクトのフォルダで変更したファイルです。
      </p>
      <Changes task={task} area={area} main={mainOf(view, task)} />
    </section>
  );
}

/** 何も選んでいない時に見せるもの。works: 依頼と作業の一覧 / files: ファイルの一覧 / info: モデル、構成、IDと使用量 / term: ターミナル */
export type Side = 'works' | 'files' | 'info' | 'term';

export const SIDE_LABEL: Record<Side, string> = {
  works: '依頼と作業',
  files: 'ファイル',
  info: 'プロジェクトの情報',
  term: 'ターミナル',
};

const SIDES = ['works', 'files', 'info', 'term'] as const;

/** 何も選んでいない時。進み具合の一覧、ファイル、プロジェクトの情報のどれか */
function Overview({
  view,
  project,
  works,
  side,
  mapped,
  find,
  onFind,
  toggled,
  onToggle,
  onOpen,
  onShow,
  onAddPlace,
  many,
  onMany,
}: Many & {
  view: View;
  project: ProjectView;
  works: readonly Work[];
  side: Exclude<Side, 'term'>;
  /** 構成の図を、頼まれて開いた回数 */
  mapped: number;
  find: string;
  onFind: (find: string) => void;
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (id: string, open: boolean) => void;
  onOpen: (picked: Selected) => void;
  onShow: (now: Selected, turn?: string) => void;
  onAddPlace: () => void;
}): ReactNode {
  return (
    <>
      {side === 'works' ? (
        <section className="stack" aria-label={SIDE_LABEL.works}>
          {works.length === 0 && find === '' ? null : (
            <Field label="依頼、作業、ワークスペースを検索" value={find} onChange={onFind} />
          )}
          <WorkList
            view={view}
            project={project}
            works={works}
            find={find}
            toggled={toggled}
            onToggle={onToggle}
            onOpen={onOpen}
            onShow={onShow}
            many={many}
            onMany={onMany}
          />
          {find === '' ? <LaterSection project={project} /> : null}
        </section>
      ) : side === 'files' ? (
        <FileList view={view} project={project} onOpen={onOpen} />
      ) : (
        <ProjectInfo
          view={view}
          project={project}
          mapped={mapped}
          idle={works.length === 0}
          onOpen={onOpen}
          onAddPlace={onAddPlace}
        />
      )}
    </>
  );
}

/** プロジェクトの情報。変えられるもの（モデル、エージェント）を先に、次に構成の図、終わりにIDと使用量 */
function ProjectInfo({
  view,
  project,
  mapped,
  idle,
  onOpen,
  onAddPlace,
}: {
  view: View;
  project: ProjectView;
  mapped: number;
  /** まだ何も依頼していない。構成の図を開いておく */
  idle: boolean;
  onOpen: (picked: Selected) => void;
  onAddPlace: () => void;
}): ReactNode {
  const { agreement } = project;
  const places = view.places.filter((p) => p.project === project.id);
  const tool = toolOf(view, project);
  const target = { name: 'メインセッション', project: project.id, place: null, tool };
  const use = view.main?.use ?? project.used;
  return (
    <>
      <ModelSection key={tool} target={{ ...target, pick: project.pick }} view={view}>
        {use === undefined ? null : <Used use={use} tool={tool} pick={project.pick} view={view} />}
      </ModelSection>
      {TOOLS[tool].can.agents ? (
        <AgentPicker target={{ ...target, agent: project.agent }} headed />
      ) : null}
      <div data-map="">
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
      </div>
      {agreement === null ? null : (
        <section className="stack" aria-label="共通仕様">
          <h3>共通仕様</h3>
          <p>
            {agreement.placeName}: {agreement.files.join('、')}
          </p>
        </section>
      )}
      <ChatList view={view} project={project} onOpen={onOpen} />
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
  /** 見せる欄。選んでいなければ、依頼が始まるまではプロジェクトの情報にする */
  side: Side | null;
  onSide: (side: Side) => void;
  /** 一覧を絞る言葉 */
  find: string;
  onFind: (find: string) => void;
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
  /** プロジェクト設定の、このワークスペースを開く */
  onSettings: (place: string) => void;
}

type Hop = 'back' | 'next';

/** 一覧の行へ戻る。閉じた中にあれば、開いてから移る。たたんだ依頼の中の作業なら、その依頼の行へ移る */
const backTo = (root: HTMLElement, id: string): boolean => {
  const row = [...root.querySelectorAll<HTMLElement>('[data-work]')].find(
    (e) => e.dataset['work'] === id,
  );
  if (row === undefined) return false;
  for (let fold = row.closest('details'); fold !== null;) {
    fold.open = true;
    fold = fold.parentElement?.closest('details') ?? null;
  }
  const shut = row.closest('.work-in[hidden]');
  const to = shut === null ? row : shut.parentElement?.querySelector<HTMLElement>('.work-main');
  if (to === null || to === undefined) return false;
  to.focus();
  return true;
};

const isSide = (x: string): x is Side => SIDES.some((s) => s === x);

/** 詳細を閉じても残しておく、開き方。プロジェクトごとに覚える */
interface Kept {
  /** 選んだ欄。選んでいなければ空 */
  side: string;
  /** 自分で開け閉めした依頼 */
  toggled: Readonly<Record<string, boolean>>;
  /** 完了を並べている数。作業を開いて戻っても、同じ所まで並べる */
  many: number;
  /** 選んだターミナル。選んでいなければ空 */
  term: string;
  /** ターミナルを開くフォルダ */
  folder: string;
}
const FIRST: Kept = { side: '', toggled: {}, many: MANY, term: '', folder: HOME };

export function Pane({
  view,
  project,
  now,
  opened,
  mapped,
  side: chosen,
  onSide,
  find,
  onFind,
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
  const box = useRef<HTMLElement>(null);
  /** この欄の中で移る前に見ていたもの。移った後に、キーボードの位置を決める */
  const left = useRef<{ from: Selected; hop?: Hop; partner?: boolean } | null>(null);
  const walk = (to: Selected, hop?: Hop): void => {
    if (to !== now) left.current = { from: now, ...(hop === undefined ? {} : { hop }) };
    onPick(to);
  };
  /** 「会話の相手」で、ほかのセッションを選んだ。移った後も、同じ欄にキーボードの位置を置く */
  const talkTo = (to: Selected): void => {
    if (to !== now) left.current = { from: now, partner: true };
    onPick(to);
  };
  useEffect(() => {
    const was = left.current;
    left.current = null;
    if (was === null || box.current === null) return;
    const partner = was.partner === true ? box.current.querySelector('.partner select') : null;
    if (partner instanceof HTMLElement) {
      partner.focus();
      return;
    }
    // 端まで来て押せなくなった時は、隣の逆向きのボタンに置く
    const hops = [...box.current.querySelectorAll<HTMLElement>('[data-hop]:enabled')];
    const button =
      was.hop === undefined
        ? undefined
        : (hops.find((b) => b.dataset['hop'] === was.hop) ?? hops[0]);
    if (button !== undefined) button.focus();
    else if (!backTo(box.current, was.from))
      box.current.querySelector<HTMLElement>('.back, .tab[aria-selected="true"]')?.focus();
  }, [now]);
  const [kept, keep] = useKept(`pane:${project.id}`, FIRST);
  const toggled: ReadonlyMap<string, boolean> = new Map(Object.entries(kept.toggled));
  /** 選んだターミナル */
  const term = kept.term === '' ? null : kept.term;
  /** 詳細を開いてから、ターミナルを選んだ。開き直しただけでは、キーボードの位置をターミナルに移さない */
  const [termed, setTermed] = useState(false);
  /** 選んだシェル。ブラウザーごとに覚える */
  const [shell, setShell] = useState(keptShell);
  /** 欄を選ぶ前に、今の欄の中を触った。触っている間に、依頼が始まっても欄を替えない */
  const [held, setHeld] = useState<Side | null>(null);
  // 会話の側で欄が決まった時（Shift+F6など）も、覚えておく
  useEffect(() => {
    if (chosen !== null) keep({ side: chosen });
  }, [chosen, keep]);
  const id = useId();
  useEffect(() => {
    if (mapped === 0) return;
    // 「構成の図を表示」を押した時は、開いた図を見える所へ出す
    const map = box.current?.querySelector('[data-map]');
    map?.scrollIntoView({ block: 'start' });
    map?.querySelector('summary')?.focus({ preventScroll: true });
  }, [mapped]);
  const task = view.tasks.find((t) => t.id === now);
  const place = view.places.find((p) => p.id === now);
  const works = worksOf(view, project);
  const request = works.find((w) => w.job !== undefined && w.id === now);
  /** 作業を開く前に見ていた、ワークスペースか依頼 */
  const [base, setBase] = useState<Selected>(MAIN);
  if (task === undefined && base !== now) setBase(now);
  /** 選んだ欄。このページを開き直した後は、残しておいたものを使う */
  const picked = chosen ?? (isSide(kept.side) ? kept.side : null) ?? held;
  // 絞っている間は、いつも一覧を見せる
  const side = find === '' ? (picked ?? (works.length === 0 ? 'info' : 'works')) : 'works';
  const from = task?.place === base ? view.places.find((p) => p.id === base) : undefined;
  const parent = works.find((w) => w.job !== undefined && w.id === task?.job);
  const back =
    from !== undefined
      ? { to: from.id, name: from.name }
      : parent !== undefined && parent.id === base
        ? { to: parent.id, name: '依頼' }
        : { to: MAIN, name: SIDE_LABEL[side] };
  const tabs = (
    <TabList
      id={id}
      label="詳細に出すもの"
      className="row tabs side-tabs"
      items={SIDES.map((to) => ({
        id: to,
        name: SIDE_LABEL[to],
        ...(to === 'term' ? { count: termsOf(view, project).length } : {}),
      }))}
      now={side}
      onPick={(to) => {
        onFind('');
        onSide(to);
        keep({ side: to });
      }}
    />
  );
  /** 作業のモデルを選ぶ所。プロジェクトのフォルダの作業は、メインセッションと同じものを使う */
  const showModel = ({ place: at }: TaskView): void => {
    if (view.places.some((p) => p.id === at)) walk(at ?? MAIN);
    else {
      onFind('');
      onSide('info');
      walk(MAIN);
    }
  };
  const own = task !== undefined && isOwn(task);
  const title = own ? OWN_NAME : (task?.title ?? place?.name ?? request?.title);
  /** 開いているものの種類。依頼、作業、ワークスペースのページは形が似ているので、見出しの上に書く */
  const kind = own
    ? null
    : task !== undefined
      ? '作業'
      : place !== undefined
        ? 'ワークスペース'
        : request !== undefined
          ? '依頼'
          : null;
  // 一覧に見えている順に、前後のものへ移る
  const row = Object.values(grouped(find.trim() === '' ? works : sought(works, find, view))).flat();
  const at = row.findIndex((w) => w.id === now);
  const hop = (dir: Hop, name: string, icon: ReactNode): ReactNode => {
    const to = row[at + (dir === 'next' ? 1 : -1)];
    return (
      <button
        type="button"
        className="icon"
        data-hop={dir}
        aria-label={name}
        title={to === undefined ? name : `${name}: ${to.title}`}
        disabled={to === undefined}
        onClick={() => walk(to?.id ?? now, dir)}
      >
        {icon}
      </button>
    );
  };
  const top = (
    <header className="pane-top">
      <div>
        {title === undefined ? null : (
          <p className="trail">
            <button type="button" className="link back" onClick={() => walk(back.to)}>
              <ArrowLeft size={16} aria-hidden="true" />
              {back.name}へ戻る
            </button>
            {parent === undefined || parent.title === title || back.to === parent.id ? null : (
              <button type="button" className="link one-line" onClick={() => walk(parent.id)}>
                {parent.title}
              </button>
            )}
          </p>
        )}
        {kind === null ? null : <p className="kind mut small-text">{kind}</p>}
        <h2>{title ?? project.name}</h2>
      </div>
      {at === -1 || row.length < 2 ? null : (
        <div className="hops">
          <span className="mut">
            {row.length}件中{at + 1}件目
          </span>
          {hop('back', '前の依頼か作業', <ChevronLeft size={16} aria-hidden="true" />)}
          {hop('next', '次の依頼か作業', <ChevronRight size={16} aria-hidden="true" />)}
        </div>
      )}
      <IconButton label="詳細を閉じる" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </IconButton>
    </header>
  );
  return (
    <aside className="pane" aria-label="詳細" ref={box}>
      <Resizer width={width} onWidth={onWidth} onKeep={onKeep} />
      {task !== undefined && !isOwn(task) ? (
        <TaskPane
          key={`${task.id}:${opened}`}
          view={view}
          project={project}
          task={task}
          top={top}
          onPick={talkTo}
          onShow={onShow}
          onRequest={parent === undefined ? undefined : () => walk(parent.id)}
          onModel={() => showModel(task)}
        />
      ) : request !== undefined ? (
        <RequestPane
          key={request.id}
          view={view}
          project={project}
          work={request}
          top={top}
          onOpen={walk}
          onShow={onShow}
          onModel={showModel}
        />
      ) : task === undefined && place === undefined && side === 'term' ? (
        <div className="pane-term">
          {top}
          {tabs}
          <div {...panelOf(id, side)} className="pane-body">
            <Terms
              view={view}
              project={project}
              picked={term}
              focus={termed}
              shell={shell}
              place={kept.folder}
              onPick={(to) => {
                setTermed(true);
                keep({ term: to ?? '' });
              }}
              onShell={(name) => {
                setShell(name);
                keepShell(name);
              }}
              onPlace={(folder) => keep({ folder })}
            />
          </div>
        </div>
      ) : (
        <div className="pane-scroll" key={now}>
          {top}
          {task === undefined && place === undefined ? tabs : null}
          {place !== undefined ? (
            <PlacePane
              view={view}
              project={project}
              place={place}
              tasks={view.tasks.filter((t) => t.place === place.id && visible(t))}
              onOpen={walk}
              onSession={() => onSession(place.id)}
              onSettings={() => onSettings(place.id)}
              shell={shell}
              onTerm={(id) => {
                setTermed(true);
                keep({ term: id, side: 'term' });
                onSide('term');
                // キーボードの位置は、開いたターミナルが受け取る
                onPick(MAIN);
              }}
            />
          ) : task === undefined && side !== 'term' ? (
            <div
              {...panelOf(id, side)}
              className="side-panel"
              onFocusCapture={() => setHeld(side)}
              onPointerDownCapture={() => setHeld(side)}
              onBlurCapture={(e) => {
                // キーボードの位置が、この欄の外へ移ったら、触り終えたとみなす
                if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget))
                  setHeld(null);
              }}
            >
              <Overview
                view={view}
                project={project}
                works={works}
                side={side}
                mapped={mapped}
                find={find}
                onFind={onFind}
                toggled={toggled}
                onToggle={(id, open) => keep({ toggled: { ...kept.toggled, [id]: open } })}
                onOpen={walk}
                onShow={onShow}
                onAddPlace={onAddPlace}
                many={kept.many}
                onMany={(many) => keep({ many })}
              />
            </div>
          ) : task === undefined ? null : (
            <OwnPane key={task.id} view={view} task={task} />
          )}
        </div>
      )}
    </aside>
  );
}
