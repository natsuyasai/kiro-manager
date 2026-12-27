import { SendHorizontal } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Message, ProjectView, View } from '../shared/types.ts';
import { currentJob } from '../shared/states.ts';
import { AutoSwitch } from './Auto.tsx';
import { useAction } from './client.ts';
import { StateIcon } from './icons.tsx';
import { Button, Care, clock, Field, Fold, Prose } from './parts.tsx';

/** 書きかけの枠は見せない */
export const withoutBlock = (live: string): string =>
  live.replace(/```(manager|report)[\s\S]*$/, '').trim();

function Bubble({ m }: { m: Message }): ReactNode {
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
      <li>
        <span className="sr">メインセッション: </span>
        {m.bad === '' ? null : <Care>{m.bad}</Care>}
        <p className="lines">
          <Prose>{m.text}</Prose>
        </p>
        <time dateTime={m.at}>{clock(m.at)}</time>
      </li>
    );
  }
  const [first = '', ...rest] = m.text.split('\n');
  return (
    <li className="event">
      {rest.length === 0 ? (
        <p className="lines">
          <Prose>{first}</Prose>
        </p>
      ) : (
        <Fold title={first}>
          <p className="lines">
            <Prose>{rest.join('\n')}</Prose>
          </p>
        </Fold>
      )}
    </li>
  );
}

/** メインセッションとの会話。いつでも書ける */
export function Conversation({
  view,
  project,
  composing = 0,
}: {
  view: View;
  project: ProjectView;
  /** 増えるたびに、入力欄へ移る */
  composing?: number;
}): ReactNode {
  const action = useAction();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (composing > 0) form.current?.querySelector('textarea')?.focus();
  }, [composing]);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  /** 人が最後に送る操作をした時刻。画面が動かした分と区別する */
  const hand = useRef(Number.NEGATIVE_INFINITY);
  const touched = (): void => {
    hand.current = performance.now();
  };
  const messages = view.msgs.filter((m) => m.who === 'main' || m.to === 'main');
  // 途中の文は、メインセッションが考えている間だけ見せる。終わった返答は会話の記録に入っている
  const live = project.main === 'running' ? withoutBlock(view.main?.live ?? '') : '';
  const last = messages.at(-1)?.id;
  useLayoutEffect(() => {
    const box = end.current;
    // 前の会話を読んでいる間は、勝手に動かさない
    if (box !== null && stick.current) box.scrollTop = box.scrollHeight;
  }, [last, live, project.main]);
  const send = async (): Promise<void> => {
    if (action.busy || text.trim() === '') return;
    stick.current = true;
    if ((await action.run('say', { project: project.id, text })) !== null) setText('');
  };
  const stop = async (): Promise<void> => {
    await action.run('stopMain', { project: project.id });
  };
  const asked = messages.some((m) => m.who === 'user');
  const examples = asked ? [] : view.examples;
  const job = currentJob(project, view.tasks);
  return (
    <section className="talk" aria-label="メインセッション">
      <h2>メインセッション</h2>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 人が送った時だけ、追いかけるのをやめる */}
      <div
        className="messages"
        ref={end}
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
          if (box.scrollHeight - box.scrollTop - box.clientHeight < 60) stick.current = true;
          else if (performance.now() - hand.current < 1000) stick.current = false;
        }}
      >
        {asked ? null : (
          <p className="mut">
            まだ依頼がありません。してほしいことと、使うフォルダのパスを、下の欄に入力してください。
          </p>
        )}
        <ol className="plain">
          {messages.map((m) => (
            <Bubble key={m.id} m={m} />
          ))}
          {live === '' ? null : <li className="lines">{live}</li>}
        </ol>
      </div>
      {project.main === 'running' ? (
        <p className="with-button thinking">
          <span>
            <StateIcon mark="run" /> 応答を待っています
          </span>
          <Button small disabled={action.busy} onClick={() => void stop()}>
            応答を停止
          </Button>
        </p>
      ) : null}
      {examples.length === 0 ? null : (
        <div className="stack">
          <h3>依頼の例</h3>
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
          rows={3}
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
    </section>
  );
}
