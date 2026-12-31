// 本物のブラウザーの機能を、NotifierとShellが使う形にする。決まりは持たない。
import { openIn } from '../../shared/notices.ts';
import type { Shown, Target } from '../../shared/notices.ts';
import { VERSION } from '../../shared/version.ts';
import { dig } from '../../server/common/json.ts';
import { consoleHere } from '../common/host.ts';
import type { NotifyEnv } from './notifier.ts';
import { keyIn, readUrl } from './shell.ts';
import type { Install, Shell } from './shell.ts';
import { started } from './start.ts';

const KEY = 'kiro-manager-key';
const WINDOW = 'kiro-manager-window';
const ONE = 'kiro-manager-notify-one';
const ICON = '/icon-192.png';

/** 今の鍵。同じブラウザーのどの画面も、いちばん新しい鍵を使う */
export const currentKey = (): string => localStorage.getItem(KEY) ?? '';

/** 今のアプリの鍵なら覚える。ほかのページが作ったリンクの、でたらめな鍵で上書きさせない */
async function keep(key: string): Promise<boolean> {
  const r = await fetch('/api/hello', { headers: { 'x-key': key, 'x-app': VERSION } });
  if (r.status === 401) return false;
  localStorage.setItem(KEY, key);
  return true;
}

/** 鍵はURLの#の後ろに付いて届く。受け取ったら、URLからは消す */
export async function takeKey(): Promise<void> {
  const given = keyIn(location.hash);
  if (given === null) return;
  history.replaceState(null, '', '/');
  await keep(given).catch(() => false);
}

/** 放すか、画面が閉じるまで持つ */
function hold(name: string): () => void {
  const { promise, resolve } = Promise.withResolvers<void>();
  void navigator.locks.request(name, { mode: 'shared' }, async () => await promise);
  return resolve;
}
const held = async (): Promise<string[]> =>
  ((await navigator.locks.query()).held ?? []).map((l) => l.name ?? '');

/** 利用者が、この画面を見ている */
const inFront = (): boolean => document.visibilityState === 'visible' && document.hasFocus();
const keysOf = (data: unknown): string[] => {
  const keys = dig(data, 'keys');
  return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [];
};
export function targetOf(open: unknown): Target | null {
  const [project, task, turn] = ['project', 'task', 'turn'].map((k) => dig(open, k));
  if (typeof project !== 'string') return null;
  return {
    project,
    task: typeof task === 'string' ? task : null,
    ...(typeof turn === 'string' ? { turn } : {}),
  };
}

/** サービスワーカーを使えないブラウザーや開き方でも、画面は出す */
const hasWorker = (): boolean => 'serviceWorker' in navigator;

async function worker(): Promise<ServiceWorkerRegistration | undefined> {
  if (!hasWorker()) return undefined;
  const found = await navigator.serviceWorker.getRegistration();
  return found?.active === null ? undefined : found;
}

export function browserEnv(): NotifyEnv {
  const usable = 'Notification' in window && 'locks' in navigator;
  const plain = new Set<Notification>();
  let open: ((target: Target | null) => void) | null = null;
  return {
    permission: () => (usable ? Notification.permission : 'none'),
    ask: async () => (usable ? await Notification.requestPermission() : 'none'),
    read: (name) => localStorage.getItem(name),
    write: (name, value) => localStorage.setItem(name, value),
    hold: (name) => (usable ? hold(name) : () => undefined),
    held,
    alone: async (run) => {
      await navigator.locks.request(ONE, run);
    },
    show: async ({ title, body, tag, keys, open: target }: Shown) => {
      const options = { body, tag, icon: ICON, lang: 'ja', data: { keys, open: target } };
      const by = await worker();
      if (by !== undefined) {
        await by.showNotification(title, options);
        return;
      }
      // 今回だけのアドレスで開いた時は、サービスワーカーがない
      const n = new Notification(title, options);
      plain.add(n);
      n.addEventListener('close', () => plain.delete(n));
      n.addEventListener('click', () => {
        window.focus();
        n.close();
        open?.(target);
      });
    },
    sweep: async (old) => {
      const all = [...((await (await worker())?.getNotifications()) ?? []), ...plain];
      for (const n of all) if (old(keysOf(n.data))) n.close();
    },
    focused: inFront,
    onFocus: (changed) => {
      for (const name of ['focus', 'blur']) window.addEventListener(name, changed);
      document.addEventListener('visibilitychange', changed);
    },
    onOpen: (next) => {
      open = next;
      if (hasWorker())
        navigator.serviceWorker.addEventListener('message', (e: MessageEvent<unknown>) => {
          if (dig(e.data, 'type') === 'open') next(targetOf(dig(e.data, 'open')));
        });
      // 通知を押して新しく開いた画面には、開くものがアドレスに書いてある。受け取ったら、アドレスからは消す
      const asked = openIn(location.search);
      if (asked === null) return;
      history.replaceState(null, '', `/${location.hash}`);
      next(targetOf(asked.open));
    },
  };
}

/** ChromeとEdgeだけが出す知らせ。標準の型にはない */
interface InstallPrompt extends Event {
  prompt: () => Promise<unknown>;
}

export function browserShell(): Shell {
  const inWindow = matchMedia('(display-mode: standalone)').matches;
  let state: Install = inWindow ? 'window' : 'manual';
  let prompt: InstallPrompt | null = null;
  const listeners = new Set<() => void>();
  const become = (next: Install): void => {
    state = next;
    for (const changed of listeners) changed();
  };
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- この名前の知らせは、必ずこの形
    prompt = e as InstallPrompt;
    become('ready');
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    if (!inWindow) become('done');
  });
  if (inWindow && 'locks' in navigator) hold(WINDOW);
  return {
    install: () => state,
    subscribe: (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    askInstall: async () => {
      const now = prompt;
      // 1つの知らせで開ける確認は、1回だけ
      prompt = null;
      become('manual');
      await now?.prompt();
    },
    takeUrl: async (text) => {
      const found = readUrl(text, location.origin);
      if ('error' in found) return found.error;
      const kept = await keep(found.key).catch(() => false);
      return kept
        ? null
        : `今の起動の鍵ではありません。いちばん新しい${consoleHere()}のURLをコピーしてください。`;
    },
    onKey: (changed) => {
      const heard = (e: StorageEvent): void => {
        if (e.key === KEY) changed();
      };
      window.addEventListener('storage', heard);
      return () => window.removeEventListener('storage', heard);
    },
    beside: async () => !inWindow && 'locks' in navigator && (await held()).includes(WINDOW),
    front: inFront,
    onFront: (changed) => {
      const names = ['focus', 'blur'] as const;
      for (const name of names) window.addEventListener(name, changed);
      document.addEventListener('visibilitychange', changed);
      return () => {
        for (const name of names) window.removeEventListener(name, changed);
        document.removeEventListener('visibilitychange', changed);
      };
    },
    reload: () => location.reload(),
    close: () => window.close(),
    restarted: async (signal) => await started(true, signal),
  };
}
