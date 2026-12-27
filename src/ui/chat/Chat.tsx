// 画面の中央。メインセッションとの会話。確認が必要なものも、起きた順にカードで並べ、その場で答える。
import { ArrowUp, CircleAlert, PanelRight, SendHorizontal } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Message, ProjectView, TaskView, Turn, View } from '../../shared/types.ts';
import { currentJob } from '../../shared/states.ts';
import { nameIn, timeline } from '../../shared/timeline.ts';
import {
  FinishCard,
  MainQuestionCard,
  MainStoppedCard,
  ReplyCard,
  StoppedCard,
} from './AnswerCards.tsx';
import { AutoSwitch } from './Auto.tsx';
import { useAction } from '../common/client.ts';
import { StateIcon } from '../common/icons.tsx';
import { Button, CardOwner, Care, clock, Field, Fold, PlaceTag, Prose } from '../common/parts.tsx';
import { HOLD_MS, PermitCard, SettlingContext } from './PermitCard.tsx';
import { ResultCard } from './ResultCard.tsx';
import { MAIN, placeName, turnsOf } from '../common/select.ts';
import type { Selected } from '../common/select.ts';
import { StartCard } from './StartCard.tsx';

/** 書きかけの枠は見せない */
export const withoutBlock = (live: string): string =>
  live.replace(/```(manager|report)[\s\S]*$/, '').trim();

/** 会話の中で見せたいカード。countが増えるたびに、そこへ動く */
export interface Jump {
  /** 作業の番号か、メインセッション。nullなら、いちばん古いカード */
  to: Selected | null;
  /** 見出しまで移る。左のツリーから開いた時は、ツリーに残す */
  focus: boolean;
  count: number;
}

type Open = (task: string) => void;

/** 出来事の文。作業の名前から、詳細を開ける */
function EventText({ m, onOpen }: { m: Message; onOpen: Open }): ReactNode {
  const { task } = m;
  const [first = '', ...rest] = m.text.split('\n');
  const parts = task === undefined ? null : nameIn(first);
  const line =
    parts === null || task === undefined ? (
      <Prose>{first}</Prose>
    ) : (
      <>
        {parts.before}
        <button type="button" className="link" onClick={() => onOpen(task)}>
          {parts.name}
        </button>
        <Prose>{parts.after}</Prose>
      </>
    );
  return (
    <>
      <p className="lines">{line}</p>
      {rest.length === 0 ? null : (
        <Fold title="続きを表示">
          <p className="lines">
            <Prose>{rest.join('\n')}</Prose>
          </p>
        </Fold>
      )}
    </>
  );
}

function Bubble({ m, onOpen }: { m: Message; onOpen: Open }): ReactNode {
  if (m.who === 'user') {
    return (
      <li className="me">
        <span className="sr">あなた: </span>
        <p className="lines">
          <Prose>{m.text}</Prose>
        </p>
        <time dateTime={m.at}>{clock(m.at)}</time>
      </li>
    );
  }
  if (m.who === 'main') {
    return (
      <li className="said">
        <span className="sr">メインセッション: </span>
        {m.bad === '' ? null : <Care>{m.bad}</Care>}
        <p className="lines">
          <Prose>{m.text}</Prose>
        </p>
        <time dateTime={m.at}>{clock(m.at)}</time>
      </li>
    );
  }
  const chosen = m.asked !== undefined;
  return (
    <li className={chosen ? 'event chosen' : 'event'}>
      {chosen ? <StateIcon mark="done" /> : null}
      <div>
        <EventText m={m} onOpen={onOpen} />
      </div>
      <time dateTime={m.at}>{clock(m.at)}</time>
    </li>
  );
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
  const place = view.places.find((p) => p.id === task.place) ?? null;
  const area = view.areas.find((a) => a.id === task.area) ?? null;
  const name = placeName(task, view.places);
  const shared = { task, onDone };
  const open = (): void => onOpen(task.id);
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
          <ResultCard {...shared} place={place} area={area} onOpen={open} />
        </>
      );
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
  const area = view.areas.find((a) => a.id === task?.area);
  const place = view.places.find((p) => p.id === task?.place);
  const card = { project, onDone };
  const owner = useId();
  return (
    <li className="turn" id={`turn-${turn.id}`} data-of={turn.task ?? MAIN}>
      <p className="meta">
        {task === undefined ? (
          'メインセッション'
        ) : (
          <>
            <b id={owner}>{task.title}</b>
            <PlaceTag>{placeName(task, view.places)}</PlaceTag>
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
      </p>
      <CardOwner value={task === undefined ? undefined : owner}>
        {ask !== undefined ? (
          <PermitCard ask={ask} place={area?.cwd ?? place?.dir ?? project.dir} onDone={onDone} />
        ) : task !== undefined ? (
          <TaskCard view={view} project={project} task={task} onDone={onDone} onOpen={onOpen} />
        ) : turn.id.endsWith('-question') ? (
          <MainQuestionCard key={turn.title} {...card} />
        ) : turn.id.endsWith('-finish') ? (
          <FinishCard {...card} />
        ) : (
          <MainStoppedCard {...card} />
        )}
      </CardOwner>
    </li>
  );
}

/** 最初の依頼を送るまでの案内 */
function Start(): ReactNode {
  return (
    <section className="stack calm">
      <h2>依頼を入力してください</h2>
      <ol className="steps">
        <li>
          <h3>依頼を送信する</h3>
          <p>してほしいことと、使うフォルダのパスを、下の入力欄に書いて送信します。</p>
        </li>
        <li>
          <h3>作業を確認して開始する</h3>
          <p>
            メインセッションが提案した作業が、この会話に表示されます。開始するまで何も変更しません。
          </p>
        </li>
        <li>
          <h3>許可と結果を確認する</h3>
          <p>
            コマンドの許可、質問、変更の結果にも、この会話の中で答えます。差分とKiroとのやり取りは、右の「詳細」で確認できます。
          </p>
        </li>
      </ol>
    </section>
  );
}

const NEAR = 60;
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
  /** 増えるたびに、入力欄へ移る */
  composing?: number;
  jump?: Jump;
  /** 詳細パネルを開いているか */
  paned?: boolean;
  onPane?: () => void;
  onOpen?: Open;
  /** 答えた後に、すぐ新しい内容を取りに行く */
  onAnswered?: () => void;
}

const nothing = (): void => undefined;

export function Chat({
  view,
  project,
  composing = 0,
  jump,
  paned = false,
  onPane = nothing,
  onOpen = nothing,
  onAnswered = nothing,
}: Props): ReactNode {
  const action = useAction();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (composing > 0) form.current?.querySelector('textarea')?.focus();
  }, [composing]);
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);
  /** いちばん下を追いかける */
  const stick = useRef(true);
  /** もう出してあるカード */
  const shown = useRef<ReadonlySet<string>>(new Set());
  /** 人が最後に送る操作をした時刻。画面が動かした分と区別する */
  const hand = useRef(Number.NEGATIVE_INFINITY);
  const touched = (): void => {
    hand.current = performance.now();
  };
  const [settling, setSettling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const turns = turnsOf(view, project.id);
  const items = timeline(view.msgs, turns);
  // 途中の文は、メインセッションが考えている間だけ見せる。終わった返答は会話の記録に入っている
  const live = project.main === 'running' ? withoutBlock(view.main?.live ?? '') : '';
  const shape = items.map((i) => i.id).join(' ');
  useLayoutEffect(() => {
    const box = log.current;
    // 前の会話を読んでいる間は、勝手に動かさない
    if (box === null || !stick.current) return;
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
    const [oldest] = cards;
    if (oldest !== undefined && box.scrollHeight > box.clientHeight) {
      box.scrollTop = Math.min(box.scrollTop, oldest.offsetTop - GAP);
    }
  }, [shape, live, project.main]);
  const show = useCallback((to: Selected | null, focus: boolean): void => {
    const box = log.current;
    const cards = [...(box?.querySelectorAll<HTMLElement>('.turn') ?? [])];
    const card = to === null ? cards[0] : cards.find((c) => c.dataset['of'] === to);
    if (box === null || card === undefined) return;
    box.scrollTop = card.offsetTop - GAP;
    if (focus) card.querySelector<HTMLElement>('[data-turn]')?.focus({ preventScroll: true });
  }, []);
  const asked = jump?.count ?? 0;
  const { to = null, focus = false } = jump ?? {};
  const jumped = useRef(0);
  useEffect(() => {
    if (asked === jumped.current) return;
    jumped.current = asked;
    show(to, focus);
  }, [asked, to, focus, show]);
  const answered = useCallback((): void => {
    // 縮んだ分だけ下のカードが上がる。続けて押した時に、読んでいないカードを押さないようにする
    setSettling(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSettling(false), HOLD_MS);
    // 入力欄に書いている時は、そのままにする
    const now = document.activeElement;
    if (now === document.body || (now !== null && log.current?.contains(now) === true)) {
      log.current?.focus({ preventScroll: true });
    }
    onAnswered();
  }, [onAnswered]);
  const send = async (): Promise<void> => {
    if (action.busy || text.trim() === '') return;
    stick.current = true;
    if ((await action.run('say', { project: project.id, text })) !== null) setText('');
  };
  const stop = async (): Promise<void> => {
    await action.run('stopMain', { project: project.id });
  };
  const begun = view.msgs.some((m) => m.who === 'user' && m.to === 'main');
  const examples = begun ? [] : view.examples;
  const job = currentJob(project, view.tasks);
  return (
    <main className="talk" aria-label="メインセッション">
      <header className="talk-top">
        <h1>メインセッション</h1>
        <span className="mut one-line">{project.name}</span>
        <span className="far" />
        <button type="button" className="tab" aria-expanded={paned} onClick={onPane}>
          <PanelRight size={16} aria-hidden="true" />
          詳細
        </button>
      </header>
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
          if (box.scrollHeight - box.scrollTop - box.clientHeight < NEAR) stick.current = true;
          else if (performance.now() - hand.current < 1000) stick.current = false;
        }}
      >
        <div className="talk-body">
          {begun || turns.length > 0 ? null : <Start />}
          <SettlingContext value={settling}>
            <ol className={settling ? 'plain settling' : 'plain'}>
              {items.map((i) =>
                i.kind === 'message' ? (
                  <Bubble key={i.id} m={i.message} onOpen={onOpen} />
                ) : (
                  <TurnCard
                    key={i.id}
                    view={view}
                    project={project}
                    turn={i.turn}
                    onDone={answered}
                    onOpen={onOpen}
                  />
                ),
              )}
              {live === '' ? null : <li className="lines">{live}</li>}
            </ol>
          </SettlingContext>
        </div>
      </div>
      <div className="talk-foot">
        {project.main === 'running' ? (
          <p className="with-button thinking">
            <span>
              <StateIcon mark="run" /> メインセッションが応答しています
            </span>
            <Button small disabled={action.busy} onClick={() => void stop()}>
              応答を停止
            </Button>
          </p>
        ) : null}
        {turns.length === 0 ? null : (
          <p className="with-button waiting">
            <span>
              <CircleAlert size={16} aria-hidden="true" /> 確認が必要です: {turns.length}件
            </span>
            <Button small onClick={() => show(null, true)}>
              <ArrowUp size={16} aria-hidden="true" />
              いちばん古いものへ移動
            </Button>
          </p>
        )}
        {examples.length === 0 ? null : (
          <div className="stack">
            <h2>依頼の例</h2>
            {examples.map((e) => (
              <Button key={e} tone="quiet" onClick={() => setText(e)}>
                {e}
              </Button>
            ))}
          </div>
        )}
        <form
          className="composer"
          ref={form}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <Field
            label="メインセッションに依頼や指示を入力"
            rows={2}
            onSend={() => void send()}
            hint={
              job === null
                ? '新しい依頼として送信します。'
                : `進行中の依頼「${job.title}」への指示として送信します。`
            }
            value={text}
            onChange={setText}
            error={action.errorOf('text') ?? action.general() ?? undefined}
          />
          <div className="actions">
            <AutoSwitch view={view} project={project} />
            <span className="far" />
            <Button type="submit" disabled={action.busy || text.trim() === ''}>
              <SendHorizontal size={16} aria-hidden="true" />
              送信
            </Button>
          </div>
        </form>
      </div>
    </main>
  );
}
