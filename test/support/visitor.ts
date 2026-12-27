// サービスワーカーを動かすブラウザーの真似。覚えたものと、アプリへの通信は本物と同じ順に使う。
import { setUp } from '../../src/ui/browser/worker.ts';
import type { WorkerScope } from '../../src/ui/browser/worker.ts';

type Listener = (e: never) => void;

export interface FakePage {
  focused: number;
  got: unknown[];
}

export class Visitor {
  url = '';
  /** 名前ごとの、覚えたもの */
  readonly kept = new Map<string, Map<string, Response>>();
  /** 開いている画面。最近使った順 */
  readonly pages: FakePage[] = [];
  opened: string[] = [];
  readonly #listeners = new Map<string, Listener>();

  constructor() {
    const scope = {
      addEventListener: (name: string, run: Listener) => this.#listeners.set(name, run),
      caches: {
        open: async (name: string) => {
          const files = this.kept.get(name) ?? new Map<string, Response>();
          this.kept.set(name, files);
          return await Promise.resolve({
            addAll: async (all: string[]) => {
              for (const f of all) {
                const r = await fetch(this.url + f);
                if (!r.ok) throw new TypeError(`${f} ${r.status}`);
                files.set(f, r);
              }
            },
          });
        },
        keys: async () => await Promise.resolve([...this.kept.keys()]),
        delete: async (name: string) => await Promise.resolve(this.kept.delete(name)),
        match: async (f: string) => {
          const hit = [...this.kept.values()].find((files) => files.has(f))?.get(f);
          return await Promise.resolve(hit?.clone());
        },
      },
      fetch: async (r: Request) => await fetch(r.url),
      skipWaiting: async () => await Promise.resolve(),
      clients: {
        claim: async () => await Promise.resolve(),
        matchAll: async () =>
          await Promise.resolve(
            this.pages.map((p) => ({
              focus: async () => await Promise.resolve(p.focused++),
              postMessage: (m: unknown) => p.got.push(m),
            })),
          ),
        openWindow: async (url: string) => await Promise.resolve(this.opened.push(url)),
      },
    };
    setUp(scope as unknown as WorkerScope);
  }

  /** 出来事を起こし、サービスワーカーが頼んだ仕事が終わるまで待つ */
  async happen(name: string, about: object = {}): Promise<unknown> {
    let work: Promise<unknown> | undefined;
    const take = (p: Promise<unknown>): void => {
      work = p;
    };
    const e = { ...about, waitUntil: take, respondWith: take };
    this.#listeners.get(name)?.(e as never);
    return await work;
  }

  /** 初めて開いた時。止まっている時の画面を覚える */
  async first(url: string): Promise<void> {
    this.url = url;
    await this.happen('install');
    await this.happen('activate');
  }

  /** ブラウザーに任せたものは、undefinedを返す */
  async ask(at: string, o: { mode?: string; cache?: string } = {}): Promise<Response | undefined> {
    const request = { url: this.url + at, mode: 'cors', cache: 'default', ...o };
    return (await this.happen('fetch', { request })) as Response | undefined;
  }

  async open(): Promise<string> {
    return (await (await this.ask('/', { mode: 'navigate' }))?.text()) ?? '';
  }
}
