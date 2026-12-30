// 発言への返信。発言に合わせると出るボタン、入力欄の返信先、送信した返信に付く元の発言。
import { Check, Copy, CornerUpLeft, Ellipsis, X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Target } from '../../shared/reply-to.ts';
import type { ReplyTo } from '../../shared/types.ts';
import { IconButton } from '../common/parts.tsx';

/** 発言のメニューの項目と、その名前 */
export type SayItem = readonly ['request' | 'task' | 'aside', string];

interface ReplyTools {
  /** Tabで止まる発言。ほかの発言へは、上下の矢印キーで動く */
  stop: string;
  onStop: (id: string) => void;
  /** メニューを開いている発言 */
  open: string | null;
  /** メニューに入れるもの。何もなければ、メニューのボタンを出さない */
  menuOf: (target: Target, task: string | undefined) => readonly SayItem[];
  onMenu: (target: Target, task: string | undefined, button: HTMLButtonElement) => void;
  onReply: (target: Target) => void;
  /** 元の発言が、今の会話の中にあるか */
  has: (to: ReplyTo) => boolean;
  onGo: (to: ReplyTo) => void;
}

const nothing = (): void => undefined;
export const ReplyContext = createContext<ReplyTools>({
  stop: '',
  onStop: nothing,
  open: null,
  menuOf: () => [],
  onMenu: nothing,
  onReply: nothing,
  has: () => false,
  onGo: nothing,
});

const CANNOT = 'コピーできませんでした。文を選択してコピーしてください';

const WHO: Record<ReplyTo['who'], string> = {
  user: 'あなた',
  main: 'メインセッション',
  manager: '記録',
  card: 'カード',
};

/** 前か後ろの発言の、同じボタンへ移る。たたんである分は飛ばす */
function move(e: KeyboardEvent<HTMLButtonElement>): void {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  const box = e.currentTarget.closest('[role="log"]');
  const same = ['say-reply', 'say-copy', 'say-menu'].find((c) =>
    e.currentTarget.classList.contains(c),
  );
  if (same === undefined) return;
  e.preventDefault();
  const all = [...(box?.querySelectorAll<HTMLElement>(`.${same}`) ?? [])].filter((b) =>
    b.checkVisibility(),
  );
  const now = all.findIndex((b) => b === e.currentTarget);
  all[now + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
}

/** 会話の1つの発言。合わせている間だけ、横のボタンを見せる（見せ方はapp.css） */
export function Sayable({
  id,
  className,
  children,
}: {
  id: string;
  className: string;
  children: ReactNode;
}): ReactNode {
  const { open } = useContext(ReplyContext);
  const [near, setNear] = useState(false);
  return (
    <li
      id={placeOf(id)}
      className={`${className} sayable`}
      tabIndex={-1}
      data-near={near || open === id ? '' : undefined}
      // 指には「合わせる」がない。触れた発言にはフォーカスが移るので、それで見せる
      onPointerEnter={(e) => setNear(e.pointerType !== 'touch')}
      onPointerLeave={() => setNear(false)}
    >
      {children}
    </li>
  );
}

/** 元の発言へ移る時の、行き先の番号 */
export const placeOf = (message: string): string => `msg-${message}`;

/** 発言かカードの、返信、コピー、メニューのボタン。foldedは、たたんだ記録の中のもの */
export function SayBar({
  target,
  words,
  task,
  folded = false,
}: {
  target: Target;
  /** コピーする文。なければ、コピーのボタンを出さない */
  words?: string;
  /** どの作業の発言か */
  task?: string | undefined;
  folded?: boolean;
}): ReactNode {
  const { stop, onStop, onReply, open, menuOf, onMenu } = useContext(ReplyContext);
  const [told, setTold] = useState<'' | 'ok' | 'ng'>('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const { id, text } = target.to;
  const shared = {
    tabIndex: folded || stop === id ? 0 : -1,
    onFocus: () => {
      if (!folded) onStop(id);
    },
    onKeyDown: move,
  } as const;
  const copy = async (): Promise<void> => {
    let done: 'ok' | 'ng' = 'ok';
    try {
      await navigator.clipboard.writeText(words ?? '');
    } catch {
      done = 'ng';
    }
    setTold(done);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setTold(''), done === 'ok' ? 2000 : 8000);
  };
  return (
    <span className="say-bar">
      <button
        type="button"
        {...shared}
        className="icon say-reply"
        aria-label={`返信: ${text}`}
        title="返信"
        onClick={() => onReply(target)}
      >
        <CornerUpLeft size={16} aria-hidden="true" />
      </button>
      {words === undefined ? null : (
        <button
          type="button"
          {...shared}
          className="icon say-copy"
          aria-label={`コピー: ${text}`}
          title="文をコピー"
          onClick={() => void copy()}
        >
          {told === 'ok' ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <Copy size={16} aria-hidden="true" />
          )}
        </button>
      )}
      {menuOf(target, task).length === 0 ? null : (
        <button
          type="button"
          {...shared}
          className="icon say-menu"
          aria-label={`メニュー: ${text}`}
          title="メニュー"
          aria-haspopup="menu"
          aria-expanded={open === id}
          onClick={(e) => onMenu(target, task, e.currentTarget)}
        >
          <Ellipsis size={16} aria-hidden="true" />
        </button>
      )}
      <output className={told === '' ? 'sr' : 'say-told'}>
        {told === '' ? '' : told === 'ok' ? 'コピーしました' : CANNOT}
      </output>
    </span>
  );
}

/** 送信した返信の上に付く、元の発言。押すと、そこへ移る */
export function Original({ to }: { to: ReplyTo }): ReactNode {
  const { has, onGo } = useContext(ReplyContext);
  const words = (
    <>
      <CornerUpLeft size={16} aria-hidden="true" />
      <span className="one-line">
        <b>{WHO[to.who]}</b> {to.text}
      </span>
    </>
  );
  return has(to) ? (
    <button
      type="button"
      className="original"
      aria-label={`元の発言へ移動: ${WHO[to.who]}「${to.text}」`}
      onClick={() => onGo(to)}
    >
      {words}
    </button>
  ) : (
    <p className="original">
      {words}
      <span className="gone">
        {to.who === 'card' ? '答え終わったため' : '古いため'}、表示していません
      </span>
    </p>
  );
}

/** 入力欄の中に出す、これから送信する返信の相手 */
export function ReplyBand({ to, onCancel }: { to: ReplyTo; onCancel: () => void }): ReactNode {
  return (
    <section className="replying" aria-label="返信先">
      <CornerUpLeft size={16} aria-hidden="true" />
      <p className="one-line" title={to.text}>
        <span className="mut">返信先</span> <b>{WHO[to.who]}</b> {to.text}
      </p>
      <IconButton label="返信をキャンセル" onClick={onCancel}>
        <X size={16} aria-hidden="true" />
      </IconButton>
    </section>
  );
}
