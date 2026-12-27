import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './app.css';
import { Notifier, NotifierContext } from './browser/notifier.ts';
import { browserEnv, browserShell, currentKey, takeKey } from './browser/real.ts';
import { ShellContext } from './browser/shell.ts';
import { ClientContext, httpClient } from './common/client.ts';

// インストールできるという知らせは早く届くので、描く前に待ち受ける
const shell = browserShell();
const notifier = new Notifier(browserEnv());
// 動いていない時の画面と、通知のため。今回だけのアドレスで開いた時は、アプリが断る
if ('serviceWorker' in navigator)
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
await takeKey();

const root = document.querySelector('#root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <ShellContext value={shell}>
        <NotifierContext value={notifier}>
          <ClientContext value={httpClient(currentKey)}>
            <App />
          </ClientContext>
        </NotifierContext>
      </ShellContext>
    </StrictMode>,
  );
}
