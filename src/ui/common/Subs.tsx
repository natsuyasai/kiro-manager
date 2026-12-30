// 任せたサブエージェント。閉じたままでも、だれが、今何をしているかが分かる。
import {
  Bot,
  Check,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleDot,
  CircleSlash,
  LoaderCircle,
} from 'lucide-react';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SUB_LABEL, subDoing, subLook } from '../../shared/subs.ts';
import type { SubLook, SubTool } from '../../shared/subs.ts';
import { entriesIn } from '../../shared/talk.ts';
import { ClientContext } from './client.ts';
import { duration, Prose, useNow } from './parts.tsx';
import { Reply } from './Reply.tsx';
import { openedBy, ReadingContext } from './Thought.tsx';
import { Tools } from './Tools.tsx';

const ICON: Record<SubLook, typeof Check> = {
  pending: Circle,
  running: LoaderCircle,
  asking: CircleDot,
  completed: Check,
  failed: CircleAlert,
  left: CircleSlash,
};

function Going({ at }: { at: string }): ReactNode {
  const now = useNow();
  return `開始から${duration(now - Date.parse(at))}`;
}

function Doing({ tool }: { tool: SubTool }): ReactNode {
  const doing = subDoing(tool);
  if (doing === null) return null;
  return (
    <span className="doing">
      {doing.text}
      {doing.tool === undefined ? null : (
        <>
          : <code>{doing.tool}</code>
        </>
      )}
    </span>
  );
}

function Inside({ id, sub, look }: { id: string; sub: SubTool['sub']; look: SubLook }): ReactNode {
  const entries = entriesIn(id, sub, () => undefined);
  return (
    <>
      {sub.ask === '' ? null : (
        <section aria-label="任せた内容">
          <p className="sub-label">任せた内容</p>
          <p className="lines">
            <Prose>{sub.ask}</Prose>
          </p>
        </section>
      )}
      {entries.length === 0 ? null : (
        <section aria-label="途中の操作と返事">
          <p className="sub-label">途中の操作と返事</p>
          {entries.map((e) =>
            e.kind === 'text' ? (
              <Reply key={e.id} top={4}>
                {e.text}
              </Reply>
            ) : e.kind === 'tools' ? (
              <Tools key={e.id} tools={e.tools} label="サブエージェントの操作" />
            ) : null,
          )}
        </section>
      )}
      {sub.answer === '' ? null : (
        <section aria-label={look === 'failed' ? '終わった理由' : '答え'}>
          <p className="sub-label">{look === 'failed' ? '終わった理由' : '答え'}</p>
          <Reply top={4}>{sub.answer}</Reply>
        </section>
      )}
      {sub.cut === true ? <p className="mut">長いため、一部を省いています。</p> : null}
    </>
  );
}

function One({ tool }: { tool: SubTool }): ReactNode {
  const { id, sub } = tool;
  const all = openedBy(useContext(ClientContext));
  const reading = useContext(ReadingContext);
  const [open, setOpen] = useState(() => all.has(id));
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    reading();
  }, [open, reading]);
  const look = subLook(tool);
  const Icon = ICON[look];
  const going = look === 'running' || look === 'asking';
  const name = sub.name === '' ? '名前なし' : sub.name;
  return (
    <li>
      <details
        className={`fold sub ${look}`}
        open={open}
        aria-live="off"
        onToggle={(e) => {
          // 中の折りたたみの開け閉めは、ここまで届かない
          const now = e.currentTarget.open;
          if (now) all.add(id);
          else all.delete(id);
          setOpen(now);
        }}
      >
        <summary data-sub={name}>
          <ChevronRight className="twist" size={16} aria-hidden="true" />
          <span className="sub-head">
            <span className="sub-top">
              <Bot size={16} aria-hidden="true" />
              <span className="sr">サブエージェント</span>
              <b>{name}</b>
              <span className="look">
                <Icon size={16} aria-hidden="true" />
                {SUB_LABEL[look]}
              </span>
              <span className="mut took">
                {going ? (
                  <Going at={sub.at} />
                ) : sub.ended === undefined ? null : (
                  `かかった時間 ${duration(Date.parse(sub.ended) - Date.parse(sub.at))}`
                )}
              </span>
            </span>
            <Doing tool={tool} />
          </span>
        </summary>
        <div className="fold-body">{open ? <Inside id={id} sub={sub} look={look} /> : null}</div>
      </details>
    </li>
  );
}

export function Subs({ tools }: { tools: readonly SubTool[] }): ReactNode {
  if (tools.length === 0) return null;
  return (
    <ul className="plain subs" aria-label="サブエージェント">
      {tools.map((t) => (
        <One key={t.id} tool={t} />
      ))}
    </ul>
  );
}
