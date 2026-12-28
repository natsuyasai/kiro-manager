// 会話の発言と、出来事の記録。
import type { ReactNode } from 'react';
import { messageTarget } from '../../shared/reply-to.ts';
import type { Message, TaskView } from '../../shared/types.ts';
import { nameIn } from '../../shared/timeline.ts';
import { StateIcon } from '../common/icons.tsx';
import { Care, clock, Fold, Prose } from '../common/parts.tsx';
import { Reply } from '../common/Reply.tsx';
import { Thought } from '../common/Thought.tsx';
import { Original, SayMenu } from './Replying.tsx';

export type Open = (task: string) => void;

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
      {m.thought === undefined ? null : <Thought id={m.thought} />}
    </>
  );
}

interface SaidProps {
  m: Message;
  tasks: readonly TaskView[];
  onOpen: Open;
}

/** 発言の時刻と、メニュー */
function When({ m, tasks, folded }: Omit<SaidProps, 'onOpen'> & { folded?: boolean }): ReactNode {
  return (
    <p className="when">
      <time dateTime={m.at}>{clock(m.at)}</time>
      <SayMenu target={messageTarget(m, tasks)} folded={folded ?? false} />
    </p>
  );
}

/** 元の発言へ移る時の、行き先の番号 */
export const placeOf = (message: string): string => `msg-${message}`;

export function Bubble({ m, tasks, onOpen }: SaidProps): ReactNode {
  const spot = { id: placeOf(m.id), tabIndex: -1 };
  if (m.who === 'user') {
    return (
      <li className="me" {...spot}>
        <span className="sr">あなた: </span>
        {m.reply === undefined ? null : <Original to={m.reply} />}
        <p className="lines">
          <Prose>{m.text}</Prose>
        </p>
        <When m={m} tasks={tasks} />
      </li>
    );
  }
  if (m.who === 'main') {
    return (
      <li className="said" {...spot}>
        <span className="sr">メインセッション: </span>
        {m.bad === '' ? null : <Care>{m.bad}</Care>}
        {m.thought === undefined ? null : <Thought id={m.thought} />}
        <Reply top={2}>{m.text}</Reply>
        <When m={m} tasks={tasks} />
      </li>
    );
  }
  const chosen = m.asked !== undefined;
  return (
    <li className={chosen ? 'event chosen' : 'event'} {...spot}>
      {chosen ? <StateIcon mark="done" /> : null}
      <div>
        <EventText m={m} onOpen={onOpen} />
      </div>
      <When m={m} tasks={tasks} />
    </li>
  );
}

/** 利用者が何もしなくてよい記録。最後の1つだけ見せ、前の分はたたむ */
export function Quiet({
  messages,
  tasks,
  onOpen,
}: Omit<SaidProps, 'm'> & { messages: Message[] }): ReactNode {
  const now = messages.at(-1);
  const before = messages.slice(0, -1);
  if (now === undefined) return null;
  return (
    <>
      {before.length === 0 ? null : (
        <li className="event">
          <Fold title={`ほかの進行の記録 ${before.length}件`}>
            <ol className="plain">
              {before.map((m) => (
                <li key={m.id} className="event" id={placeOf(m.id)} tabIndex={-1}>
                  <div>
                    <EventText m={m} onOpen={onOpen} />
                  </div>
                  <When m={m} tasks={tasks} folded />
                </li>
              ))}
            </ol>
          </Fold>
        </li>
      )}
      <Bubble m={now} tasks={tasks} onOpen={onOpen} />
    </>
  );
}
