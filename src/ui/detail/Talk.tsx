// 詳細の「会話」。選んだセッションとのやり取りを1本に並べ、作業を止めずに、その場で指示を送る。
import { SendHorizontal, SkipForward, Square } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isHome } from '../../shared/places.ts';
import { isLive, isOpen } from '../../shared/states.ts';
import { isQuiet, quietNote } from '../../shared/quiet.ts';
import { entriesOf, isUnread, wayText } from '../../shared/talk.ts';
import type { Entry } from '../../shared/talk.ts';
import type { Message, StepTalk, TaskView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { StateIcon } from '../common/icons.tsx';
import {
  Alert,
  Button,
  Care,
  clock,
  ConfirmDialog,
  duration,
  Field,
  Fold,
  Prose,
} from '../common/parts.tsx';
import { Reply } from '../common/Reply.tsx';
import { Subs } from '../common/Subs.tsx';
import { ReadingContext, Thought } from '../common/Thought.tsx';
import { toolOfTask, ToolScope, useToolName } from '../common/tool.tsx';
import { Tools } from '../common/Tools.tsx';
import { Backs } from './Backs.tsx';
import { OlderNote, useOlder } from './older.tsx';

/** いちばん下を見ているとみなす幅 */
const NEAR = 40;

function Order({ m, live }: { m: Message; live: boolean }): ReactNode {
  const way = wayText(m, live, useToolName());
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
  const name = useToolName();
  switch (entry.kind) {
    case 'text':
      return (
        <li className="said">
          <span className="sr">{name}: </span>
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
    case 'subs':
      return (
        <li>
          <Subs tools={entry.tools} />
        </li>
      );
    case 'order':
      return <Order m={entry.message} live={live} />;
    case 'sent':
      return (
        <li className="event">
          <div>
            <Fold title={`アプリが${name}に渡した文`}>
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
function Now({
  task,
  step,
  onModel,
}: {
  task: TaskView;
  step: StepTalk | undefined;
  onModel: () => void;
}): ReactNode {
  const action = useAction();
  const name = useToolName();
  const waits = inLine(task);
  if (!isLive(task.state) && !task.checking && !waits) return null;
  const { act } = task;
  const stop = async (): Promise<void> => {
    await action.run('stop', { id: task.id });
  };
  /** 止めている途中。止まるまでに、少し時間がかかることがある */
  const halting = action.busy || task.halt !== null;
  const now = halting
    ? '停止しています…'
    : waits
      ? '順番を待っています'
      : task.asking
        ? '許可を待っています'
        : task.checking
          ? 'このアプリが、変更とテスト結果を検査しています'
          : task.state === 'preparing'
            ? `作業の準備をして、${name}を起動しています`
            : step !== undefined && step.state !== 'running'
              ? 'この段は終わり、ほかの段が進んでいます'
              : `${name}が作業を実行しています`;
  return (
    <>
      <p className="with-button thinking">
        <span>
          <StateIcon mark={waits ? 'end' : task.asking ? 'you' : 'run'} /> {now}
        </span>
        <Button small disabled={halting} onClick={() => void stop()}>
          <Square size={12} aria-hidden="true" />
          {halting ? '停止しています…' : '停止'}
        </Button>
      </p>
      {waits && task.why !== '' ? <p className="mut">{task.why}</p> : null}
      {isQuiet(act) ? (
        <Care>
          {duration(act.quiet * 1000)}、{name}から応答がありません。
          {act.stage === undefined ? null : quietNote(act, name)}
          続くようなら、停止してから再開してください。モデルは、
          {isHome(task.place) ? 'メインセッション' : 'ワークスペース'}
          の「モデルとエフォート」で変えられます。{' '}
          <button type="button" className="link" onClick={onModel}>
            「モデルとエフォート」を開く
          </button>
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

/** 送った指示が、いつ読まれるか */
function hintFor(task: TaskView, step: StepTalk | undefined, away: boolean, name: string): string {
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
    return `今の版の${name}は、応答の途中では指示を受け取れないため、今の応答が終わった後に渡します。`;
  return task.asking
    ? `作業を止めずに渡します。${name}は、許可に答えた後に読みます。`
    : `作業を止めずに渡します。${name}は、今の操作が終わると読みます。`;
}

/** 送信する前に、セッションが終わった。書いた文をなくさずに、ほかへ移せるようにする */
function Unsent({ text, onDrop }: { text: string; onDrop: () => void }): ReactNode {
  const [told, setTold] = useState('');
  /** 削除する前に確かめている */
  const [asking, setAsking] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setTold('コピーしました');
    } catch {
      setTold('コピーできませんでした。文を選択してコピーしてください。');
    }
  };
  return (
    <section className="box stack" aria-label="送信していない文">
      <p className="mut">送信していない文があります。</p>
      <p className="lines unsent">{text}</p>
      <div className="actions">
        <Button small onClick={() => void copy()}>
          文をコピー
        </Button>
        <Button small tone="quiet" onClick={() => setAsking(true)}>
          文を削除
        </Button>
        <output className="mut">{told}</output>
      </div>
      {asking ? (
        <ConfirmDialog
          title="送信していない文を削除しますか？"
          action="文を削除"
          danger
          onYes={onDrop}
          onClose={() => setAsking(false)}
        >
          <p className="lines unsent">{text}</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

/** 終わったセッションから、続きを送る所 */
export interface Onward {
  text: string;
  action: string;
  go: () => void;
}

function Composer({
  task,
  step,
  away,
  onward,
}: {
  task: TaskView;
  step: StepTalk | undefined;
  away: boolean;
  onward: Onward | undefined;
}): ReactNode {
  const action = useAction();
  const name = useToolName();
  const [text, setText, sent] = useDraft(`tell:${task.id}`);
  if (task.state === 'proposed') return null;
  if (!isOpen(task.state) && !inLine(task)) {
    return (
      <>
        {onward === undefined ? (
          <p className="mut">
            このセッションは終わっています。続きは、メインセッションに依頼するか、新しいセッションを追加してください。
          </p>
        ) : (
          <p className="with-button">
            <span className="mut">このセッションは終わっています。{onward.text}</span>
            <Button small onClick={onward.go}>
              {onward.action}
            </Button>
          </p>
        )}
        {text.trim() === '' ? null : <Unsent text={text} onDrop={() => setText('')} />}
      </>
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
        hint={hintFor(task, step, away, name)}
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
  shown = true,
}: {
  view: View;
  task: TaskView;
  /** 段の会話を見ている時だけ */
  step: StepTalk | undefined;
  /** ほかの欄を見ている間は、消さずに隠してある。隠れている間は、高さがない */
  shown?: boolean;
}): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  /** 前の会話を読んでいる間は、続きが増えても動かさない */
  const stick = useRef(true);
  /** 前の会話を足す前の、読んでいた所。下の端からの距離で覚える */
  const held = useRef<number | null>(null);
  /** 読んでいた所。隠している間に、ブラウザーが忘れても戻せるようにする */
  const top = useRef(0);
  const live = isLive(task.state);
  const older = useOlder(view, task.project, 'task', task.id);
  const entries = entriesOf(older.msgs, task, step?.id);
  const last = view.msgs.findLast((m) => m.who === task.id);
  const first = entries[0]?.id;
  /** 前に描いた時に、見えていたか */
  const was = useRef(shown);
  useLayoutEffect(() => {
    const at = box.current;
    const back = shown && !was.current;
    was.current = shown;
    // 隠れている間に届いた分は、見せる時に合わせる
    if (at === null || !shown) return;
    if (held.current !== null) {
      at.scrollTop = at.scrollHeight - held.current;
      held.current = null;
    } else if (back && !stick.current) {
      // 見せ直した時は、前を読んでいた所へ戻す
      at.scrollTop = top.current;
    }
    top.current = at.scrollTop;
  }, [first, shown]);
  // 記録は上限までしか届かないので、数だけでは、増えたことが分からない
  const size = `${entries.at(-1)?.id ?? ''}:${(step ?? task.talk)?.text.length ?? 0}:${entries.length}`;
  useLayoutEffect(() => {
    const at = box.current;
    if (at === null || !shown || !stick.current) return;
    at.scrollTop = at.scrollHeight;
    top.current = at.scrollTop;
  }, [size, shown]);
  const measure = useCallback((): void => {
    const at = box.current;
    // 隠れている間は高さがなく、下の端にいるように見えてしまう
    if (at === null || at.clientHeight === 0) return;
    stick.current = at.scrollHeight - at.scrollTop - at.clientHeight < NEAR;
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
        if (clientHeight === 0) return;
        stick.current = scrollHeight - scrollTop - clientHeight < NEAR;
        top.current = scrollTop;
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
      {entries.length === 0 && !older.missing ? (
        <p className="mut">
          このセッションとの会話は、まだありません。始まると、返事と操作がここに並びます。
        </p>
      ) : null}
      <ol className="plain">
        <ReadingContext value={measure}>
          <ToolScope tool={toolOfTask(view, task)}>
            {entries.map((e) => (
              <Line key={e.id} entry={e} live={live} />
            ))}
          </ToolScope>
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
  onModel,
  onward,
}: {
  view: View;
  task: TaskView;
  step: StepTalk | undefined;
  /** 「会話」のほかの欄を見ていて、「会話の相手」が出ていない */
  away?: boolean;
  /** この作業のモデルを選ぶ所を開く */
  onModel: () => void;
  onward?: Onward | undefined;
}): ReactNode {
  const unread = entriesOf(view.msgs, task, step?.id).filter(
    (e) => e.kind === 'order' && isUnread(e.message),
  ).length;
  return (
    <ToolScope tool={toolOfTask(view, task)}>
      <div className="talk-foot">
        <Backs target={{ project: task.project, task: task.id }} act={task.act} name={task.title} />
        <Now task={task} step={step} onModel={onModel} />
        <Cut task={task} count={unread} />
        {/* 段が替わっても、書きかけの文とキーボードの位置を残す */}
        <Composer task={task} step={step} away={away} onward={onward} />
      </div>
    </ToolScope>
  );
}
