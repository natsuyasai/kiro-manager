import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './app.css';
import { ClientContext, httpClient } from './client.ts';

const KEY = 'kiro-manager-key';

/** 鍵はURLの#の後ろに付いて届く。受け取ったら、URLからは消す */
function takeKey(): string {
  const given = new URLSearchParams(location.hash.slice(1)).get('k');
  if (given !== null) {
    sessionStorage.setItem(KEY, given);
    history.replaceState(null, '', '/');
  }
  return sessionStorage.getItem(KEY) ?? '';
}

const theme = localStorage.getItem('km-theme');
if (theme === 'dark' || theme === 'light') document.documentElement.dataset['theme'] = theme;

const root = document.querySelector('#root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <ClientContext value={httpClient(takeKey())}>
        <App />
      </ClientContext>
    </StrictMode>,
  );
}
