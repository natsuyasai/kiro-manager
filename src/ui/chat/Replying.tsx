// 発言への返信。発言ごとのメニュー、入力欄の返信先、送信した返信に付く元の発言。
import { CornerUpLeft, Ellipsis, X } from 'lucide-react';
import { createContext, useContext } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Target } from '../../shared/reply-to.ts';
import type { ReplyTo } from '../../shared/types.ts';
import { IconButton } from '../common/parts.tsx';

interface ReplyTools {
  /** Tabで止まるメニューのボタン。ほかへは、上下の矢印キーで動く */
  stop: string;
  onStop: (id: string) => void;
  /** メニューを開いている発言 */
  open: string | null;
  onMenu: (target: Target, button: HTMLButtonElement) => void;
  /** 元の発言が、今の会話の中にあるか */
  has: (to: ReplyTo) => boolean;
  onGo: (to: ReplyTo) => void;
}

const nothing = (): void => undefined;
export const ReplyContext = createContext<ReplyTools>({
  stop: '',
  onStop: nothing,
  open: null,
  onMenu: nothing,
  has: () => false,
  onGo: nothing,
});

const WHO: Record<ReplyTo['who'], string> = {
  user: 'あなた',
  main: 'メインセッション',
  manager: '記録',
  card: 'カード',
};

/** 前か後ろの発言のメニューのボタンへ移る。たたんである分は飛ばす */
function move(e: KeyboardEvent<HTMLButtonElement>): void {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  e.preventDefault();
  const box = e.currentTarget.closest('[role="log"]');
  const all = [...(box?.querySelectorAll<HTMLElement>('.say-menu') ?? [])].filter((b) =>
    b.checkVisibility(),
  );
  const now = all.findIndex((b) => b === e.currentTarget);
  all[now + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
}

/** 発言かカードのメニューを開くボタン。foldedは、たたんだ記録の中のもの */
export function SayMenu({
  target,
  folded = false,
}: {
  target: Target;
  folded?: boolean;
}): ReactNode {
  const { stop, onStop, open, onMenu } = useContext(ReplyContext);
  const { id, text } = target.to;
  return (
    <button
      type="button"
      className="icon say-menu"
      aria-label={`メニュー: ${text}`}
      title="メニュー（返信）"
      aria-haspopup="menu"
      aria-expanded={open === id}
      tabIndex={folded || stop === id ? 0 : -1}
      onFocus={() => {
        if (!folded) onStop(id);
      }}
      onKeyDown={move}
      onClick={(e) => onMenu(target, e.currentTarget)}
    >
      <Ellipsis size={16} aria-hidden="true" />
    </button>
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
