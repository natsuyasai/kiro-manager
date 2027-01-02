// どの画面でも使う、小さな部品。
import { createContext, Fragment, useContext, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode, Ref, RefObject } from 'react';
import { ChevronRight, Folder, TriangleAlert } from 'lucide-react';
import { splitPaths } from '../../shared/prose.ts';
import { KEY_HINT, onEnter as whatEnterDoes } from '../../shared/keys.ts';
import type { SendKey, TaskView } from '../../shared/types.ts';
import { StateIcon } from './icons.tsx';
import { needsUser, stateText } from '../../shared/states.ts';

/** 文を送る欄で使う、送信のキー */
export const SendKeyContext = createContext<SendKey>('enter');

/** 1行の欄のEnterで送信しない。押すと作業が始まるなど、取り消せないことが起きるフォームで使う */
export const QuietEnterContext = createContext(false);

/** 会話の中の別のカードに答えた直後。カードの位置がずれるので、少しの間は押せない */
export const SettlingContext = createContext(false);

/** カードの中のボタンに、答えた直後であることを伝える。マウスだけでなく、キーボードでも押せなくする */
const HeldContext = createContext(false);

type Tone = 'primary' | 'plain' | 'danger' | 'quiet';

interface ButtonProps {
  children: ReactNode;
  /** primaryは1画面に1つだけ。次に押すボタンに使う */
  tone?: Tone;
  type?: 'button' | 'submit';
  small?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  /** 窓を開いた時に、これを選んでおく */
  first?: boolean;
  label?: string;
  /** 選ぶボタンで、今これが選ばれているか */
  pressed?: boolean;
  /** 押すと、ボタンの並びが入力欄に入れ替わる。やめた時に、ここへ戻る（useSwap） */
  opener?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  children,
  tone = 'plain',
  type = 'button',
  small = false,
  disabled = false,
  onClick,
  first = false,
  label,
  pressed,
  opener = false,
  ref,
}: ButtonProps): ReactNode {
  const held = useContext(HeldContext);
  return (
    <button
      ref={ref}
      data-first={first ? '' : undefined}
      data-opener={opener ? '' : undefined}
      // oxlint-disable-next-line react/button-has-type -- 型でbuttonかsubmitだけに決めている
      type={type}
      className={`button ${tone}${small ? ' small' : ''}`}
      disabled={disabled || held}
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
    >
      {children}
    </button>
  );
}

/** 絵だけのボタン。名前は、読み上げと、マウスを置いた時の説明の両方に使う */
export function IconButton({
  label,
  children,
  onClick,
  tabIndex,
  menu,
}: {
  label: string;
  children: ReactNode;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  tabIndex?: number;
  /** メニューを開くボタンなら、今開いているか */
  menu?: boolean;
}): ReactNode {
  return (
    <button
      type="button"
      className="icon"
      aria-label={label}
      title={label}
      tabIndex={tabIndex}
      aria-haspopup={menu === undefined ? undefined : 'menu'}
      aria-expanded={menu}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export type ChipTone = 'you' | 'run' | 'ok' | 'ng' | 'end';
const MARK = { you: 'you', run: 'run', ok: 'done', ng: 'ng', end: 'end' } as const;

/** 色だけに頼らず、印と文字でも伝える */
export function StatusChip({ tone, children }: { tone: ChipTone; children: ReactNode }): ReactNode {
  return (
    <span className={`chip ${tone}`}>
      <StateIcon mark={MARK[tone]} />
      {children}
    </span>
  );
}

/** 長い場所は、区切りの後ろで折り返す */
export function PathText({ children }: { children: string }): ReactNode {
  const parts = children.split(/(?<=[\\/])/);
  return (
    <span className={children.length > 30 ? 'path' : 'path short'}>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {p}
          <wbr />
        </Fragment>
      ))}
    </span>
  );
}

/** 文の中の場所だけを、読みやすい形にする */
export function Prose({ children }: { children: string }): ReactNode {
  return splitPaths(children).map((part, i) =>
    // splitの決まりで、1つおきに場所が来る
    i % 2 === 1 ? <PathText key={i}>{part}</PathText> : part,
  );
}

/** 作業の場所 */
export function PlaceTag({ children }: { children: ReactNode }): ReactNode {
  return (
    <span className="tag">
      <Folder size={16} aria-hidden="true" />
      {children}
    </span>
  );
}

/** 開け閉めする欄。印は、どこでも同じものを使う */
export function Fold({
  title,
  children,
  open = false,
  className = '',
}: {
  title: ReactNode;
  children: ReactNode;
  open?: boolean;
  className?: string;
}): ReactNode {
  return (
    <details open={open} className={`fold ${className}`}>
      <summary>
        <ChevronRight className="twist" size={16} aria-hidden="true" />
        <span>{title}</span>
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

type Chipped = Pick<TaskView, 'state' | 'checking' | 'asking'> &
  Pick<Partial<TaskView>, 'led' | 'next'>;

const toneOf = (task: Chipped): ChipTone => {
  const { state } = task;
  // マージ待ちは、作業としては終わっている
  if (state === 'done' || state === 'ready') return 'ok';
  if (state === 'dropped') return 'end';
  if (state === 'stopped') return 'ng';
  if (state === 'queued' || task.next !== undefined) return 'end';
  return needsUser(task) ? 'you' : 'run';
};

export function TaskChip({ task }: { task: Chipped }): ReactNode {
  if (task.asking) return <StatusChip tone="you">許可待ち</StatusChip>;
  if (task.checking) return <StatusChip tone="run">検査中</StatusChip>;
  return <StatusChip tone={toneOf(task)}>{stateText(task)}</StatusChip>;
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}分${s % 60}秒`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}時間${m % 60}分` : `${Math.floor(h / 24)}日`;
}

/** おおよその長さ。一覧で、数字が動き続けないようにする */
export function roughly(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 1) return '1分未満';
  if (m < 60) return `${m}分`;
  return m < 60 * 24 ? `${Math.floor(m / 60)}時間` : `${Math.floor(m / 60 / 24)}日`;
}

/** 今の時刻。1秒ごとに進む */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** その時刻から今までの長さ。1秒ごとに進む */
export function Elapsed({ since }: { since: string }): ReactNode {
  const now = useNow();
  return <time dateTime={since}>{duration(now - Date.parse(since))}</time>;
}

/**
 * カードの中で、ボタンの並びと入れ替わる入力欄。開いたら初めの欄へ、やめたら開いたボタンへ、キーボードの位置を移す。
 * 返したものをカードに付け、入力欄を囲む所に data-swap を、開くボタンに opener を付ける
 */
export function useSwap(open: boolean): RefObject<HTMLElement | null> {
  const box = useRef<HTMLElement>(null);
  const before = useRef(open);
  useEffect(() => {
    if (before.current === open) return;
    before.current = open;
    const to = open ? '[data-swap] :is(input, textarea)' : '[data-opener]';
    box.current?.querySelector<HTMLElement>(to)?.focus();
  }, [open]);
  return box;
}

/** コピーできた知らせを出しておく時間と、できなかった知らせを出しておく時間 */
const TOLD_MS = { ok: 2000, ng: 8000 } as const;

/**
 * コピーと、その結果の知らせ。知らせは、しばらくすると消える。
 * toldは、結果と、コピーした文。copyは、できたかどうかを返す
 */
export function useCopy(): {
  told: { done: 'ok' | 'ng'; text: string } | null;
  copy: (text: string) => Promise<boolean>;
} {
  const [told, setTold] = useState<{ done: 'ok' | 'ng'; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (text: string): Promise<boolean> => {
    let done: 'ok' | 'ng' = 'ok';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      done = 'ng';
    }
    setTold({ done, text });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setTold(null), TOLD_MS[done]);
    return done === 'ok';
  };
  return { told, copy };
}

/** 日付と時刻 */
export const day = (at: string): string =>
  new Date(at).toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** 今日なら時刻だけ。前の日の分には、日付も付ける */
export const clock = (at: string): string =>
  new Date(at).toDateString() === new Date().toDateString()
    ? new Date(at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
    : day(at);

export function Alert({ children }: { children: ReactNode }): ReactNode {
  return children === null ? null : (
    <p className="error" role="alert">
      {children}
    </p>
  );
}

/** 注意。押す前に読んでほしいこと */
export function Care({ children }: { children: ReactNode }): ReactNode {
  return (
    <p className="care">
      <TriangleAlert size={16} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string | undefined;
  /** 2行以上なら、複数行の欄にする */
  rows?: number;
  placeholder?: string;
  /** あれば、決めたキーで送信する欄になる。使えるキーも欄の下に出す */
  onSend?: () => void;
  /** 1行の欄でEnterを押した時にすること */
  onEnter?: () => void;
  /** 設定にかかわらず、この欄で使う送信のキー */
  sendMode?: SendKey;
  /** 1行の欄の右に並べるボタン */
  beside?: ReactNode;
}

/** 誤りは欄のすぐ下に出し、直すまで消さない */
export function Field({
  label,
  value,
  onChange,
  hint,
  error,
  rows = 1,
  placeholder,
  onSend,
  onEnter,
  sendMode,
  beside,
}: FieldProps): ReactNode {
  const id = useId();
  const chosen = useContext(SendKeyContext);
  const mode = sendMode ?? chosen;
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const bad = error !== undefined;
  useEffect(() => {
    if (bad) input.current?.focus();
  }, [bad]);
  const help = onSend === undefined ? hint : [hint, KEY_HINT[mode]].filter(Boolean).join(' ');
  const notes = [help === undefined ? '' : `${id}-hint`, bad ? `${id}-error` : ''];
  const shared = {
    ref: input,
    id,
    value,
    placeholder,
    'aria-invalid': bad,
    'aria-describedby': notes.filter((n) => n !== '').join(' ') || undefined,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    const { isComposing, keyCode } = e.nativeEvent;
    const { key, shiftKey, ctrlKey, altKey, metaKey, repeat } = e;
    const press = { key, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, keyCode };
    const does = onSend === undefined ? 'none' : whatEnterDoes(press, mode);
    if (does === 'none') return;
    e.preventDefault();
    if (does === 'send') onSend?.();
  };
  const quiet = useContext(QuietEnterContext);
  const onLineKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== 'Enter' || (onEnter === undefined && !quiet)) return;
    e.preventDefault();
    // 日本語の変換を確定するEnterでは、何もしない
    if (!e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) onEnter?.();
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {rows > 1 ? (
        <textarea rows={rows} onKeyDown={onKeyDown} {...shared} />
      ) : beside === undefined ? (
        <input type="text" onKeyDown={onLineKey} {...shared} />
      ) : (
        <div className="beside">
          <input type="text" onKeyDown={onLineKey} {...shared} />
          {beside}
        </div>
      )}
      {help === undefined ? null : (
        <p className="hint" id={`${id}-hint`}>
          {help}
        </p>
      )}
      {bad ? (
        <p className="error" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface CheckProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}
export function Checkbox({ checked, onChange, children, disabled = false }: CheckProps): ReactNode {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

interface ModalProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
}

const show = (dialog: HTMLDialogElement): void => {
  dialog.showModal();
  // ここから始めると決めた所（data-start）があれば、そこへ。なければ、初めの入力欄か、選んでおくボタンへ
  const first =
    dialog.querySelector<HTMLElement>('[data-start]') ??
    dialog.querySelector<HTMLElement>('[data-first], input:not([type]), input, textarea');
  first?.focus();
};

/** 前面に出す窓。閉じたら、開いたボタンへ戻る */
export function Modal({ title, children, onClose }: ModalProps): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    const before = document.activeElement;
    if (dialog !== null) show(dialog);
    return () => {
      dialog?.close();
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={(e) => {
        // Escを続けて押すと、ブラウザーは止めさせずに窓を閉じる。画面の状態とずれないよう、出し直してから閉じる手順に入る
        if (e.target !== ref.current || ref.current.open) return;
        show(ref.current);
        onClose();
      }}
    >
      <div className="stack">
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

interface ConfirmProps {
  title: string;
  children: ReactNode;
  /** することをそのまま書く。「はい」にしない。nullなら閉じるだけ */
  action: string | null;
  danger?: boolean;
  busy?: boolean;
  onYes?: () => void;
  onClose: () => void;
}

/** 確かめる窓。最初は「キャンセル」を選んでおく */
export function ConfirmDialog({
  title,
  children,
  action,
  danger = false,
  busy = false,
  onYes,
  onClose,
}: ConfirmProps): ReactNode {
  return (
    <Modal title={title} onClose={onClose}>
      {children}
      {/* 入力する窓や会話のカードと同じに、することを左、やめることを右の端に置く */}
      <div className={action === null ? 'actions end' : 'actions'}>
        {action === null ? null : (
          <>
            <Button tone={danger ? 'danger' : 'primary'} disabled={busy} onClick={onYes ?? onClose}>
              {action}
            </Button>
            <span className="far" />
          </>
        )}
        <Button first onClick={onClose}>
          {action === null ? '閉じる' : 'キャンセル'}
        </Button>
      </div>
    </Modal>
  );
}

interface FormProps {
  title: string;
  children: ReactNode;
  /** 押すと起きることを書く。nullなら、決めるボタンは中身の側に置き、下は閉じるだけにする */
  action: string | null;
  ready: boolean;
  /** まだ押せない時の理由。欄の下に誤りが出ている時は、書かない */
  why?: string;
  busy: boolean;
  /** 入力した文がある。閉じる前に確かめる */
  dirty: boolean;
  /** 主なボタンのほかに置くもの */
  more?: ReactNode;
  /** 1行の欄のEnterでは決定しない */
  quietEnter?: boolean;
  /** 閉じるボタンの名前 */
  leave?: string;
  /** 入力が残ったまま閉じる時に、確かめる文とボタンの名前 */
  losing?: { text: string; yes: string; no: string };
  onSubmit: () => void;
  onClose: () => void;
}

const LOSING = {
  text: '閉じると、入力した内容は失われます。',
  yes: '破棄して閉じる',
  no: '入力に戻る',
};

/** 入力する窓。Escかキャンセルで閉じる。入力した文が消える時だけ、確かめる */
export function FormDialog({
  title,
  children,
  action,
  ready,
  why = '',
  busy,
  dirty,
  more,
  quietEnter = false,
  leave = 'キャンセル',
  losing = LOSING,
  onSubmit,
  onClose,
}: FormProps): ReactNode {
  const [leaving, setLeaving] = useState(false);
  const close = (): void => {
    if (leaving) setLeaving(false);
    else if (dirty) setLeaving(true);
    else onClose();
  };
  const warning = leaving && dirty;
  const stay = useRef<HTMLButtonElement>(null);
  const leaver = useRef<HTMLButtonElement>(null);
  /** 確かめる文を出す前に、キーボードの位置があった所 */
  const from = useRef<Element | null>(null);
  // 押した「キャンセル」は、確かめる文と入れ替わって消える。キーボードの位置を「入力に戻る」へ移し、戻った時に元の所へ返す
  useEffect(() => {
    if (warning) {
      from.current = document.activeElement ?? document.body;
      stay.current?.focus();
      return;
    }
    const before = from.current;
    from.current = null;
    if (before === null) return;
    const back = before instanceof HTMLElement && before.isConnected && before !== document.body;
    (back ? before : leaver.current)?.focus();
  }, [warning]);
  return (
    <Modal title={title} onClose={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) onSubmit();
        }}
      >
        <QuietEnterContext value={quietEnter}>{children}</QuietEnterContext>
        {warning ? (
          <div className="care" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />
            <div className="stack">
              <p>{losing.text}</p>
              <div className="actions">
                <Button tone="danger" onClick={onClose}>
                  {losing.yes}
                </Button>
                <Button ref={stay} onClick={() => setLeaving(false)}>
                  {losing.no}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- fieldsetは入力欄のまとまりに使う。ここはボタンの並び
          <div className="actions dialog-end" role="group" aria-label="窓の終わり">
            {action === null ? null : (
              <Button type="submit" tone="primary" disabled={busy || !ready}>
                {action}
              </Button>
            )}
            {ready || busy || why === '' ? null : <span className="mut">{why}</span>}
            {more}
            <span className="far" />
            <Button ref={leaver} onClick={close}>
              {leave}
            </Button>
          </div>
        )}
      </form>
    </Modal>
  );
}

/** カードの上に書いた作業の名前。同じワークスペースのカードが並んでも、読み上げで区別できるようにする */
export const CardOwner = createContext<string | undefined>(undefined);

/** 確認が必要なもののカード。見出しはF6や、答えた後に選ばれる */
export function Card({
  title,
  since,
  chip,
  children,
  ref,
}: {
  title: string;
  since?: string;
  chip?: ReactNode;
  children: ReactNode;
  ref?: Ref<HTMLElement>;
}): ReactNode {
  const id = useId();
  const owner = useContext(CardOwner);
  const settling = useContext(SettlingContext);
  return (
    <section
      ref={ref}
      className="card"
      aria-labelledby={owner === undefined ? id : `${owner} ${id}`}
    >
      <p className="card-top">
        {chip ?? (
          <span className="yours">
            <StateIcon mark="you" />
            確認が必要です
          </span>
        )}
        {since === undefined ? null : (
          <span className="mut">
            <Elapsed since={since} />
            前から
          </span>
        )}
      </p>
      <h2 id={id} tabIndex={-1} data-turn>
        {title}
      </h2>
      <HeldContext value={settling}>{children}</HeldContext>
    </section>
  );
}

export const megabytes = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
