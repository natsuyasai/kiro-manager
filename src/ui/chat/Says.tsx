// 会話の発言と、出来事の記録。
import { memo } from 'react';
import type { ReactNode } from 'react';
import { targetOf } from '../../shared/reply-to.ts';
import type { Message } from '../../shared/types.ts';
import { pastSubs } from '../../shared/talk.ts';
import { nameIn } from '../../shared/timeline.ts';
import { StateIcon } from '../common/icons.tsx';
import { Care, clock, Fold, Prose } from '../common/parts.tsx';
import { Reply } from '../common/Reply.tsx';
import { Subs } from '../common/Subs.tsx';
import { Thought } from '../common/Thought.tsx';
import { Files } from './Attach.tsx';
import { Original, Sayable, SayBar } from './Replying.tsx';

export type Open = (task: string) => void;
/** 作業の番号から、その依頼を引く表 */
export type JobOfTask = Readonly<Record<string, string | undefined>>;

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
      {m.thought === undefined ? null : <Thought id={m.thought} />}
      <Subs tools={pastSubs(m.marks)} />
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

const REFUSED = /を拒否しました/;
const ENDED = /を中止しました/;
/** カードで答えた記録の印。拒否と中止を、受け入れたものと見分けられるようにする */
function answerMark(m: Message): 'done' | 'ng' | 'end' | null {
  if (m.asked === undefined) return null;
  const [first = ''] = m.text.split('\n');
  return REFUSED.test(first) ? 'ng' : ENDED.test(first) ? 'end' : 'done';
}

interface SaidProps {
  m: Message;
  jobs: JobOfTask;
  onOpen: Open;
}

/** 発言の時刻と、返信などのボタン。広い時は発言の横、狭い時は下に出る */
function When({ m, jobs, folded }: Omit<SaidProps, 'onOpen'> & { folded?: boolean }): ReactNode {
  return (
    <div className="say-side">
      <p className="when">
        <SayBar
          target={targetOf(m, m.job ?? jobs[m.task ?? ''])}
          task={m.task}
          folded={folded ?? false}
          // 記録は短い1行なので、コピーのボタンは省く
          {...(m.who === 'user' || m.who === 'main' ? { words: m.text } : {})}
        />
        <time dateTime={m.at}>{clock(m.at)}</time>
      </p>
    </div>
  );
}

/** 会話は長いので、変わった発言だけを描き直す */
export const Bubble = memo(function Bubble({ m, jobs, onOpen }: SaidProps): ReactNode {
  if (m.who === 'user') {
    return (
      <Sayable id={m.id} className="me">
        <span className="sr">あなた: </span>
        {m.reply === undefined ? null : <Original to={m.reply} />}
        <p className="lines">
          <Prose>{m.text}</Prose>
        </p>
        {m.files === undefined ? null : <Files project={m.project} files={m.files} />}
        <When m={m} jobs={jobs} />
      </Sayable>
    );
  }
  if (m.who === 'main') {
    return (
      <Sayable id={m.id} className="said">
        <span className="sr">メインセッション: </span>
        {m.bad === '' ? null : <Care>{m.bad}</Care>}
        {m.thought === undefined ? null : <Thought id={m.thought} />}
        <Subs tools={pastSubs(m.marks)} />
        <Reply top={2}>{m.text}</Reply>
        <When m={m} jobs={jobs} />
      </Sayable>
    );
  }
  const mark = answerMark(m);
  return (
    <Sayable id={m.id} className={mark === null ? 'event' : 'event chosen'}>
      {mark === null ? null : <StateIcon mark={mark} />}
      <div>
        <EventText m={m} onOpen={onOpen} />
      </div>
      <When m={m} jobs={jobs} />
    </Sayable>
  );
});

/** 利用者が何もしなくてよい記録。最後の1つだけ見せ、前の分はたたむ */
export const Quiet = memo(function Quiet({
  messages,
  jobs,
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
                <Sayable key={m.id} id={m.id} className="event">
                  <div>
                    <EventText m={m} onOpen={onOpen} />
                  </div>
                  <When m={m} jobs={jobs} folded />
                </Sayable>
              ))}
            </ol>
          </Fold>
        </li>
      )}
      <Bubble m={now} jobs={jobs} onOpen={onOpen} />
    </>
  );
});
