// どの画面でも使う、小さな部品。
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { ChevronRight, Folder, TriangleAlert } from 'lucide-react';
import type { TaskState, TaskView } from '../shared/types.ts';
import { StateIcon } from './icons.tsx';
import { needsUser, STATE_LABEL } from '../shared/states.ts';

type Tone = 'primary' | 'plain' | 'danger' | 'quiet';

interface ButtonProps {
  children: ReactNode;
  /** primaryは1画面に1つだけ。次に押すボタンに使う */
  tone?: Tone;
  type?: 'button' | 'submit';
  small?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  label?: string;
}

export function Button({
  children,
  tone = 'plain',
  type = 'button',
  small = false,
  disabled = false,
  onClick,
  buttonRef,
  label,
}: ButtonProps): ReactNode {
  return (
    <button
      ref={buttonRef}
      // oxlint-disable-next-line react/button-has-type -- 型でbuttonかsubmitだけに決めている
      type={type}
      className={`button ${tone}${small ? ' small' : ''}`}
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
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

const PATH = /((?:[A-Za-z]:[\\/]|\/)[^\s「」『』、。]+)/;
/** 文の中の場所だけを、読みやすい形にする */
export function Prose({ children }: { children: string }): ReactNode {
  return children.split(PATH).map((part, i) =>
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

const toneOf = (state: TaskState): ChipTone => {
  if (state === 'done') return 'ok';
  if (state === 'dropped') return 'end';
  if (state === 'stopped') return 'ng';
  return needsUser({ state, checking: false }) ? 'you' : 'run';
};

export function TaskChip({
  task,
}: {
  task: Pick<TaskView, 'state' | 'checking' | 'asking'>;
}): ReactNode {
  if (task.asking) return <StatusChip tone="you">許可待ち</StatusChip>;
  if (task.checking) return <StatusChip tone="run">確認中</StatusChip>;
  return <StatusChip tone={toneOf(task.state)}>{STATE_LABEL[task.state]}</StatusChip>;
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}分${s % 60}秒`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}時間${m % 60}分` : `${Math.floor(h / 24)}日`;
}

/** その時刻から今までの長さ。1秒ごとに進む */
export function Elapsed({ since }: { since: string }): ReactNode {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <time dateTime={since}>{duration(now - Date.parse(since))}</time>;
}

export const clock = (at: string): string =>
  new Date(at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });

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
}: FieldProps): ReactNode {
  const id = useId();
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const bad = error !== undefined;
  useEffect(() => {
    if (bad) input.current?.focus();
  }, [bad]);
  const notes = [hint === undefined ? '' : `${id}-hint`, bad ? `${id}-error` : ''];
  const shared = {
    ref: input,
    id,
    value,
    placeholder,
    'aria-invalid': bad,
    'aria-describedby': notes.filter((n) => n !== '').join(' ') || undefined,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {rows > 1 ? <textarea rows={rows} {...shared} /> : <input type="text" {...shared} />}
      {hint === undefined ? null : (
        <p className="hint" id={`${id}-hint`}>
          {hint}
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

/** 確かめる窓。最初は「やめる」を選んでおく */
export function ConfirmDialog({
  title,
  children,
  action,
  danger = false,
  busy = false,
  onYes,
  onClose,
}: ConfirmProps): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    const before = document.activeElement;
    dialog?.showModal();
    // 開いた時に選ばれるのは、消すボタンではなく「やめる」にする
    safe.current?.focus();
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
    >
      <div className="stack">
        <h2 id={id}>{title}</h2>
        {children}
        <div className="actions end">
          {action === null ? null : (
            <Button tone={danger ? 'danger' : 'primary'} disabled={busy} onClick={onYes ?? onClose}>
              {action}
            </Button>
          )}
          <Button buttonRef={safe} onClick={onClose}>
            {action === null ? '閉じる' : 'やめる'}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

/** 「あなたの番」のカード。見出しはF6や、答えた後に選ばれる */
export function Card({
  title,
  since,
  chip,
  children,
  headingRef,
}: {
  title: string;
  since?: string;
  chip?: ReactNode;
  children: ReactNode;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}): ReactNode {
  const id = useId();
  return (
    <section className="card" aria-labelledby={id}>
      <p className="card-top">
        {chip ?? (
          <span className="yours">
            <StateIcon mark="you" />
            あなたの番
          </span>
        )}
        {since === undefined ? null : (
          <span className="mut">
            <Elapsed since={since} />
          </span>
        )}
      </p>
      <h2 id={id} ref={headingRef} tabIndex={-1} data-turn>
        {title}
      </h2>
      {children}
    </section>
  );
}

export const megabytes = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
