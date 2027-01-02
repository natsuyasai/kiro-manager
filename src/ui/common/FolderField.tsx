// フォルダのパスの欄。入力するか、「参照」で一覧から選ぶ。
import { Folder, FolderUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Folders } from '../../shared/types.ts';
import { useAction } from './client.ts';
import { onWindows } from './host.ts';
import { Alert, Button, Field, PathText } from './parts.tsx';

/** フォルダの一覧。ブラウザーの選択の窓では本当のパスが分からないので、アプリに聞きながら進む */
export function FolderPicker({
  start,
  action: text = 'このフォルダを選択',
  busy = false,
  onPick,
  onClose,
}: {
  /** 初めに開くフォルダ。開けなければ、ドライブの一覧から始める */
  start: string;
  action?: string;
  busy?: boolean;
  onPick: (dir: string) => void;
  onClose: () => void;
}): ReactNode {
  const { run, error, busy: loading } = useAction();
  const [now, setNow] = useState<Folders | null>(null);
  const [first] = useState(start);
  const head = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let left = false;
    const load = async (): Promise<void> => {
      const found =
        (first === '' ? null : await run('browse', { dir: first })) ??
        (await run('browse', { dir: '' }));
      if (!left && found !== null) setNow(found);
    };
    void load();
    return () => {
      left = true;
    };
  }, [first, run]);
  const at = now?.dir;
  // 押した行は消えるので、今のフォルダの名前へ移って読み上げる
  useEffect(() => {
    if (at !== undefined) head.current?.focus();
  }, [at]);
  const open = async (dir: string): Promise<void> => {
    if (loading) return;
    const found = await run('browse', { dir });
    if (found !== null) setNow(found);
  };
  return (
    <section className="box picker" aria-label="フォルダの一覧">
      <p ref={head} tabIndex={-1}>
        <span className="mut">今のフォルダ: </span>
        {at === undefined || at === '' ? (
          onWindows() ? (
            'このPC'
          ) : (
            'いちばん上'
          )
        ) : (
          <PathText>{at}</PathText>
        )}
      </p>
      <Alert>{error}</Alert>
      {at === undefined || at === '' ? null : (
        <div className="actions">
          <Button small onClick={() => void open('')}>
            {onWindows() ? 'ドライブの一覧へ' : 'いちばん上の一覧へ'}
          </Button>
        </div>
      )}
      {now === null ? null : (
        <ul className="plain folders">
          {now.up === null ? null : (
            <li>
              <button type="button" className="item" onClick={() => void open(now.up ?? '')}>
                <FolderUp size={16} aria-hidden="true" />
                1つ上へ
              </button>
            </li>
          )}
          {now.items.map((f) => (
            <li key={f.dir}>
              <button type="button" className="item" onClick={() => void open(f.dir)}>
                <Folder size={16} aria-hidden="true" />
                {f.name}
              </button>
            </li>
          ))}
          {now.items.length === 0 ? <li className="mut">この中にフォルダはありません。</li> : null}
          {now.more === 0 ? null : (
            <li className="mut">ほかに{now.more}件あります。パスを入力してください。</li>
          )}
        </ul>
      )}
      <div className="actions">
        <Button
          disabled={busy || at === undefined || at === ''}
          onClick={() => (at === undefined ? undefined : onPick(at))}
        >
          {text}
        </Button>
        <Button tone="quiet" onClick={onClose}>
          一覧を閉じる
        </Button>
      </div>
    </section>
  );
}

export function FolderField({
  label,
  value,
  onChange,
  onPick = onChange,
  hint,
  error,
  onEnter,
  start = '',
  pickLabel,
}: {
  label: string;
  value: string;
  onChange: (dir: string) => void;
  /** 一覧から選んだ時。なければ、入力した時と同じ */
  onPick?: (dir: string) => void;
  hint?: string;
  error?: string | undefined;
  onEnter?: () => void;
  /** 欄が空の時に、一覧を始めるフォルダ */
  start?: string;
  /** 同じページに「参照」がいくつもある時の、読み上げの名前 */
  pickLabel?: string;
}): ReactNode {
  const [picking, setPicking] = useState(false);
  return (
    <div className="stack">
      <Field
        label={label}
        value={value}
        onChange={onChange}
        {...(hint === undefined ? {} : { hint })}
        error={error}
        {...(onEnter === undefined ? {} : { onEnter })}
        beside={
          <Button
            {...(pickLabel === undefined ? {} : { label: pickLabel })}
            onClick={() => setPicking(!picking)}
          >
            参照
          </Button>
        }
      />
      {picking ? (
        <FolderPicker
          start={value.trim() === '' ? start : value}
          onPick={(dir) => {
            setPicking(false);
            onPick(dir);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </div>
  );
}
