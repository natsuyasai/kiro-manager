// アプリ設定のうち、ブラウザーごとに決まるもの。インストールと、デスクトップ通知。
import { useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { APP_NAME } from '../../shared/app.ts';
import { NotifierContext, useNotifying } from '../browser/notifier.ts';
import { ShellContext, useInstall } from '../browser/shell.ts';
import { consoleHere, entry, onWindows } from '../common/host.ts';
import { Button, Care, Checkbox } from '../common/parts.tsx';

export function InstallSection({ temporary }: { temporary: boolean }): ReactNode {
  const shell = useContext(ShellContext);
  const install = useInstall();
  return (
    <section className="stack" aria-label="アプリのインストール">
      <h2>アプリのインストール</h2>
      {install === 'window' ? (
        <p>インストールしたウィンドウで開いています。</p>
      ) : temporary ? (
        <Care>
          今回だけのアドレスで開いているため、インストールできません。{consoleHere()}
          の注意を確認してください。
        </Care>
      ) : install === 'done' ? (
        <p>
          インストールしました。次からは、{onWindows() ? 'スタートメニュー' : 'アプリの一覧'}
          の「{APP_NAME}」で開けます。
        </p>
      ) : (
        <>
          <p>
            専用のウィンドウで開き、
            {onWindows() ? 'スタートメニューやタスクバー' : 'アプリの一覧やドック'}に置けます。
          </p>
          {install === 'ready' ? (
            <div className="actions">
              <Button onClick={() => void shell.askInstall()}>インストール</Button>
            </div>
          ) : (
            <p>
              ブラウザーのメニューからインストールします。Edgeは「…」→「その他のツール」→「アプリ」、Chromeは「︙」→「キャスト、保存、共有」にあります。
            </p>
          )}
        </>
      )}
      <p className="hint">
        使う時は、先に {entry('start')} で起動しておきます。ウィンドウを閉じても、作業は続きます。
      </p>
    </section>
  );
}

export function NotifySection(): ReactNode {
  const notifier = useContext(NotifierContext);
  const { permission, on, names } = useNotifying();
  const [busy, setBusy] = useState(false);
  const turnOn = async (): Promise<void> => {
    setBusy(true);
    try {
      await notifier.turnOn();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="stack" aria-label="デスクトップ通知">
      <h2>デスクトップ通知</h2>
      <p>
        画面を見ていない時に、確認が必要になったことと、作業の完了や停止を知らせます。初めはオフです。設定は、このブラウザーだけに効きます。
      </p>
      {permission === 'none' ? (
        <Care>このブラウザーでは、デスクトップ通知を使えません。</Care>
      ) : permission === 'denied' ? (
        <Care>
          ブラウザーで通知がブロックされています。アドレスバーの左のアイコン（インストールしたウィンドウでは、上の「…」）から、このサイトの通知を許可してください。
        </Care>
      ) : null}
      <div className="actions">
        {on ? (
          <Button onClick={() => notifier.turnOff()}>通知をオフにする</Button>
        ) : (
          <Button
            disabled={busy || permission === 'none' || permission === 'denied'}
            onClick={() => void turnOn()}
          >
            通知をオンにする
          </Button>
        )}
        <output>{on ? '今はオンです。' : '今はオフです。'}</output>
      </div>
      {on ? (
        <Checkbox checked={names} onChange={(next) => notifier.setNames(next)}>
          通知に作業の名前も出す
        </Checkbox>
      ) : null}
      <p className="hint">
        通知には、種類とプロジェクトの名前だけを出します。コマンドや会話の文は出しません。アプリの画面を1つも開いていない間は届きません。最小化しておけば届きます。
      </p>
    </section>
  );
}
