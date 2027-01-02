// 画面の中央。メインセッションとの会話。確認が必要なものも、起きた順にカードで並べ、その場で答える。
import { ArrowDown, ArrowUp, CircleAlert, PanelRight, SendHorizontal } from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { isGoing } from '../../shared/plan.ts';
import {
  canReply,
  jobOf,
  packTarget,
  spotOf,
  turnTarget,
  unpackTarget,
} from '../../shared/reply-to.ts';
import type { Target } from '../../shared/reply-to.ts';
import { askedNow, finishesOf, pressing, requestsIn } from '../../shared/requests.ts';
import type { Job, Plan, ProjectView, ReplyTo, TaskView, Turn, View } from '../../shared/types.ts';
import { withoutBlock, withoutHalf } from '../../shared/replies.ts';
import { isSub, subsIn } from '../../shared/subs.ts';
import { shifted, timeline } from '../../shared/timeline.ts';
import { MainQuestionCard, MainStoppedCard, ReplyCard, StoppedCard } from './AnswerCards.tsx';
import { AutoSwitch, SkipSwitch } from './Auto.tsx';
import { FinishCard } from './FinishCard.tsx';
import { useFront } from '../browser/shell.ts';
import { added } from '../../shared/kit.ts';
import { KitButton } from '../common/Kit.tsx';
import { TOOLS } from '../../shared/tools.ts';
import { AsideButton, AsideDialog } from './Aside.tsx';
import { AttachButton, Attachments, filesPasted, useAttaching, useDropping } from './Attach.tsx';
import { toolAt, toolOf } from '../common/tool.tsx';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { StateIcon } from '../common/icons.tsx';
import { Menu } from '../common/Menu.tsx';
import { Alert, Button, CardOwner, Field, PlaceTag } from '../common/parts.tsx';
import { HOLD_MS, PermitCard, SettlingContext } from './PermitCard.tsx';
import { Reply } from '../common/Reply.tsx';
import { Subs } from '../common/Subs.tsx';
import { ReadingContext, Thought } from '../common/Thought.tsx';
import { placeOf, ReplyBand, ReplyContext, SayBar } from './Replying.tsx';
import type { SayItem } from './Replying.tsx';
import { QuietNotice } from './Quiet.tsx';
import { Bubble, Quiet } from './Says.tsx';
import type { Open } from './Says.tsx';
import { ResultCard } from './ResultCard.tsx';
import { MAIN, placeName, sendTargets, settingUp, spots, turnsOf } from '../common/select.ts';
import type { Selected } from '../common/select.ts';
import { PlanCard } from './FlowCard.tsx';
import { freshFrom, useNewLine, useSeen } from './seen.ts';
import { FlowLines } from './FlowLines.tsx';
import { usePast, useSeek } from './past.ts';
import { MissingBand } from '../common/MoveDialog.tsx';
import { Structure } from '../common/Structure.tsx';
import { Setup } from '../home/Setup.tsx';
import { StartCard } from './StartCard.tsx';
import { useCalls, useSame } from '../common/same.ts';
import { worksOf } from '../common/works.ts';
import { PausedCard, ProposedCard, RequestStrip } from './LeadCards.tsx';

/** 会話の中で見せたいカード。countが増えるたびに、そこへ動く */
export interface Jump {
  /** 作業の番号か、メインセッション。nullなら、いちばん古いカード */
  to: Selected | null;
  /** カードの番号。あれば、toより先に探す */
  turn?: string | undefined;
  /** 見出しまで移る。左のツリーから開いた時は、ツリーに残す */
  focus: boolean;
  count: number;
}

function TaskCard({
  view,
  project,
  task,
  onDone,
  onOpen,
}: {
  view: View;
  project: ProjectView;
  task: TaskView;
  onDone: () => void;
  onOpen: Open;
}): ReactNode {
  const place = spots(view).find((p) => p.id === task.place) ?? null;
  const area = view.areas.find((a) => a.id === task.area) ?? null;
  const name = placeName(task, view.places);
  const shared = { task, onDone };
  const open = (): void => onOpen(task.id);
  switch (task.state) {
    case 'proposed':
      return (
        <StartCard
          key={task.id}
          {...shared}
          tool={toolAt(view, task)}
          place={place}
          auto={project.auto}
        />
      );
    case 'plan':
      return <PlanCard {...shared} place={name} />;
    case 'question':
      return <ReplyCard {...shared} place={name} thinking={project.main === 'running'} />;
    case 'blocked':
    case 'unread':
      return <ReplyCard {...shared} place={name} area={area} />;
    case 'stopped':
      return <StoppedCard {...shared} place={name} area={area} />;
    case 'agree':
    case 'check':
    case 'ready':
      return (
        <>
          {task.proposal === null ? null : (
            <ReplyCard task={{ ...task, state: 'running' }} place={name} onDone={onDone} />
          )}
          <ResultCard {...shared} place={place} area={area} onOpen={open} />
        </>
      );
    case 'queued':
    case 'preparing':
    case 'running':
    case 'done':
    case 'dropped':
      return null;
  }
}

/** 確認が必要なもの1つ。どの作業のものかを上に書き、そこから詳細を開ける */
function TurnCard({
  view,
  project,
  turn,
  onDone,
  onOpen,
}: {
  view: View;
  project: ProjectView;
  turn: Turn;
  onDone: () => void;
  onOpen: Open;
}): ReactNode {
  const task = view.tasks.find((t) => t.id === turn.task);
  const ask = view.asks.find((a) => a.id === turn.id);
  const plan = view.plans.find((p) => p.id === turn.id);
  const question = askedNow(project).find((q) => q.job === turn.job);
  const finish = finishesOf(project).find((f) => f.job === (turn.job ?? ''));
  const request = requestsIn(project).find((j) => j.id === turn.job);
  const card = { project, onDone };
  const owner = useId();
  return (
    <li
      className={turn.calm === true ? 'turn calm' : 'turn'}
      id={`turn-${turn.id}`}
      data-of={turn.task ?? MAIN}
    >
      <p className="meta">
        {task === undefined ? (
          <>
            <span>メインセッション</span>
            {request === undefined ? null : <b className="one-line">依頼「{request.title}」</b>}
            <span className="far" />
          </>
        ) : (
          <>
            <b id={owner}>{task.title}</b>
            <PlaceTag>{placeName(task, view.places)}</PlaceTag>
            {request === undefined || request.title === task.title ? null : (
              <span className="one-line">依頼「{request.title}」</span>
            )}
            <span className="far" />
            <Button
              small
              tone="quiet"
              label={`詳細を開く: ${task.title}`}
              onClick={() => onOpen(task.id)}
            >
              詳細を開く
            </Button>
          </>
        )}
        {canReply(turn) ? <SayBar target={turnTarget(turn)} /> : null}
      </p>
      <CardOwner value={task === undefined ? undefined : owner}>
        {ask !== undefined ? (
          <PermitCard ask={ask} onDone={onDone} />
        ) : task !== undefined ? (
          <TaskCard view={view} project={project} task={task} onDone={onDone} onOpen={onOpen} />
        ) : plan?.state === 'proposed' ? (
          <ProposedCard key={plan.id} view={view} plan={plan} {...card} />
        ) : plan !== undefined ? (
          <PausedCard plan={plan} tasks={view.tasks} onDone={onDone} />
        ) : turn.kind === 'question' && question !== undefined ? (
          <MainQuestionCard key={turn.id} {...card} question={question} />
        ) : turn.kind === 'finish' && finish !== undefined ? (
          <FinishCard {...card} view={view} finish={finish} onOpen={onOpen} />
        ) : turn.kind !== 'main' ? null : (
          <MainStoppedCard {...card} view={view} />
        )}
      </CardOwner>
    </li>
  );
}

/** 最初の依頼を送るまで。構成の図と、次にすること */
function Start({
  view,
  project,
  onPick,
  onAddPlace,
}: {
  view: View;
  project: ProjectView;
  onPick: (text: string) => void;
  onAddPlace: () => void;
}): ReactNode {
  const places = view.places.filter((p) => p.project === project.id);
  return (
    <section className="guide" aria-label="始め方">
      <div className="stack">
        <h2>依頼を始めるまでの手順</h2>
        <Setup
          here
          project={project.name}
          places={places.map((p) => p.name)}
          add={
            <div className="actions">
              <Button onClick={onAddPlace}>ワークスペースを追加</Button>
            </div>
          }
          ask={
            view.examples.length === 0 ? null : (
              <div className="examples">
                <p className="mut">選ぶと、入力欄に入ります。</p>
                {view.examples.map((e) => (
                  <Button key={e} onClick={() => onPick(e)}>
                    {e}
                  </Button>
                ))}
              </div>
            )
          }
        />
      </div>
      <div className="stack">
        <h2>今の構成</h2>
        <Structure
          dir={project.dir}
          disk={project.disk}
          main={project.main}
          places={places}
          tasks={view.tasks}
        />
      </div>
    </section>
  );
}

const NEAR = 60;
/** これより下に続いていれば、いちばん下へ移るボタンを出す */
const FAR = 200;
/** 途中の応答と同じものが、もう記録に入ったかを見る、新しいほうの発言の数 */
const RECENT = 20;
/** 見えている所より下に続く長さ */
const leftOf = (box: HTMLElement): number => box.scrollHeight - box.scrollTop - box.clientHeight;
/** カードの上下に空ける幅 */
const GAP = 12;
const seen = (box: HTMLElement, el: HTMLElement): boolean => {
  const a = box.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  return b.top < a.bottom - 20 && b.bottom > a.top + 20;
};

/** カードの下の端まで見えるように、足りない分だけ下へ動かす */
const showWhole = (box: HTMLElement, card: HTMLElement): void => {
  const bottom = card.offsetTop + card.offsetHeight + GAP - box.clientHeight;
  box.scrollTop = Math.max(box.scrollTop, Math.min(bottom, card.offsetTop - GAP));
};

interface Props {
  view: View;
  project: ProjectView;
  /** 「新しい依頼」を押した直後。入力欄へ移り、新しい依頼として書き始める */
  composing?: boolean;
  onComposed?: () => void;
  jump?: Jump;
  /** 詳細パネルを開いているか */
  paned?: boolean;
  /** 狭い画面で、詳細か左の欄が会話を隠している。その間に届いた返事は、見たことにしない */
  covered?: boolean;
  onPane?: () => void;
  onOpen?: Open;
  /** 答えた後に、すぐ新しい内容を取りに行く */
  onAnswered?: () => void;
  onAddPlace?: () => void;
  /** 構成の図を、詳細に出す */
  onStructure?: () => void;
  /** 検索で選んだ発言。見せたら、onSoughtで戻す */
  seek?: string;
  onSought?: () => void;
  /** 依頼を、詳細に出す。番号があれば、その依頼まで移る */
  onMore?: (job?: string) => void;
}

/** 発言のメニューに入れるもの。詳細で開けるものだけ */
const itemsFor = (
  { requests, tasks, forks }: Record<'requests' | 'tasks' | 'forks', readonly string[]>,
  { job, to }: Target,
  task: string | undefined,
): readonly SayItem[] => [
  ...(job !== undefined && requests.includes(job)
    ? [['request', '依頼の詳細を開く'] as const]
    : []),
  ...(task !== undefined && tasks.includes(task) ? [['task', '作業の詳細を開く'] as const] : []),
  ...(forks.includes(to.id) ? [['aside', 'ここから分けて相談'] as const] : []),
];

const nothing = (): void => undefined;
const FRESH = 'fresh';
/** 送り先を選ばない。続きか新しい依頼かは、メインセッションが決める */
const AUTO = '';

/** 短い返事の相手にする計画。どれへの返事か分からない時は、相手にしない */
function planFor(view: View, project: string, to: string): Plan | undefined {
  if (to === FRESH) return undefined;
  const all = view.plans.filter((p) => p.project === project && (to === AUTO || p.job === to));
  const proposed = all.filter((p) => p.state === 'proposed');
  const waits = proposed.length > 0 ? proposed : all.filter(isGoing);
  return waits.length === 1 ? waits[0] : undefined;
}

/** 何として送信するか */
function sendNote(to: string, title: string | undefined): string {
  if (to === AUTO) return '続きか新しい依頼かは、メインセッションが判断します。';
  return title === undefined
    ? '新しい依頼として送信します。'
    : `依頼「${title}」への指示として送信します。`;
}

/** 送信した文が、いつメインセッションに渡るか。右の詳細の入力欄と同じことを書く */
const WHEN: Record<ProjectView['main'], string> = {
  idle: '',
  running: '今の応答が終わった後に渡します。',
  stopped: '送信すると、メインセッションが続きから再開します。',
};

/** 返信先のカードについて、短い返事が何になるか */
function cardNote(view: View, turn: Turn | undefined): string {
  if (turn === undefined) return '';
  if (turn.kind === 'question') return 'この質問への回答になります。';
  if (turn.kind === 'task' || turn.kind === 'ask')
    return '返信では、許可や承認になりません。答える時は、カードのボタンを押してください。';
  const plan = view.plans.find((p) => p.id === turn.id);
  if (plan?.state === 'paused') return '「続けて」とだけ書くと、この計画を再開します。';
  if (plan?.state !== 'proposed') return '';
  return plan.steps.some((s) => s.look !== null)
    ? '初めて使うフォルダがあるため、承認はカードのボタンで行います。'
    : '「はい」とだけ書くと、この計画を承認します。';
}

/** 返信を、何として送信するか */
function replyNote(tied: Job | undefined, to: string, title: string | undefined): string {
  if (tied?.over !== undefined)
    return `終わった依頼「${tied.title}」の続きとして、返信を送信します。`;
  if (title !== undefined) return `依頼「${title}」への返信として送信します。`;
  return to === AUTO
    ? `返信として送信します。${sendNote(AUTO, undefined)}`
    : '返信の内容で、新しい依頼として送信します。';
}

export function Chat({
  view: latest,
  project,
  composing = false,
  onComposed = nothing,
  jump,
  paned = false,
  covered = false,
  onPane = nothing,
  onOpen = nothing,
  onAnswered = nothing,
  onAddPlace = nothing,
  onStructure = nothing,
  onMore = nothing,
  seek = '',
  onSought = nothing,
}: Props): ReactNode {
  const action = useAction();
  /** 応答の停止。断られても、入力欄の誤りにはしない */
  const stopping = useAction();
  const past = usePast(latest, project.id);
  const { view } = past;
  const open = sendTargets(view, project);
  const form = useRef<HTMLFormElement>(null);
  const [text, setText, sent] = useDraft(`say:${project.id}`);
  /** 送り先。空、新しい依頼、進行中の依頼の番号のどれか */
  const [mode, setMode] = useDraft(`mode:${project.id}`);
  // 1つずつ確認する任せ方では、書いていなければ、いちばん新しい依頼への指示になる
  const newest = requestsIn(project).findLast((j) => open.some((r) => r.job.id === j.id));
  const usual = project.pace === 'each' ? (newest?.id ?? AUTO) : AUTO;
  const known = mode === FRESH || open.some((r) => r.job.id === mode);
  /** 返信先。送り先の依頼が分かる時は、選んだ送り先より優先する */
  const [packed, setPacked, answeredTo] = useDraft(`reply:${project.id}`);
  const chosen = unpackTarget(packed);
  const spot = chosen === null ? null : spotOf(chosen.to, view.msgs, turnsOf(view, project.id));
  const replied =
    spot !== null && 'turn' in spot ? view.turns.find((t) => t.id === spot.turn) : undefined;
  const source =
    spot !== null && 'message' in spot ? view.msgs.find((m) => m.id === spot.message) : undefined;
  // どの依頼の発言かは、選んだ後で分かることがある
  const about =
    replied?.job ?? (source === undefined ? undefined : jobOf(source, view.tasks)) ?? chosen?.job;
  const tied = requestsIn(project).find((j) => about !== undefined && j.id === about);
  const to = tied?.id ?? (open.length === 0 ? FRESH : known ? mode : usual);
  const toInput = (): void => form.current?.querySelector('textarea')?.focus();
  // 押されたことは、次に描く時に受け取る。入力欄へは、描いた後に移る
  if (composing && mode !== FRESH) setMode(FRESH);
  if (composing && packed !== '') setPacked('');
  useEffect(() => {
    if (!composing) return;
    form.current?.querySelector('textarea')?.focus();
    onComposed();
  }, [composing, onComposed]);
  const attaching = useAttaching(project.id);
  const dropping = useDropping(attaching.add);
  const foot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 返信先の分だけ高くなる。低い画面でも、送信のボタンまで見せる
    if (packed !== '' && foot.current !== null) foot.current.scrollTop = foot.current.scrollHeight;
  }, [packed]);
  const answers = useRef('');
  const log = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{
    target: Target;
    task: string | undefined;
    at: DOMRect;
    side: 'start' | 'end';
  } | null>(null);
  /** 分けた相談の窓。空なら、今の会話の最後から。閉じていればnull */
  const [asideAt, setAsideAt] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [cursor, setCursor] = useState('');
  /** いちばん下を追いかける */
  const stick = useRef(true);
  /** もう出してあるカード */
  const shown = useRef<ReadonlySet<string>>(new Set());
  /** 人が最後に送る操作をした時刻。画面が動かした分と区別する */
  const hand = useRef(Number.NEGATIVE_INFINITY);
  const touched = (): void => {
    hand.current = performance.now();
  };
  /** 前の会話を足す前の、読んでいた所。下の端からの距離で覚える */
  const held = useRef<number | null>(null);
  const front = useFront() && !covered;
  const line = useNewLine(project, front);
  useSeen(project, front, view.msgs);
  /** もう見せた線。1回だけ、そこから読めるようにする */
  const landed = useRef<string | undefined>(undefined);
  /** 下に、まだ見えていない会話が続いている */
  const [above, setAbove] = useState(false);
  const first = view.msgs[0]?.id;
  useLayoutEffect(() => {
    const box = log.current;
    if (box === null || held.current === null) return;
    box.scrollTop = box.scrollHeight - held.current;
    held.current = null;
  }, [first]);
  const [settling, setSettling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const canAside = TOOLS[toolOf(view, project)].can.aside;
  const turns = turnsOf(view, project.id);
  const waiting = pressing(turns).length;
  // 入力や、途中の返事が届くたびに、長い会話の全部を描き直さないようにする
  const items = useSame(timeline(view.msgs, turns));
  const firstNew = freshFrom(view.msgs, line.id);
  const jobs = useSame(Object.fromEntries(view.tasks.map((t) => [t.id, t.job])));
  const details = useMemo(() => {
    const requests = worksOf(view, project).flatMap((w) => (w.job === undefined ? [] : [w.job.id]));
    return { requests, tasks: view.tasks.map((t) => t.id), forks: project.forks ?? [] };
  }, [view, project]);
  // 途中の文は、メインセッションが考えている間だけ見せる。終わった返答は会話の記録に入っている
  const live = project.main === 'running' ? withoutHalf(withoutBlock(view.main?.live ?? '')) : '';
  const { thought } = view.main ?? {};
  const recorded = new Set(
    view.msgs.slice(-RECENT).flatMap((m) => subsIn(m.marks).map((t) => t.id)),
  );
  const subs =
    project.main === 'running'
      ? (view.main?.subs ?? []).filter(isSub).filter((t) => !recorded.has(t.id))
      : [];
  // 記録に入ったすぐ後は、両方に同じものがある
  const thinking =
    project.main === 'running' && view.msgs.every((m) => m.thought !== thought?.id)
      ? thought
      : undefined;
  const isThinking = thinking !== undefined;
  /** 始め方の案内を出している。案内は上から読む */
  const guiding = settingUp(view, project);
  /** メニューを開いている間は、押そうとしている発言を動かさない */
  const choosing = menu !== null;
  const shape = items
    .map((i) => (i.kind === 'quiet' ? `${i.id}+${i.messages.length}` : i.id))
    .join(' ');
  useLayoutEffect(() => {
    const box = log.current;
    // 前の会話を読んでいる間は、勝手に動かさない
    if (box === null || !stick.current || guiding || choosing) return;
    const cards = [...box.querySelectorAll<HTMLElement>('.turn')];
    const known = shown.current;
    shown.current = new Set(cards.map((c) => c.id));
    // 前から出ているカードが見えていれば、その場に留まる。押す直前に動かさない
    const staying = cards.find((c) => known.has(c.id) && seen(box, c));
    if (staying !== undefined) {
      // ボタンがまだ見えていなければ、押せる所まで出す。見出しより上は隠さない
      if (!staying.contains(document.activeElement)) showWhole(box, staying);
      return;
    }
    box.scrollTop = box.scrollHeight;
    // 残りのカードがあれば、いちばん古いものから見せる
    const oldest = cards.find((c) => !c.classList.contains('calm'));
    if (oldest !== undefined && box.scrollHeight > box.clientHeight) {
      box.scrollTop = Math.min(box.scrollTop, oldest.offsetTop - GAP);
      return;
    }
    // 見ていない返事が長ければ、その初めから読めるようにして、後は動かさない
    const from = box.querySelector<HTMLElement>('.new-line');
    if (from === null || landed.current === line.id) return;
    box.scrollTop = Math.min(box.scrollTop, from.offsetTop - GAP);
    const isLong = leftOf(box) >= NEAR;
    if (isLong) stick.current = false;
    if (isLong || front) landed.current = line.id;
  }, [shape, live, isThinking, subs.length, project.main, guiding, choosing, line.id, front]);
  useEffect(() => {
    const box = log.current;
    if (box === null) return undefined;
    const body = box.firstElementChild;
    // 送らなくても、会話が増えたり、入力欄が高くなったりすると、下に続く長さは変わる
    const watch = new ResizeObserver(() => setAbove(leftOf(box) > FAR));
    watch.observe(box);
    if (body !== null) watch.observe(body);
    return () => watch.disconnect();
  }, []);
  const measure = useCallback((): void => {
    const box = log.current;
    if (box !== null) stick.current = leftOf(box) < NEAR;
  }, []);
  const show = useCallback((to: Selected | null, focus: boolean, turn?: string): void => {
    const box = log.current;
    const cards = [...(box?.querySelectorAll<HTMLElement>('.turn') ?? [])];
    const card =
      cards.find((c) => turn !== undefined && c.id === `turn-${turn}`) ??
      (to === null
        ? (cards.find((c) => !c.classList.contains('calm')) ?? cards[0])
        : cards.find((c) => c.dataset['of'] === to));
    if (box === null || card === undefined) return;
    box.scrollTop = card.offsetTop - GAP;
    if (focus) card.querySelector<HTMLElement>('[data-turn]')?.focus({ preventScroll: true });
  }, []);
  const asked = jump?.count ?? 0;
  const { to: target = null, focus = false, turn: wanted } = jump ?? {};
  const jumped = useRef(0);
  useEffect(() => {
    if (asked === jumped.current) return;
    jumped.current = asked;
    show(target, focus, wanted);
  }, [asked, target, focus, wanted, show]);
  const toEnd = (): void => {
    const box = log.current;
    if (box === null) return;
    stick.current = true;
    box.scrollTop = box.scrollHeight;
    box.focus({ preventScroll: true });
  };
  /** カードが動いた直後は、少しの間、どのカードも押せなくする */
  const hold = useCallback((): void => {
    setSettling(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSettling(false), HOLD_MS);
  }, []);
  // 詳細やほかの画面で答えた時、Kiroが取り下げた時、提案を破棄した時にも、下のカードは上がる
  const cardIds = items.flatMap((i) => (i.kind === 'card' ? [i.id] : [])).join('\n');
  const stood = useRef(cardIds);
  useLayoutEffect(() => {
    const old = stood.current;
    stood.current = cardIds;
    if (old !== cardIds && shifted(old.split('\n'), cardIds.split('\n'))) hold();
  }, [cardIds, hold]);
  const answered = useCallback((): void => {
    // 縮んだ分だけ下のカードが上がる。続けて押した時に、読んでいないカードを押さないようにする
    hold();
    // 入力欄に書いている時は、そのままにする
    const now = document.activeElement;
    if (now === document.body || (now !== null && log.current?.contains(now) === true)) {
      log.current?.focus({ preventScroll: true });
    }
    onAnswered();
  }, [onAnswered, hold]);
  const send = async (): Promise<void> => {
    if (action.busy || attaching.sending > 0 || text.trim() === '') return;
    stick.current = true;
    line.clear();
    // 答え終わったカードは、その記録の1行を返信先にする
    const reply = spot === null ? chosen?.to.id : 'turn' in spot ? spot.turn : spot.message;
    const args = {
      project: project.id,
      text,
      ...(to === FRESH && open.length > 0 ? { fresh: true } : {}),
      ...(to === FRESH || to === AUTO ? {} : { job: to }),
      ...(answers.current === '' || reply !== undefined ? {} : { plan: answers.current }),
      ...(reply === undefined ? {} : { reply }),
      ...(attaching.files.length === 0 ? {} : { files: attaching.files.map((f) => f.id) }),
    };
    if ((await action.run('say', args)) === null) return;
    sent(text);
    attaching.sent(args.files ?? []);
    answeredTo(packed);
    setMode('');
  };
  const stop = async (): Promise<void> => {
    await stopping.run('stopMain', { project: project.id });
  };
  /** 書き始めた時に見ていた計画。途中で入れ替わっても、新しい計画への返事にしない */
  const write = (next: string): void => {
    if (text.trim() === '') {
      answers.current = planFor(view, project.id, to)?.id ?? '';
    }
    setText(next);
  };
  const choose = (next: string): void => {
    setMode(next);
    answers.current = planFor(view, project.id, next)?.id ?? '';
    toInput();
  };
  const reachable = items.flatMap((i) =>
    i.kind === 'card'
      ? canReply(i.turn)
        ? [i.id]
        : []
      : [i.kind === 'quiet' ? (i.messages.at(-1)?.id ?? '') : i.id],
  );
  const closeMenu = useCallback((): void => {
    setMenu(null);
    opener.current?.focus({ preventScroll: true });
  }, []);
  /** 発言かカードを、会話の中ほどに出して、キーボードの位置も移す */
  const reveal = (id: string): void => {
    const box = log.current;
    const el = document.getElementById(id);
    if (box === null || el === null) return;
    for (let fold = el.closest('details'); fold !== null;) {
      fold.open = true;
      fold = fold.parentElement?.closest('details') ?? null;
    }
    stick.current = false;
    const [frame, body] = [box.getBoundingClientRect(), el.getBoundingClientRect()];
    // 長い発言は、初めから見せる
    box.scrollTop += body.top - frame.top - Math.max(GAP, (frame.height - body.height) / 2);
    (el.querySelector<HTMLElement>('[data-turn]') ?? el).focus({ preventScroll: true });
  };
  const go = (to: ReplyTo): void => {
    const at = spotOf(to, view.msgs, turns);
    if (at !== null) reveal('turn' in at ? `turn-${at.turn}` : placeOf(at.message));
  };
  /** 検索で選んだ発言が、会話に見つからなかった */
  const [missed, setMissed] = useState(false);
  useSeek(
    seek,
    past,
    (id) => {
      setMissed(false);
      reveal(id);
    },
    onSought,
    () => setMissed(true),
  );
  const menuOf = (target: Target, task: string | undefined): readonly SayItem[] =>
    itemsFor(details, target, task);
  const calls = useCalls({
    onReply: (target: Target) => {
      setPacked(packTarget(target));
      toInput();
    },
    onMenu: (target: Target, task: string | undefined, button: HTMLButtonElement) => {
      opener.current = button;
      const [at, box] = [button, log.current ?? button].map((e) => e.getBoundingClientRect());
      if (at === undefined || box === undefined) return;
      // 左のツリーに重ならないよう、左寄りのボタンからは右へ広げる
      const side = at.left < box.left + box.width / 2 ? 'start' : 'end';
      setMenu({ target, task, at, side });
    },
    onGo: go,
  });
  const state = useSame({
    stop: reachable.includes(cursor) ? cursor : (reachable.at(-1) ?? ''),
    open: menu?.target.to.id ?? null,
    details,
    turns,
  });
  const { msgs } = view;
  const replying = useMemo(
    () => ({
      stop: state.stop,
      onStop: setCursor,
      open: state.open,
      menuOf: (target: Target, task: string | undefined) => itemsFor(state.details, target, task),
      has: (to: ReplyTo) => spotOf(to, msgs, state.turns) !== null,
      ...calls,
    }),
    [state, msgs, calls],
  );
  const title = tied?.title ?? open.find((r) => r.job.id === to)?.job.title;
  // 計画のカードへの短い返事は、アプリがその場で受け取る
  const toPlan = replied !== undefined && view.plans.some((p) => p.id === replied.id);
  const spaces = view.places.filter((p) => p.project === project.id).map((p) => p.name);
  return (
    <main className="talk" aria-label="メインセッション" {...dropping.on}>
      {dropping.over ? <p className="drop-here">ここに放すと、添付します</p> : null}
      <header className="talk-top">
        <h1>メインセッション</h1>
        <span className="mut one-line">{project.name}</span>
        {guiding ? null : (
          <button
            type="button"
            className="link one-line spaces"
            title={spaces.length === 0 ? '構成の図を表示' : `構成の図を表示: ${spaces.join('、')}`}
            onClick={onStructure}
          >
            ワークスペース: {spaces.length === 0 ? 'なし' : spaces.join('、')}
          </button>
        )}
        <span className="far" />
        {guiding && !paned ? null : (
          <button type="button" className="tab" aria-expanded={paned} onClick={onPane}>
            <PanelRight size={16} aria-hidden="true" />
            詳細
          </button>
        )}
      </header>
      <MissingBand project={project} places={view.places.filter((p) => p.project === project.id)} />
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 人が送った時だけ、追いかけるのをやめる */}
      <div
        className="messages"
        ref={log}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 長い会話を、キーボードでも送れるようにする
        tabIndex={0}
        role="log"
        aria-label="会話の記録"
        onWheel={touched}
        onTouchMove={touched}
        onPointerDown={touched}
        onKeyDown={touched}
        onScroll={(e) => {
          const box = e.currentTarget;
          setAbove(leftOf(box) > FAR);
          if (leftOf(box) < NEAR) stick.current = true;
          else if (performance.now() - hand.current < 1000) stick.current = false;
        }}
      >
        <div className="talk-body">
          {guiding ? (
            <Start
              view={view}
              project={project}
              onAddPlace={onAddPlace}
              onPick={(example) => {
                write(added(text, example));
                toInput();
              }}
            />
          ) : null}
          {view.older === 0 ? null : (
            <div className="older">
              <span className="mut">これより古い会話が{view.older}件あります。</span>
              <Button
                small
                disabled={past.busy}
                onClick={() => {
                  stick.current = false;
                  const box = log.current;
                  held.current = box === null ? null : box.scrollHeight - box.scrollTop;
                  void past.load();
                }}
              >
                前の会話を表示
              </Button>
              <Alert>{past.error}</Alert>
            </div>
          )}
          <ReadingContext value={measure}>
            <ReplyContext value={replying}>
              <SettlingContext value={settling}>
                <ol className={settling ? 'plain settling' : 'plain'}>
                  {items.map((i) => (
                    <Fragment key={i.id}>
                      {i.id === firstNew ? <li className="new-line">ここから新しい返事</li> : null}
                      {i.kind === 'quiet' ? (
                        <Quiet messages={i.messages} jobs={jobs} onOpen={onOpen} />
                      ) : i.kind === 'message' ? (
                        <Bubble m={i.message} jobs={jobs} onOpen={onOpen} />
                      ) : (
                        <TurnCard
                          view={view}
                          project={project}
                          turn={i.turn}
                          onDone={answered}
                          onOpen={onOpen}
                        />
                      )}
                    </Fragment>
                  ))}
                  {thinking === undefined ? null : (
                    <li>
                      <Thought key={thinking.id} {...thinking} />
                    </li>
                  )}
                  {subs.length === 0 ? null : (
                    <li>
                      <Subs tools={subs} />
                    </li>
                  )}
                  {live === '' ? null : (
                    <li className="said">
                      <Reply top={2}>{live}</Reply>
                    </li>
                  )}
                </ol>
              </SettlingContext>
            </ReplyContext>
          </ReadingContext>
        </div>
        {above && !guiding ? (
          <div className="to-end">
            <button
              type="button"
              aria-label="いちばん下へ移動"
              title="いちばん下へ移動"
              onClick={toEnd}
            >
              <ArrowDown size={16} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
      {menu === null ? null : (
        <Menu
          at={menu.at}
          side={menu.side}
          name={menu.target.to.text}
          items={menuOf(menu.target, menu.task)}
          onClose={closeMenu}
          onPick={(item) => {
            // 詳細を開いた後も、押した発言のボタンに、キーボードの位置を戻す。依頼の時は、詳細の側がその依頼へ移す
            closeMenu();
            if (item === 'aside') setAsideAt(menu.target.to.id);
            else if (item === 'task') onOpen(menu.task ?? '');
            else onMore(menu.target.job);
          }}
        />
      )}
      {asideAt === null ? null : (
        <AsideDialog
          project={project}
          at={asideAt}
          onInsert={(more) => {
            write(added(text, more));
            toInput();
          }}
          onClose={() => setAsideAt(null)}
        />
      )}
      <div className="talk-foot" ref={foot}>
        <QuietNotice view={view} project={project} />
        <div className="foot-rows">
          <RequestStrip view={view} project={project} onOpen={onOpen} onMore={onMore} />
          <FlowLines view={view} project={project} onOpen={onOpen} onMore={() => onMore()} />
          {project.main === 'running' ? (
            <p className="with-button thinking">
              <span>
                <StateIcon mark="run" /> メインセッションが応答しています
              </span>
              <Button small disabled={stopping.busy} onClick={() => void stop()}>
                応答を停止
              </Button>
            </p>
          ) : null}
          <Alert>{stopping.error}</Alert>
          {missed ? (
            <p className="with-button">
              <output>この発言は見つかりませんでした。削除されたか、古くて残っていません。</output>
              <Button small onClick={() => setMissed(false)}>
                閉じる
              </Button>
            </p>
          ) : null}
          {waiting === 0 ? null : (
            <p className="with-button waiting">
              <span>
                <CircleAlert size={16} aria-hidden="true" /> 確認が必要です: {waiting}件
              </span>
              <Button small label="いちばん古いものへ移動" onClick={() => show(null, true)}>
                <ArrowUp size={16} aria-hidden="true" />
                移動
              </Button>
            </p>
          )}
        </div>
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 入力欄のEscで、返信をキャンセルする */}
        <form
          className="composer"
          ref={form}
          onPaste={(e) => {
            const files = filesPasted(e);
            if (files.length === 0) return;
            e.preventDefault();
            attaching.add(files);
          }}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          onKeyDown={(e) => {
            const { isComposing, keyCode } = e.nativeEvent;
            // 日本語の変換を取り消すEscと、選ぶ欄を閉じるEscでは、キャンセルしない
            if (e.key !== 'Escape' || isComposing || keyCode === 229) return;
            if (chosen === null || !(e.target instanceof HTMLTextAreaElement)) return;
            e.preventDefault();
            setPacked('');
          }}
        >
          {chosen === null ? null : (
            <ReplyBand
              to={chosen.to}
              onCancel={() => {
                setPacked('');
                toInput();
              }}
            />
          )}
          <Field
            label="メインセッションに依頼や指示を入力"
            placeholder="依頼や指示を入力"
            rows={2}
            onSend={() => void send()}
            hint={
              chosen === null
                ? `${sendNote(to, title)}${WHEN[project.main]}`
                : `${replyNote(tied, to, title)}${cardNote(view, replied)}${toPlan ? '' : WHEN[project.main]}`
            }
            value={text}
            onChange={write}
            error={action.errorOf('text') ?? action.general() ?? undefined}
          />
          <Attachments project={project.id} attaching={attaching} />
          {attaching.files.length > 0 && text.trim() === '' ? (
            <p className="mut">ファイルだけでは送信できません。文も入力してください。</p>
          ) : null}
          <div className="actions">
            <AttachButton onAdd={attaching.add} />
            <KitButton
              project={project.id}
              onInsert={(more) => {
                write(added(text, more));
                toInput();
              }}
            />
            {canAside ? <AsideButton onOpen={() => setAsideAt('')} /> : null}
            <AutoSwitch view={view} project={project} />
            <SkipSwitch project={project} />
            {tied !== undefined ? (
              <p className="send-to">
                送り先 <b className="one-line">{tied.title}</b>
              </p>
            ) : open.length === 0 ? null : (
              <label className="send-to">
                送り先
                <select value={to} onChange={(e) => choose(e.target.value)}>
                  {project.pace === 'each' ? null : <option value={AUTO}>自動で判断</option>}
                  {open.map(({ job }) => (
                    <option key={job.id} value={job.id}>
                      {job.title}
                    </option>
                  ))}
                  <option value={FRESH}>新しい依頼</option>
                </select>
              </label>
            )}
            <span className="far" />
            <Button
              type="submit"
              disabled={action.busy || attaching.sending > 0 || text.trim() === ''}
            >
              <SendHorizontal size={16} aria-hidden="true" />
              送信
            </Button>
          </div>
        </form>
      </div>
    </main>
  );
}
