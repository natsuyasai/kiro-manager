// Kiroが考えた内容。普段は閉じておき、開いた時だけ読みに行く。
import { ChevronRight } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useToolName } from './tool.tsx';
import type { Thinking, Thought as Text } from '../../shared/types.ts';
import { ClientContext } from './client.ts';
import type { Client } from './client.ts';

/** 続きを読みに行く間隔 */
const EVERY_MS = 700;
const NEAR = 24;

/** 会話の中で欄の高さが変わった時に呼ぶ。読んでいる所を、続きで流さないため */
export const ReadingContext = createContext<() => void>(() => undefined);

/** 開いたもの。考え終わって記録に替わっても、開いたままにする */
const opened = new WeakMap<Client, Set<string>>();
export function openedBy(client: Client): Set<string> {
  const known = opened.get(client) ?? new Set();
  opened.set(client, known);
  return known;
}

function Body({ id, size }: Pick<Thinking, 'id'> & Partial<Thinking>): ReactNode {
  const tool = useToolName();
  const client = useContext(ClientContext);
  const reading = useContext(ReadingContext);
  const [got, setGot] = useState<Omit<Text, 'id'> | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const stick = useRef(size !== undefined);
  const latest = useRef(size);
  const live = size !== undefined;
  useEffect(() => {
    latest.current = size;
  }, [size]);
  useEffect(() => {
    let on = true;
    let busy = false;
    let seen: number | null | undefined = null;
    const load = async (): Promise<void> => {
      const now = latest.current;
      if (busy || seen === now) return;
      busy = true;
      try {
        const next = await client.thought(id);
        seen = now;
        if (on) {
          setGot(next);
          setFailed(false);
        }
      } catch {
        if (on) setFailed(true);
      } finally {
        busy = false;
      }
    };
    void load();
    const timer = live ? setInterval(() => void load(), EVERY_MS) : undefined;
    return () => {
      on = false;
      clearInterval(timer);
    };
  }, [client, id, live]);
  useLayoutEffect(() => {
    if (box.current !== null && stick.current) box.current.scrollTop = box.current.scrollHeight;
    reading();
  }, [got, failed, reading]);
  if (got === null || got.text === '') {
    const why = failed
      ? '読み込めませんでした。閉じてから、もう一度開いてください。'
      : got === null
        ? '読み込んでいます…'
        : '内容は残っていません。';
    return <p className="mut">{why}</p>;
  }
  return (
    <>
      {got.cut ? <p className="mut">長いため、初めの部分を省いています。</p> : null}
      <pre
        ref={box}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 長い文を、キーボードでも送れるようにする
        tabIndex={0}
        aria-label={`${tool}が考えた内容`}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          stick.current = live && scrollHeight - scrollTop - clientHeight < NEAR;
        }}
      >
        {got.text}
      </pre>
    </>
  );
}

/** sizeがあれば、まだ考えている途中 */
export function Thought({ id, size }: Pick<Thinking, 'id'> & Partial<Thinking>): ReactNode {
  const all = openedBy(useContext(ClientContext));
  const reading = useContext(ReadingContext);
  const [open, setOpen] = useState(() => all.has(id));
  /** 前に出した時の開き方。届いただけの時は、会話が新しい所を追いかけるのを止めない */
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    reading();
  }, [open, reading]);
  return (
    <details
      className="fold thought"
      open={open}
      // 書き足されるたびに、読み上げない
      aria-live="off"
      onToggle={(e) => {
        const now = e.currentTarget.open;
        if (now) all.add(id);
        else all.delete(id);
        setOpen(now);
      }}
    >
      <summary>
        <ChevronRight className="twist" size={16} aria-hidden="true" />
        <span>{size === undefined ? '考えた内容' : '考えている内容'}</span>
      </summary>
      <div className="fold-body">
        {open ? <Body id={id} {...(size === undefined ? {} : { size })} /> : null}
      </div>
    </details>
  );
}
