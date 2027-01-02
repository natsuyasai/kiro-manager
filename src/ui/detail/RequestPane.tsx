// 一覧で開いた依頼。手順の進み具合を上に、今動いているセッションとの会話と入力欄を下に出す。
import { SendHorizontal } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isLive, isOpen } from '../../shared/states.ts';
import type { ProjectView, StepTalk, TaskView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { StateIcon } from '../common/icons.tsx';
import { Button, clock, Field, Prose } from '../common/parts.tsx';
import { Reply } from '../common/Reply.tsx';
import { isOwn, MAIN, requestSpot, stepsOf } from '../common/select.ts';
import type { Selected } from '../common/select.ts';
import type { Work } from '../common/works.ts';
import { OlderNote, useOlder } from './older.tsx';
import { TalkFoot, TalkLog } from './Talk.tsx';
import { Inside, Outcome, RequestActs, RequestFacts, When } from './Works.tsx';

/** いちばん下を見ているとみなす幅 */
const NEAR = 40;

/** 会話の相手。作業のセッションと、その中の段。どちらもなければ、メインセッション */
interface Partner {
  key: string;
  name: string;
  live: boolean;
  task: TaskView | undefined;
  step: StepTalk | undefined;
}

const WITH_MAIN: Partner = {
  key: MAIN,
  name: 'メインセッション',
  live: false,
  task: undefined,
  step: undefined,
};

/** この依頼で話せる相手。動いているものを上に、メインセッションは終わりに置く */
function partnersOf(view: View, tasks: readonly TaskView[], chosen: string | null): Partner[] {
  const sessions = tasks
    .filter((t) => !isOwn(t) && t.state !== 'proposed')
    // 選んでいる相手は、終わっても残す。書きかけの文が、別の相手に渡らないようにする
    .filter(
      (t) =>
        isOpen(t.state) ||
        t.state === 'queued' ||
        t.next !== undefined ||
        chosen?.split(':')[0] === t.id,
    )
    .toSorted((a, b) => Number(isLive(b.state)) - Number(isLive(a.state)));
  return [
    ...sessions.flatMap((task): Partner[] => {
      const live = isLive(task.state);
      const steps = stepsOf(view, task).filter(
        (s) => s.state === 'running' || chosen === `${task.id}:${s.id}`,
      );
      return [
        ...steps.map((step) => ({
          key: `${task.id}:${step.id}`,
          name: `${task.title}（段「${step.title}」）`,
          live: live && step.state === 'running',
          task,
          step,
        })),
        { key: task.id, name: task.title, live, task, step: undefined },
      ];
    }),
    WITH_MAIN,
  ];
}

/** この依頼についての、メインセッションとのやり取り。全体は、中央の会話にある */
function MainLog({ view, project, job }: { view: View; project: string; job: string }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  /** 前の会話を読んでいる間は、続きが増えても動かさない */
  const stick = useRef(true);
  /** 前の会話を足す前の、読んでいた所。下の端からの距離で覚える */
  const held = useRef<number | null>(null);
  const older = useOlder(view, project, 'job', job);
  const all = older.msgs.filter(
    (m) => m.job === job && ((m.who === 'user' && m.to === 'main') || m.who === 'main'),
  );
  const { length } = all;
  const [first, last] = [all[0]?.id, all.at(-1)?.id];
  useLayoutEffect(() => {
    if (box.current !== null && stick.current) box.current.scrollTop = box.current.scrollHeight;
  }, [last]);
  useLayoutEffect(() => {
    if (box.current === null || held.current === null) return;
    box.current.scrollTop = box.current.scrollHeight - held.current;
    held.current = null;
  }, [first]);
  return (
    <div
      className="messages"
      ref={box}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 長い会話を、キーボードでも送れるようにする
      tabIndex={0}
      role="log"
      aria-label="この依頼の会話"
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
      {length === 0 && !older.missing ? (
        <p className="mut">
          この依頼だけの発言は、まだありません。全体のやり取りは、中央の会話にあります。
        </p>
      ) : null}
      <ol className="plain">
        {all.map((m) =>
          m.who === 'user' ? (
            <li key={m.id} className="me">
              <span className="sr">あなた: </span>
              <p className="lines">
                <Prose>{m.text}</Prose>
              </p>
              <p className="mut way">
                <time dateTime={m.at}>{clock(m.at)}</time>
              </p>
            </li>
          ) : (
            <li key={m.id} className="said">
              <span className="sr">メインセッション: </span>
              <Reply top={3}>{m.text}</Reply>
              <time dateTime={m.at}>{clock(m.at)}</time>
            </li>
          ),
        )}
      </ol>
    </div>
  );
}

function MainFoot({ project, work }: { project: ProjectView; work: Work }): ReactNode {
  const action = useAction();
  const [text, setText, sent] = useDraft(`request:${work.id}`);
  const off = action.busy || text.trim() === '';
  const send = async (): Promise<void> => {
    if (off) return;
    const args = { project: project.id, text, job: work.id };
    if ((await action.run('say', args)) !== null) sent(text);
  };
  return (
    <div className="talk-foot">
      {project.main === 'running' ? (
        <p className="thinking">
          <StateIcon mark="run" /> メインセッションが応答しています
        </p>
      ) : null}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Field
          label="この依頼への指示を入力"
          rows={2}
          value={text}
          onChange={setText}
          onSend={() => void send()}
          hint="この依頼への指示として、メインセッションに送信します。承認や許可は、会話の中のカードで回答します。"
          error={action.error ?? undefined}
        />
        <div className="actions end">
          <Button type="submit" disabled={off}>
            <SendHorizontal size={16} aria-hidden="true" />
            送信
          </Button>
        </div>
      </form>
    </div>
  );
}

export function RequestPane({
  view,
  project,
  work,
  top,
  onOpen,
  onShow,
  onModel,
}: {
  view: View;
  project: ProjectView;
  work: Work;
  /** 見出し */
  top: ReactNode;
  onOpen: (task: string) => void;
  onShow: (now: Selected, turn?: string) => void;
  /** 作業のモデルを選ぶ所を開く */
  onModel: (task: TaskView) => void;
}): ReactNode {
  /** 選ぶか書き始めるまでは、動いているセッションを追いかける */
  const [chosen, setChosen] = useState<string | null>(null);
  const partners = partnersOf(view, work.tasks, chosen);
  const partner =
    partners.find((p) => p.key === chosen) ??
    // 選んでいた段が終わったら、同じ作業の全体にする
    partners.find((p) => p.key === chosen?.split(':')[0]) ??
    (chosen === null ? partners.find((p) => p.live) : undefined) ??
    WITH_MAIN;
  const { task, step } = partner;
  return (
    <section
      className="pane-talk request-page"
      id={requestSpot(work.id)}
      tabIndex={-1}
      aria-label={work.title}
    >
      <div className="pane-head">
        {top}
        <p className="meta">
          <RequestFacts view={view} work={work} />
          <When at={work.at} over={work.state === 'done' || work.state === 'merge'} />
        </p>
        <div className="request-steps">
          <Outcome work={work} />
          <Inside view={view} work={work} onOpen={onOpen} />
        </div>
        <RequestActs project={project} work={work} onShow={onShow} />
        {partners.length === 1 ? null : (
          <label className="send-to partner">
            会話の相手
            <select value={partner.key} onChange={(e) => setChosen(e.target.value)}>
              {partners.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                  {p.live ? '（実行中）' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {task === undefined ? (
        <MainLog view={view} project={project.id} job={work.id} />
      ) : (
        <TalkLog key={partner.key} view={view} task={task} step={step} />
      )}
      {/* 書いている間に、相手が入れ替わらないようにする */}
      <div className="foot-hold" onFocusCapture={() => setChosen(partner.key)}>
        {task === undefined ? (
          <MainFoot key={work.id} project={project} work={work} />
        ) : (
          <TalkFoot
            key={task.id}
            view={view}
            task={task}
            step={step}
            onModel={() => onModel(task)}
            onward={{
              text: '続きは、メインセッションに送信します。',
              action: 'メインセッションに切り替える',
              go: () => setChosen(MAIN),
            }}
          />
        )}
      </div>
    </section>
  );
}
