// サービスワーカーの仕事。アプリが止まっている時の画面を出すことと、押された通知の画面を開くことだけ。
// アプリの画面そのものは覚えない。古い画面が、新しい版のアプリを操作しないようにするため。
import { openPath } from '../../shared/notices.ts';
import { VERSION } from '../../shared/version.ts';

const CACHE = `kiro-manager-${VERSION}`;
const OFFLINE = '/offline.html';
const FILES = [OFFLINE, '/offline.css', '/offline.js', '/icon.svg'];

interface Waits {
  waitUntil: (work: Promise<unknown>) => void;
}
interface Fetching {
  request: Request;
  respondWith: (answer: Promise<Response>) => void;
}
interface Pressed extends Waits {
  notification: { data: unknown; close: () => void };
}
interface Page {
  focus: () => Promise<unknown>;
  postMessage: (message: unknown) => void;
}

/** サービスワーカーの中で使えるもののうち、使う分だけ */
export interface WorkerScope {
  addEventListener: ((name: 'install' | 'activate', run: (e: Waits) => void) => void) &
    ((name: 'fetch', run: (e: Fetching) => void) => void) &
    ((name: 'notificationclick', run: (e: Pressed) => void) => void);
  caches: Pick<CacheStorage, 'open' | 'keys' | 'delete' | 'match'>;
  fetch: (request: Request) => Promise<Response>;
  skipWaiting: () => Promise<void>;
  clients: {
    claim: () => Promise<void>;
    matchAll: (o: { type: 'window'; includeUncontrolled: boolean }) => Promise<readonly Page[]>;
    openWindow: (url: string) => Promise<unknown>;
  };
}

async function keepFiles(scope: WorkerScope): Promise<void> {
  await (await scope.caches.open(CACHE)).addAll(FILES);
  await scope.skipWaiting();
}

/** 前の版が覚えたものを消して、開いている画面を受け持つ */
async function takeOver(scope: WorkerScope): Promise<void> {
  const old = (await scope.caches.keys()).filter((name) => name !== CACHE);
  await Promise.all(old.map(async (name) => await scope.caches.delete(name)));
  await scope.clients.claim();
}

export function setUp(scope: WorkerScope): void {
  /** まずアプリに聞き、止まっていれば、覚えたものを出す */
  const orKept = async (request: Request, kept: string): Promise<Response> => {
    try {
      return await scope.fetch(request);
    } catch (e) {
      const found = await scope.caches.match(kept);
      if (found === undefined) throw e;
      return found;
    }
  };

  scope.addEventListener('install', (e) => e.waitUntil(keepFiles(scope)));
  scope.addEventListener('activate', (e) => e.waitUntil(takeOver(scope)));

  scope.addEventListener('fetch', (e) => {
    const { pathname } = new URL(e.request.url);
    if (e.request.mode === 'navigate') e.respondWith(orKept(e.request, OFFLINE));
    else if (FILES.includes(pathname) && e.request.cache !== 'no-store')
      e.respondWith(orKept(e.request, pathname));
  });

  scope.addEventListener('notificationclick', (e) => {
    const { notification } = e;
    notification.close();
    const open = async (): Promise<void> => {
      // いちばん最近使った画面が、先に並ぶ
      const [page] = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const { data } = notification;
      const target = typeof data === 'object' && data !== null && 'open' in data ? data.open : null;
      if (page === undefined) {
        // 画面が1つもない時は、開くものをアドレスに書いて、新しい画面に渡す
        await scope.clients.openWindow(openPath(target));
        return;
      }
      await page.focus();
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- 相手は同じアプリの画面だけで、送り先を書く引数はない
      page.postMessage({ type: 'open', open: target });
    };
    e.waitUntil(open());
  });
}
