// 詳細の「会話」。選んだセッションとのやり取りを1本に並べ、作業を止めずに、その場で指示を送る。
import {
  Check,
  CircleSlash,
  Hourglass,
  LoaderCircle,
  SendHorizontal,
  SkipForward,
  Square,
} from 'lucide-react';
import { useCallback, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { isLive, isOpen } from '../../shared/states.ts';
import { isQuiet, quietNote } from '../../shared/quiet.ts';
import { entriesOf, isUnread, wayText } from '../../shared/talk.ts';
import type { Entry } from '../../shared/talk.ts';
import type { Message, StepTalk, TaskView, ToolView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { StateIcon } from '../common/icons.tsx';
import { Alert, Button, Care, clock, duration, Field, Fold, Prose } from '../common/parts.tsx';
import { Reply } from '../common/Reply.tsx';
import { ReadingContext, Thought } from '../common/Thought.tsx';
import { OlderNote, useOlder } from './older.tsx';

/** いちばん下を見ているとみなす幅 */
const NEAR = 40;

const TOOL = {
  completed: { text: '完了', icon: Check },
  failed: { text: '拒否または失敗', icon: CircleSlash },
  left: { text: '途中で終了', icon: CircleSlash },
  in_progress: { text: '実行中', icon: LoaderCircle },
  pending: { text: '待機中', icon: Hourglass },
} as const;
const toolState = (s: string): (typeof TOOL)[keyof typeof TOOL] =>
  s === 'completed' || s === 'failed' || s === 'left' || s === 'in_progress'
    ? TOOL[s]
    : TOOL.pending;

function Tools({ tools }: { tools: readonly ToolView[] }): ReactNode {
  return (
    <ul className="plain tools" aria-label="Kiroの操作">
      {tools.map((t) => {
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
  );
}

function Order({ m, live }: { m: Message; live: boolean }): ReactNode {
  const way = wayText(m, live);
  return (
    <li className={isUnread(m) ? 'me unread' : 'me'}>
      {m.who === 'lead' ? (
        <span className="mut">メインセッションから</span>
      ) : (
        <span className="sr">あなた: </span>
      )}
      <p className="lines">
        <Prose>{m.text}</Prose>
      </p>
      <p className="mut way">
        <time dateTime={m.at}>{clock(m.at)}</time>
        {way === '' ? null : <span>{way}</span>}
      </p>
    </li>
  );
}

function Line({ entry, live }: { entry: Entry; live: boolean }): ReactNode {
  switch (entry.kind) {
    case 'text':
      return (
        <li className="said">
          <span className="sr">Kiro: </span>
          <Reply top={3}>{entry.text}</Reply>
          {entry.at === undefined ? null : <time dateTime={entry.at}>{clock(entry.at)}</time>}
        </li>
      );
    case 'thought':
      return (
        <li>
          <Thought {...entry.thought} />
        </li>
      );
    case 'tools':
      return (
        <li>
          <Tools tools={entry.tools} />
        </li>
      );
    case 'order':
      return <Order m={entry.message} live={live} />;
    case 'sent':
      return (
        <li className="event">
          <div>
            <Fold title="アプリがKiroに渡した文">
              <pre>{entry.message.text}</pre>
            </Fold>
          </div>
          <time dateTime={entry.message.at}>{clock(entry.message.at)}</time>
        </li>
      );
  }
}

/** 同時に実行できる数や、同じフォルダの作業が空くのを待っている */
const inLine = (task: TaskView): boolean => task.state === 'queued' || task.next !== undefined;

/** 今していること。止めるボタンも、ここに置く */
function Now({ task, step }: { task: TaskView; step: StepTalk | undefined }): ReactNode {
  const action = useAction();
  const waits = inLine(task);
  if (!isLive(task.state) && !task.checking && !waits) return null;
  const { act } = task;
  const stop = async (): Promise<void> => {
    await action.run('stop', { id: task.id });
  };
  const now = waits
    ? '順番を待っています'
    : task.asking
      ? '許可を待っています'
      : task.checking
        ? 'このアプリが、変更とテスト結果を検査しています'
        : task.state === 'preparing'
          ? '作業フォルダを準備し、Kiroを起動しています'
          : step !== undefined && step.state !== 'running'
            ? 'この段は終わり、ほかの段が進んでいます'
            : 'Kiroが作業を実行しています';
  return (
    <>
      <p className="with-button thinking">
        <span>
          <StateIcon mark={waits ? 'end' : task.asking ? 'you' : 'run'} /> {now}
        </span>
        <Button small disabled={action.busy} onClick={() => void stop()}>
          <Square size={12} aria-hidden="true" />
          停止
        </Button>
      </p>
      {waits && task.why !== '' ? <p className="mut">{task.why}</p> : null}
      {isQuiet(act) ? (
        <Care>
          {duration(act.quiet * 1000)}
          、Kiroから応答がありません。{act.stage === undefined ? null : quietNote(act)}
          続くようなら、停止してから再開してください。モデルは、ワークスペースの「モデルとエフォート」で変えられます。
        </Care>
      ) : null}
      <Alert>{action.error}</Alert>
    </>
  );
}

/** 待てない時に、今の操作を止めて渡す */
function Cut({ task, count }: { task: TaskView; count: number }): ReactNode {
  const action = useAction();
  if (count === 0 || task.talk?.canCut !== true) return null;
  const cut = async (): Promise<void> => {
    await action.run('cut', { id: task.id });
  };
  return (
    <>
      <p className="with-button waiting">
        <span>まだ読まれていない指示が{count}件あります。</span>
        <Button small disabled={action.busy} onClick={() => void cut()}>
          <SkipForward size={16} aria-hidden="true" />
          今の操作を止めて、すぐに渡す
        </Button>
      </p>
      <Alert>{action.error}</Alert>
    </>
  );
}

/** 送った指示が、いつKiroに読まれるか */
function hintFor(task: TaskView, step: StepTalk | undefined, away: boolean): string {
  if (inLine(task)) return '今ある指示に足して、始まる時に、まとめて渡します。';
  if (task.checking) return '検査が終わると送信できます。';
  if (!isLive(task.state)) return '送信すると、このセッションが続きを始めます。';
  const flowing = (task.talk?.steps.length ?? 0) > 0;
  if (step === undefined && flowing)
    return away
      ? 'ワークフローが終わった後に渡します。すぐに伝える時は、「会話」に切り替えて、段を選びます。'
      : 'ワークフローが終わった後に渡します。すぐに伝える時は、「会話の相手」で段を選びます。';
  if (step !== undefined && step.state !== 'running')
    return 'この段は動いていないため、ワークフローが終わった後に渡します。';
  if (task.talk?.steers === false)
    return 'このKiroは途中で受け取れないため、今の応答が終わった後に渡します。';
  return task.asking
    ? '作業を止めずに渡します。Kiroは、許可に答えた後に読みます。'
    : '作業を止めずに渡します。Kiroは、今の操作が終わると読みます。';
}

function Composer({
  task,
  step,
  away,
  onRequest,
}: {
  task: TaskView;
  step: StepTalk | undefined;
  away: boolean;
  onRequest: (() => void) | undefined;
}): ReactNode {
  const action = useAction();
  const [text, setText, sent] = useDraft(`tell:${task.id}:${step?.id ?? ''}`);
  if (task.state === 'proposed') return null;
  if (!isOpen(task.state) && !inLine(task)) {
    return onRequest === undefined ? (
      <p className="mut">
        このセッションは終わっています。続きは、メインセッションに依頼するか、新しいセッションを追加してください。
      </p>
    ) : (
      <p className="with-button">
        <span className="mut">このセッションは終わっています。続きは、依頼に送信します。</span>
        <Button small onClick={onRequest}>
          依頼を開く
        </Button>
      </p>
    );
  }
  const off = action.busy || task.checking || text.trim() === '';
  const send = async (): Promise<void> => {
    if (off) return;
    const to = step === undefined || !isLive(task.state) ? {} : { step: step.id };
    // 送っている間に書き足した分は残す
    if ((await action.run('tell', { id: task.id, text, ...to })) !== null) sent(text);
  };
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <Field
        label={step === undefined ? 'このセッションに指示を入力' : 'この段に指示を入力'}
        rows={2}
        value={text}
        onChange={setText}
        onSend={() => void send()}
        hint={hintFor(task, step, away)}
        error={action.error ?? undefined}
      />
      <div className="actions end">
        <Button type="submit" disabled={off}>
          <SendHorizontal size={16} aria-hidden="true" />
          送信
        </Button>
      </div>
    </form>
  );
}

/** 会話の記録 */
export function TalkLog({
  view,
  task,
  step,
}: {
  view: View;
  task: TaskView;
  /** 段の会話を見ている時だけ */
  step: StepTalk | undefined;
}): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  /** 前の会話を読んでいる間は、続きが増えても動かさない */
  const stick = useRef(true);
  /** 前の会話を足す前の、読んでいた所。下の端からの距離で覚える */
  const held = useRef<number | null>(null);
  const live = isLive(task.state);
  const older = useOlder(view, task.project, 'task', task.id);
  const entries = entriesOf(older.msgs, task, step?.id);
  const last = view.msgs.findLast((m) => m.who === task.id);
  const first = entries[0]?.id;
  useLayoutEffect(() => {
    if (box.current === null || held.current === null) return;
    box.current.scrollTop = box.current.scrollHeight - held.current;
    held.current = null;
  }, [first]);
  // 記録は上限までしか届かないので、数だけでは、増えたことが分からない
  const size = `${entries.at(-1)?.id ?? ''}:${(step ?? task.talk)?.text.length ?? 0}:${entries.length}`;
  useLayoutEffect(() => {
    if (box.current !== null && stick.current) box.current.scrollTop = box.current.scrollHeight;
  }, [size]);
  const measure = useCallback((): void => {
    const at = box.current;
    if (at !== null) stick.current = at.scrollHeight - at.scrollTop - at.clientHeight < NEAR;
  }, []);
  return (
    <div
      className="messages"
      ref={box}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 長い会話を、キーボードでも送れるようにする
      tabIndex={0}
      role="log"
      aria-label="このセッションの会話"
      onScroll={(e) => {
        const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
        stick.current = scrollHeight - scrollTop - clientHeight < NEAR;
      }}
    >
      <OlderNote
        older={older}
        onLoad={() => {
          stick.current = false;
          const at = box.current;
          held.current = at === null ? null : at.scrollHeight - at.scrollTop;
        }}
      />
      {entries.length === 0 && !older.missing ? <p className="mut">まだありません。</p> : null}
      <ol className="plain">
        <ReadingContext value={measure}>
          {entries.map((e) => (
            <Line key={e.id} entry={e} live={live} />
          ))}
        </ReadingContext>
        {task.state === 'unread' && step === undefined && last !== undefined ? (
          <li>
            <Fold open title="報告を含む全文">
              <pre>{last.text}</pre>
            </Fold>
          </li>
        ) : null}
      </ol>
    </div>
  );
}

/** 下に固定した、今の様子と入力欄。どの欄を見ていても、その場で送信できる */
export function TalkFoot({
  view,
  task,
  step,
  away = false,
  onRequest,
}: {
  view: View;
  task: TaskView;
  step: StepTalk | undefined;
  /** 「会話」のほかの欄を見ていて、「会話の相手」が出ていない */
  away?: boolean;
  /** 終わったセッションから、続きを送る依頼を開く */
  onRequest?: (() => void) | undefined;
}): ReactNode {
  const unread = entriesOf(view.msgs, task, step?.id).filter(
    (e) => e.kind === 'order' && isUnread(e.message),
  ).length;
  return (
    <div className="talk-foot">
      <Now task={task} step={step} />
      <Cut task={task} count={unread} />
      <Composer key={step?.id ?? ''} task={task} step={step} away={away} onRequest={onRequest} />
    </div>
  );
}
