// 入力欄に添付するファイル。選ぶ、貼り付ける、放すの、どれでも足せる。
import { File, ImageOff, LoaderCircle, Paperclip, X } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, DragEvent, ReactNode } from 'react';
import { FILE_MAX, FILES_MAX, sizeText, TOO_MANY, tooBig } from '../../shared/attached.ts';
import type { AttachedFile } from '../../shared/types.ts';
import { ClientContext, messageOf } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { Button, IconButton, Modal } from '../common/parts.tsx';

const isFile = (x: unknown): x is AttachedFile =>
  typeof x === 'object' && x !== null && 'id' in x && 'name' in x && 'size' in x;
const unpack = (text: string): AttachedFile[] => {
  const all: unknown = text === '' ? [] : JSON.parse(text);
  return Array.isArray(all) ? all.filter(isFile) : [];
};

/** 貼り付けた画像の名前。ブラウザーは、どれも image.png にする */
const PASTED = '貼り付けた画像.png';
const pasted = (f: globalThis.File): globalThis.File =>
  f.name === 'image.png' ? new globalThis.File([f], PASTED, { type: f.type }) : f;

export interface Attaching {
  files: readonly AttachedFile[];
  /** アプリに渡している途中の数 */
  sending: number;
  error: string | null;
  add: (files: readonly globalThis.File[]) => void;
  drop: (id: string) => void;
  /** 送信した分を外す。送っている間に足した分は残す */
  sent: (ids: readonly string[]) => void;
}

/** 選んだ時点でアプリに渡し、受け取った番号だけを覚える。ほかのページを開いて戻っても残る */
export function useAttaching(project: string): Attaching {
  const client = useContext(ClientContext);
  const [packed, setPacked] = useDraft(`files:${project}`);
  const [sending, setSending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const files = unpack(packed);
  /** いくつも同時に渡し終えても、互いの分を消さない */
  const now = useRef<readonly AttachedFile[]>(files);
  const keep = (next: readonly AttachedFile[]): void => {
    now.current = next;
    setPacked(next.length === 0 ? '' : JSON.stringify(next));
  };
  const give = async (file: globalThis.File): Promise<void> => {
    setSending((n) => n + 1);
    try {
      const made = await client.attach(project, file);
      keep([...now.current, made]);
    } catch (e) {
      setError(`「${file.name}」を添付できませんでした。${messageOf(e)}`);
    } finally {
      setSending((n) => n - 1);
    }
  };
  return {
    files,
    sending,
    error,
    add: (all) => {
      const big = all.find((f) => f.size > FILE_MAX);
      const fits = all.filter((f) => f.size <= FILE_MAX);
      const room = Math.max(0, FILES_MAX - now.current.length - sending);
      setError(big !== undefined ? tooBig(big.name) : fits.length > room ? TOO_MANY : null);
      for (const f of fits.slice(0, room)) void give(f);
    },
    drop: (id) => {
      setError(null);
      keep(now.current.filter((f) => f.id !== id));
      // 消せなくても、次に起動した時に片付く
      void client.do('dropFile', { project, id }).catch(() => undefined);
    },
    sent: (ids) => {
      setError(null);
      keep(now.current.filter((f) => !ids.includes(f.id)));
    },
  };
}

/** 貼り付けたもののうち、添付にする分。表計算などは、文と一緒に絵も入れるので、文を優先する */
export function filesPasted(e: ClipboardEvent): globalThis.File[] {
  const { files, types } = e.clipboardData;
  return types.includes('text/plain') ? [] : [...files].map(pasted);
}

const has = (e: DragEvent): boolean => e.dataTransfer.types.includes('Files');
/** 窓を開いている間は、会話には受け取らない。窓の上に放したものが、後ろの会話に添付されないようにする */
const blocked = (): boolean => document.querySelector('dialog[open]') !== null;

/** ファイルを引いてきている間だけtrue。会話のどこに放しても受け取る */
export function useDropping(add: (files: readonly globalThis.File[]) => void): {
  over: boolean;
  on: Record<'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop', (e: DragEvent) => void>;
} {
  const [over, setOver] = useState(false);
  useEffect(() => {
    // 会話の外に放しても、ブラウザーがそのファイルを開いて、この画面を閉じないようにする
    const stop = (e: globalThis.DragEvent): void => {
      if (e.dataTransfer?.types.includes('Files') === true) e.preventDefault();
    };
    addEventListener('dragover', stop);
    addEventListener('drop', stop);
    return () => {
      removeEventListener('dragover', stop);
      removeEventListener('drop', stop);
    };
  }, []);
  const enter = (e: DragEvent): void => {
    if (!has(e) || blocked()) return;
    e.preventDefault();
    setOver(true);
  };
  return {
    over,
    on: {
      onDragEnter: enter,
      onDragOver: enter,
      onDragLeave: (e) => {
        const to = e.relatedTarget;
        if (!(to instanceof Node && e.currentTarget.contains(to))) setOver(false);
      },
      onDrop: (e) => {
        setOver(false);
        if (!has(e) || blocked()) return;
        e.preventDefault();
        add([...e.dataTransfer.files]);
      },
    },
  };
}

const dataUrl = async (blob: Blob): Promise<string> =>
  await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () =>
      resolve(typeof reader.result === 'string' ? reader.result : ''),
    );
    reader.addEventListener('error', () => reject(new Error('画像を読めません。')));
    reader.readAsDataURL(blob);
  });

/** 渡した画像。鍵を付けて読みに行くので、アドレスを直に書かず、読んだ中身を見せる */
function Picture({
  project,
  file,
  large = false,
}: {
  project: string;
  file: AttachedFile;
  /** 大きく見せる窓の中。待っている間と読めない時の文を、見える形で出す */
  large?: boolean;
}): ReactNode {
  const client = useContext(ClientContext);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    const read = async (): Promise<void> => {
      const next = await dataUrl(await client.file(project, file.id));
      if (!gone) setUrl(next);
    };
    void read().catch(() => {
      if (!gone) setFailed(true);
    });
    return () => {
      gone = true;
    };
  }, [client, project, file.id]);
  if (url !== '') return <img src={url} alt={file.name} />;
  // 小さい枠では印だけを見せ、文は読み上げに渡す
  return (
    <span className="mut picture-wait">
      {failed ? (
        <ImageOff size={16} aria-hidden="true" />
      ) : (
        <LoaderCircle className="mark run" size={16} aria-hidden="true" />
      )}
      <span className={large ? undefined : 'sr'}>
        {failed ? '画像を表示できません' : '読み込んでいます…'}
      </span>
    </span>
  );
}

/** 発言か入力欄に並ぶ、渡したファイル。画像は押すと大きく見える */
export function Files({
  project,
  files,
  onDrop,
}: {
  project: string;
  files: readonly AttachedFile[];
  onDrop?: (id: string) => void;
}): ReactNode {
  const [large, setLarge] = useState<AttachedFile | null>(null);
  return (
    <>
      <ul className="attached" aria-label="添付">
        {files.map((f) => (
          <li key={f.id} className={f.image === true ? 'attached-file picture' : 'attached-file'}>
            {f.image === true ? (
              <button
                type="button"
                aria-label={`画像を拡大: ${f.name}`}
                onClick={() => setLarge(f)}
              >
                <Picture project={project} file={f} />
              </button>
            ) : (
              <File size={16} aria-hidden="true" />
            )}
            <span className="one-line" title={f.name}>
              {f.name}
            </span>
            <span className="mut">{sizeText(f.size)}</span>
            {onDrop === undefined ? null : (
              <IconButton label={`添付を外す: ${f.name}`} onClick={() => onDrop(f.id)}>
                <X size={16} aria-hidden="true" />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
      {large === null ? null : (
        <Modal title={large.name} onClose={() => setLarge(null)}>
          <div className="large-picture">
            <Picture project={project} file={large} large />
          </div>
          <div className="actions end">
            <Button first onClick={() => setLarge(null)}>
              閉じる
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** 入力欄の中の、添付の一覧 */
export function Attachments({
  project,
  attaching,
}: {
  project: string;
  attaching: Attaching;
}): ReactNode {
  const { files, sending, error, drop } = attaching;
  return (
    <>
      {files.length === 0 ? null : <Files project={project} files={files} onDrop={drop} />}
      {sending === 0 ? null : (
        <p className="mut">
          <LoaderCircle className="mark run" size={16} aria-hidden="true" /> 添付しています…
        </p>
      )}
      {error === null ? null : (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function AttachButton({ onAdd }: { onAdd: Attaching['add'] }): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="添付するファイル"
        onChange={(e) => {
          onAdd([...(e.target.files ?? [])]);
          // 同じファイルを、もう一度選べるようにする
          e.target.value = '';
        }}
      />
      <IconButton
        label="ファイルを添付（貼り付けや、ドラッグでも添付できます）"
        onClick={() => input.current?.click()}
      >
        <Paperclip size={16} aria-hidden="true" />
      </IconButton>
    </>
  );
}
