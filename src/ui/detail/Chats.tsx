// Kiroのセッションの、IDとコンテキスト使用量。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { isOpen } from '../../shared/states.ts';
import type { KiroChat, ProjectView, TaskView, View } from '../../shared/types.ts';
import { chatNote, filledText, FULL } from '../../shared/usage.ts';
import type { ChatState } from '../../shared/usage.ts';
import { Button } from '../common/parts.tsx';
import { isOwn } from '../common/select.ts';

/** 1つのセッション */
export function ChatFacts({
  chat,
  state,
  main = false,
  name,
}: {
  chat: KiroChat;
  state: ChatState;
  main?: boolean;
  /** 読み上げで、どのセッションのものかが分かる名前 */
  name: string;
}): ReactNode {
  const [told, setTold] = useState('');
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(chat.id);
      setTold('コピーしました');
    } catch {
      setTold('コピーできませんでした。IDを選択してコピーしてください');
    }
  };
  const { filled } = chat;
  const note = chatNote(chat, state, main);
  return (
    <div className="chat-facts">
      <p>
        <span className="mut">コンテキスト使用量</span>
        {filled === null ? null : (
          <meter
            min={0}
            max={100}
            value={Math.min(100, filled)}
            aria-label={`${name}のコンテキスト使用量`}
            className={main && filled >= FULL ? 'full' : undefined}
          />
        )}
        <span className={filled === null ? 'mut' : 'num'}>{filledText(filled)}</span>
      </p>
      <p>
        <span className="mut">セッションID</span>
        <code>{chat.id}</code>
        <Button
          small
          tone="quiet"
          label={`${name}のセッションIDをコピー`}
          onClick={() => void copy()}
        >
          コピー
        </Button>
        <output className="mut">{told}</output>
      </p>
      {note === '' ? null : <p className="mut">{note}</p>}
    </div>
  );
}

export function TaskChat({ task, step }: { task: TaskView; step?: string }): ReactNode {
  if (step !== undefined) {
    const chat = task.stepChats?.[step];
    const now = task.flow?.run?.steps.find((s) => s.id === step)?.state;
    const live = task.act?.session !== undefined && (now === 'running' || now === 'paused');
    return chat === undefined ? null : (
      <ChatFacts key={chat.id} chat={chat} state={live ? 'live' : 'over'} name="この段" />
    );
  }
  const { chat, act } = task;
  if (chat === undefined) return null;
  const state = act?.session === chat.id ? 'live' : isOpen(task.state) ? 'open' : 'over';
  return <ChatFacts key={chat.id} chat={chat} state={state} name={task.title} />;
}

/** メインセッションと、終わっていない作業のセッションを並べる */
export function ChatList({
  view,
  project,
  onOpen,
}: {
  view: View;
  project: ProjectView;
  onOpen: (task: string) => void;
}): ReactNode {
  const { chat } = project;
  const tasks = view.tasks.filter((t) => t.chat !== undefined && isOpen(t.state) && !isOwn(t));
  if (chat === undefined && tasks.length === 0) return null;
  return (
    <section className="stack" aria-label="Kiroのセッション">
      <h3>Kiroのセッション</h3>
      <ul className="plain chats">
        {chat === undefined ? null : (
          <li>
            <b>メインセッション</b>
            <ChatFacts
              key={chat.id}
              chat={chat}
              state={view.main?.session === chat.id ? 'live' : 'open'}
              main
              name="メインセッション"
            />
          </li>
        )}
        {tasks.toReversed().map((t) => (
          <li key={t.id}>
            <button type="button" className="link one-line" onClick={() => onOpen(t.id)}>
              {t.title}
            </button>
            <TaskChat task={t} />
          </li>
        ))}
      </ul>
    </section>
  );
}
