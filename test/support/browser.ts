// ブラウザーの、通知とインストールの真似。決まりは本物（NotifierとreadUrl）を使い、ここでは記録だけをする。
import type { Shown, Target } from '../../src/shared/notices.ts';
import { Notifier } from '../../src/ui/browser/notifier.ts';
import type { NotifyEnv, Permission } from '../../src/ui/browser/notifier.ts';
import { readUrl } from '../../src/ui/browser/shell.ts';
import type { Install, Shell } from '../../src/ui/browser/shell.ts';

export const ORIGIN = 'http://127.0.0.1:30000';
export const GOOD_KEY = 'atarashii-kagi-0123456789';

/** 同じブラウザーのどの画面からも見えるもの */
export class FakeBrowser {
  permission: Permission = 'default';
  /** 許可を求められた時の、利用者の答え */
  answer: Permission = 'granted';
  asked = 0;
  readonly stored = new Map<string, string>();
  readonly holds: string[] = [];
  /** 届いた順のすべて */
  readonly arrived: Shown[] = [];
  /** 今出ているもの */
  out: Shown[] = [];
  #turn: Promise<void> = Promise.resolve();

  /** 1つの画面から見たブラウザー */
  window(): FakeWindow {
    return new FakeWindow(this);
  }

  async alone(run: () => Promise<void>): Promise<void> {
    const mine = this.#turn.then(run);
    this.#turn = mine.catch(() => undefined);
    await mine;
  }
}

export class FakeWindow {
  readonly browser: FakeBrowser;
  front = true;
  #changed: () => void = () => undefined;
  #open: (target: Target | null) => void = () => undefined;

  constructor(browser: FakeBrowser) {
    this.browser = browser;
  }

  move(front: boolean): void {
    this.front = front;
    this.#changed();
  }

  press(shown: Shown): void {
    this.browser.out = this.browser.out.filter((s) => s !== shown);
    this.#open(shown.open);
  }

  env(): NotifyEnv {
    const b = this.browser;
    return {
      permission: () => b.permission,
      ask: async () => {
        b.asked++;
        b.permission = b.answer;
        return await Promise.resolve(b.permission);
      },
      read: (name) => b.stored.get(name) ?? null,
      write: (name, value) => b.stored.set(name, value),
      hold: (name) => {
        b.holds.push(name);
        return () => {
          const i = b.holds.indexOf(name);
          if (i !== -1) b.holds.splice(i, 1);
        };
      },
      held: async () => await Promise.resolve([...b.holds]),
      alone: async (run) => await b.alone(run),
      show: async (shown) => {
        b.arrived.push(shown);
        b.out = [...b.out.filter((s) => s.tag !== shown.tag), shown];
        await Promise.resolve();
      },
      sweep: async (old) => {
        b.out = b.out.filter((s) => !old(s.keys));
        await Promise.resolve();
      },
      focused: () => this.front,
      onFocus: (changed) => {
        this.#changed = changed;
      },
      onOpen: (open) => {
        this.#open = open;
      },
    };
  }

  notifier(): Notifier {
    return new Notifier(this.env());
  }
}

export class FakeShell implements Shell {
  state: Install = 'manual';
  installs = 0;
  reloads = 0;
  closes = 0;
  /** 正しいURLを貼り付けた */
  onTaken: () => void = () => undefined;
  /** 利用者が、この画面を見ている */
  #front = true;
  readonly #looks = new Set<() => void>();
  readonly #listeners = new Set<() => void>();
  readonly #keys = new Set<() => void>();
  readonly #beside = Promise.withResolvers<boolean>();

  become(state: Install): void {
    this.state = state;
    for (const changed of this.#listeners) changed();
  }
  look(front: boolean): void {
    this.#front = front;
    for (const changed of this.#looks) changed();
  }
  readonly front = (): boolean => this.#front;
  readonly onFront = (changed: () => void): (() => void) => {
    this.#looks.add(changed);
    return () => this.#looks.delete(changed);
  };
  openWindow(): void {
    this.#beside.resolve(true);
  }
  newKey(): void {
    for (const changed of this.#keys) changed();
  }

  readonly install = (): Install => this.state;
  readonly subscribe = (changed: () => void): (() => void) => {
    this.#listeners.add(changed);
    return () => this.#listeners.delete(changed);
  };
  async askInstall(): Promise<void> {
    this.installs++;
    this.become('done');
    await Promise.resolve();
  }
  async takeUrl(text: string): Promise<string | null> {
    const found = readUrl(text, ORIGIN);
    if ('error' in found) return await Promise.resolve(found.error);
    this.onTaken();
    return null;
  }
  onKey(changed: () => void): () => void {
    this.#keys.add(changed);
    return () => this.#keys.delete(changed);
  }
  async beside(): Promise<boolean> {
    return await this.#beside.promise;
  }
  reload(): void {
    this.reloads++;
  }
  close(): void {
    this.closes++;
  }
  async restarted(): Promise<void> {
    await Promise.withResolvers<undefined>().promise;
  }
}
