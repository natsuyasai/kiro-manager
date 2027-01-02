// Kiroのセッションの、IDとコンテキスト使用量。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { isLive, isOpen } from '../../shared/states.ts';
import { FIRST_TOOL, named, TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { ContextPart, KiroChat, ProjectView, TaskView, View } from '../../shared/types.ts';
import {
  chatNote,
  costText,
  creditText,
  filledText,
  FULL,
  partLabel,
  SANDBOX_LABEL,
  totalCost,
  totalCredits,
} from '../../shared/usage.ts';
import type { ChatState } from '../../shared/usage.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Fold } from '../common/parts.tsx';
import { Backs, CodeIndex } from './Backs.tsx';
import { isOwn } from '../common/select.ts';

const share = (percent: number): string => (percent < 1 ? '1%未満' : `${Math.floor(percent)}%`);

/** 使用量の内訳。いちばん多い種類の長さを、帯の幅いっぱいにする */
function Parts({
  parts,
  name,
  tool,
}: {
  parts: readonly ContextPart[];
  name: string;
  tool: ToolId;
}): ReactNode {
  const most = parts[0]?.percent ?? 0;
  if (most === 0) return null;
  return (
    <Fold title="使用量の内訳">
      <ul className="plain parts" aria-label={`${name}の使用量の内訳`}>
        {parts.map(({ kind, percent }) => (
          <li key={kind}>
            <span>{partLabel(kind, tool)}</span>
            <span className="part-bar" aria-hidden="true">
              <span style={{ inlineSize: `${(percent / most) * 100}%` }} />
            </span>
            <span className="num">{share(percent)}</span>
          </li>
        ))}
      </ul>
    </Fold>
  );
}

/** 会話を今まとめる。応答の途中には出さない */
function Pack({ pack, name, unit }: { pack: Packing; name: string; unit: string }): ReactNode {
  const action = useAction();
  const { project, task, going } = pack;
  const busy = action.busy || going;
  return (
    <>
      <p>
        <Button
          small
          label={`${name}の会話を今まとめる`}
          disabled={busy}
          onClick={() => void action.run('pack', { project, task })}
        >
          {busy ? '会話をまとめています…' : '会話を今まとめる'}
        </Button>
      </p>
      <p className="mut">
        古い会話を短くまとめて、空きを増やします。細かい内容は忘れ、{unit}を使うことがあります。
      </p>
      <Alert>{action.error}</Alert>
    </>
  );
}

export interface Packing {
  project: string;
  /** メインセッションならnull */
  task: string | null;
  /** まとめている途中 */
  going: boolean;
}

/** 1つのセッション */
export function ChatFacts({
  chat,
  state,
  main = false,
  name,
  pack,
}: {
  chat: KiroChat;
  state: ChatState;
  main?: boolean;
  /** 読み上げで、どのセッションのものかが分かる名前 */
  name: string;
  /** 今まとめられる時だけ */
  pack?: Packing | undefined;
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
  const {
    filled,
    credits,
    lately,
    cost,
    compacted = 0,
    parts = [],
    sandbox,
    tool = FIRST_TOOL,
  } = chat;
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
      <Parts parts={parts} name={name} tool={tool} />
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
      {credits === undefined ? null : (
        <p>
          <span className="mut">クレジット</span>
          <span className="num">{creditText(credits)}</span>
          {lately === undefined ? null : (
            <span className="mut">（前回の応答 {creditText(lately)}）</span>
          )}
        </p>
      )}
      {cost === undefined ? null : (
        <p>
          <span className="mut">API料金での目安</span>
          <span className="num">{costText(cost)}</span>
        </p>
      )}
      {compacted === 0 ? null : (
        <p className="mut">
          {TOOLS[tool].name}が、古い会話を短くまとめました（{compacted}
          回）。細かい内容を忘れていることがあります。
        </p>
      )}
      {sandbox === undefined ? null : (
        <p>
          <span className="mut">コマンドの隔離</span>
          <span>{named(SANDBOX_LABEL[sandbox], tool)}</span>
        </p>
      )}
      {pack === undefined ? null : <Pack pack={pack} name={name} unit={TOOLS[tool].unit} />}
      {note === '' ? null : <p className="mut">{note}</p>}
    </div>
  );
}

/** 1つのセッションを、1行にたたんだもの。使用量だけは、開かなくても分かる */
function ChatFold(props: Parameters<typeof ChatFacts>[0]): ReactNode {
  return (
    <Fold
      className="chat-fold"
      title={
        <>
          セッションの情報 <span className="mut">使用量 {filledText(props.chat.filled)}</span>
        </>
      }
    >
      <ChatFacts key={props.chat.id} {...props} />
    </Fold>
  );
}

/** 作業か、その中の段の、セッションの情報。会話に高さを譲るため、初めはたたんでおく */
export function TaskChat({ task, step }: { task: TaskView; step?: string }): ReactNode {
  if (step !== undefined) {
    const chat = task.stepChats?.[step];
    const now = task.flow?.run?.steps.find((s) => s.id === step)?.state;
    const live = task.act?.session !== undefined && (now === 'running' || now === 'paused');
    return chat === undefined ? null : (
      <ChatFold chat={chat} state={live ? 'live' : 'over'} name="この段" />
    );
  }
  const { chat, act } = task;
  if (chat === undefined) return null;
  const state = act?.session === chat.id ? 'live' : isOpen(task.state) ? 'open' : 'over';
  const idle = state === 'live' && !isLive(task.state) && !task.checking;
  const pack = idle
    ? { project: task.project, task: task.id, going: act?.packing === true }
    : undefined;
  return <ChatFold chat={chat} state={state} name={task.title} pack={pack} />;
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
  // 段の分は、作業の分に入っているか分からないので、足さない
  const total = totalCredits([chat, ...view.tasks.map((t) => t.chat)]);
  const cost = totalCost([chat, ...view.tasks.map((t) => t.chat)]);
  if (chat === undefined && tasks.length === 0 && total === null && cost === null) return null;
  return (
    <section className="stack" aria-label="セッション">
      <h3>セッション</h3>
      {total === null ? null : (
        <p>
          <span className="mut">このプロジェクトで使ったクレジット: </span>
          <b>{creditText(total)}</b>
        </p>
      )}
      {cost === null ? null : (
        <p>
          <span className="mut">このプロジェクトで使った、API料金での目安: </span>
          <b>{costText(cost)}</b>
        </p>
      )}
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
              pack={
                view.main?.session === chat.id && project.main === 'idle'
                  ? { project: project.id, task: null, going: view.main.packing === true }
                  : undefined
              }
            />
            <Backs
              target={{ project: project.id, task: null }}
              act={view.main}
              name="メインセッション"
            />
            {view.settings.code &&
            TOOLS[chat.tool ?? FIRST_TOOL].can.code &&
            view.main?.session === chat.id ? (
              <CodeIndex
                target={{ project: project.id, task: null }}
                name="メインセッション"
                tool={TOOLS[chat.tool ?? FIRST_TOOL].name}
              />
            ) : null}
          </li>
        )}
        {tasks.toReversed().map((t) => (
          <li key={t.id}>
            <button type="button" className="link one-line" onClick={() => onOpen(t.id)}>
              {t.title}
            </button>
            <TaskChat task={t} />
            <Backs target={{ project: t.project, task: t.id }} act={t.act} name={t.title} />
          </li>
        ))}
      </ul>
    </section>
  );
}
