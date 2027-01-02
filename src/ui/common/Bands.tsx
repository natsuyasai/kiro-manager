// 画面の上に出す帯。接続が切れた時と、同じアプリを2つ開いている時。
import { AppWindow } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ShellContext } from '../browser/shell.ts';
import { consoleHere, entry } from './host.ts';
import { Button, Field } from './parts.tsx';

/** cut: つながらない / key: 鍵が違う / old: アプリの版が違う / refused: そのほかの理由で断られた */
export interface Lost {
  why: 'cut' | 'key' | 'old' | 'refused';
  text: string;
}

/** 起動し直すと鍵が変わる。同じブラウザーで開いた画面からは自動で届き、ほかの時はここに貼り付ける */
function KeyForm({ onTaken }: { onTaken: () => void }): ReactNode {
  const shell = useContext(ShellContext);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | undefined>();
  const take = async (): Promise<void> => {
    const why = await shell.takeUrl(url);
    setError(why ?? undefined);
    if (why === null) onTaken();
  };
  return (
    <form
      className="key-form"
      onSubmit={(e) => {
        e.preventDefault();
        void take();
      }}
    >
      <Field
        label={`${consoleHere()}に表示されたURL`}
        value={url}
        onChange={setUrl}
        placeholder="http://127.0.0.1:…/#k=…"
        error={error}
      />
      <Button type="submit" tone="primary">
        接続
      </Button>
    </form>
  );
}

export function LostBand({ lost, onRetry }: { lost: Lost; onRetry: () => void }): ReactNode {
  const shell = useContext(ShellContext);
  return (
    <div className="lost">
      <p role="alert">
        <b>{lost.text}</b>{' '}
        {lost.why === 'key'
          ? `${entry('start')} が開いた画面を使うか、URLを貼り付けてください。`
          : lost.why === 'old'
            ? '再読み込みしても、書きかけの文は残ります。送信していない添付は、もう一度付けてください。'
            : `${lost.why === 'cut' ? 'つながるまで、自動で試しています。' : ''}入力中の文は、この画面に残っています。`}
      </p>
      {lost.why === 'key' ? (
        <KeyForm onTaken={onRetry} />
      ) : lost.why === 'old' ? (
        <Button small onClick={() => shell.reload()}>
          再読み込み
        </Button>
      ) : (
        <Button small onClick={onRetry}>
          再接続
        </Button>
      )}
    </div>
  );
}

/** start.cmdが開いたタブは、インストールしたウィンドウに鍵を渡したら、もう要らない */
export function BesideBand(): ReactNode {
  const shell = useContext(ShellContext);
  const [beside, setBeside] = useState(false);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    let gone = false;
    const look = async (): Promise<void> => {
      const found = await shell.beside();
      if (!gone) setBeside(found);
    };
    void look();
    return () => {
      gone = true;
    };
  }, [shell]);
  if (!beside) return null;
  return (
    <section className="note-band" aria-label="インストールしたウィンドウ">
      <AppWindow size={16} aria-hidden="true" />
      <p>
        <b>インストールしたウィンドウにも接続しています。</b> このタブは閉じてかまいません。
      </p>
      <Button
        small
        onClick={() => {
          setAsked(true);
          shell.close();
        }}
      >
        このタブを閉じる
      </Button>
      <output>{asked ? '閉じない時は、タブの×を押してください。' : ''}</output>
    </section>
  );
}
