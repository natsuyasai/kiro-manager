// デスクトップ通知。画面をいくつ開いていても、1つの出来事を1回だけ知らせる。
import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { bundle, newNotices, seenIn, turnKey } from '../../shared/notices.ts';
import type { Notice, Seen, Shown, Target } from '../../shared/notices.ts';
import type { View } from '../../shared/types.ts';

/** none: このブラウザーでは使えない */
export type Permission = 'default' | 'granted' | 'denied' | 'none';

/** 通知に要る、ブラウザーの機能だけ。テストでは、偽物に替える */
export interface NotifyEnv {
  permission: () => Permission;
  ask: () => Promise<Permission>;
  read: (name: string) => string | null;
  write: (name: string, value: string) => void;
  /** 放すか、画面が閉じるまで、名前を持ち続ける。いくつの画面でも同時に持てる */
  hold: (name: string) => () => void;
  /** 今どこかの画面が持っている名前 */
  held: () => Promise<string[]>;
  /** ほかの画面と重ならないように、1つずつ行う */
  alone: (run: () => Promise<void>) => Promise<void>;
  show: (shown: Shown) => Promise<void>;
  /** 出ている通知のうち、選んだものを片づける */
  sweep: (old: (keys: readonly string[]) => boolean) => Promise<void>;
  /** この画面が前に出ていて、操作の相手になっている */
  focused: () => boolean;
  /** 前に出たか、後ろに回った */
  onFocus: (changed: () => void) => void;
  /** 通知が押された */
  onOpen: (open: (target: Target | null) => void) => void;
}

export interface Notifying {
  permission: Permission;
  /** 許可があり、利用者がオンにしている */
  on: boolean;
  /** 作業の名前も出す */
  names: boolean;
}

const ON = 'kiro-manager-notify';
const NAMES = 'kiro-manager-notify-names';
const SENT = 'kiro-manager-notified';
const KEEP = 300;
const AWAKE = 'kiro-manager-awake';
const LOOK = 'kiro-manager-look:';
/** ホーム。すべてのプロジェクトの確認が見えている */
export const EVERY = '*';

function sentIn(env: NotifyEnv): string[] {
  try {
    const list: unknown = JSON.parse(env.read(SENT) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export class Notifier {
  readonly #env: NotifyEnv;
  readonly #listeners = new Set<() => void>();
  #now: Notifying;
  /** 今この画面に出ているプロジェクト */
  #at: string | null = null;
  #looking: { name: string; release: () => void } | null = null;
  #awake: (() => void) | null = null;
  #open: ((target: Target | null) => void) | null = null;
  /** 画面が受け取る前に押された通知。受け取る用意ができたら渡す */
  #pressed: { target: Target | null } | null = null;

  constructor(env: NotifyEnv) {
    this.#env = env;
    this.#now = this.#read();
    this.#stayAwake();
    env.onFocus(() => {
      this.#look();
      // ブラウザーの設定で許可が変わっているかもしれない
      this.#refresh();
    });
    env.onOpen((target) => {
      if (this.#open === null) this.#pressed = { target };
      else this.#open(target);
    });
  }

  readonly now = (): Notifying => this.#now;
  readonly subscribe = (changed: () => void): (() => void) => {
    this.#listeners.add(changed);
    return () => this.#listeners.delete(changed);
  };

  #read(): Notifying {
    const permission = this.#env.permission();
    return {
      permission,
      on: permission === 'granted' && this.#env.read(ON) === 'on',
      names: this.#env.read(NAMES) === 'on',
    };
  }

  #refresh(): void {
    const next = this.#read();
    const { permission, on, names } = this.#now;
    if (next.permission === permission && next.on === on && next.names === names) return;
    this.#now = next;
    this.#stayAwake();
    for (const changed of this.#listeners) changed();
  }

  /** 名前を持っている画面は、後ろに回っていても、ブラウザーが眠らせない */
  #stayAwake(): void {
    if (this.#now.on) this.#awake ??= this.#env.hold(AWAKE);
    else {
      this.#awake?.();
      this.#awake = null;
    }
  }

  /** 見ているものを、ほかの画面にも分かるようにする */
  #look(): void {
    const name = this.#at !== null && this.#env.focused() ? LOOK + this.#at : null;
    if (name === (this.#looking?.name ?? null)) return;
    this.#looking?.release();
    this.#looking = name === null ? null : { name, release: this.#env.hold(name) };
  }

  /** 利用者がボタンを押した時だけ呼ぶ */
  async turnOn(): Promise<void> {
    const permission = await this.#env.ask();
    if (permission === 'granted') {
      this.#env.write(ON, 'on');
      await this.#env.show({
        tag: 'test',
        title: 'デスクトップ通知をオンにしました',
        body: '確認が必要になった時と、作業が完了か停止した時に、このように知らせます。',
        keys: [],
        open: null,
      });
    }
    this.#refresh();
  }

  turnOff(): void {
    this.#env.write(ON, 'off');
    this.#refresh();
  }

  setNames(names: boolean): void {
    this.#env.write(NAMES, names ? 'on' : 'off');
    this.#refresh();
  }

  /** この画面に出ているプロジェクト。ホームならEVERY、どれでもなければnull */
  showing(at: string | null): void {
    this.#at = at;
    this.#look();
  }

  onOpen(open: (target: Target | null) => void): () => void {
    this.#open = open;
    const pressed = this.#pressed;
    this.#pressed = null;
    if (pressed !== null) open(pressed.target);
    return () => {
      this.#open = null;
    };
  }

  /** まだどの画面も知らせておらず、利用者が見ていないものだけを知らせる */
  async announce(notices: readonly Notice[]): Promise<void> {
    if (notices.length === 0) return;
    // ほかの画面で変えた設定にも従う
    this.#refresh();
    if (!this.#now.on) return;
    await this.#env.alone(async () => {
      const sent = sentIn(this.#env);
      const fresh = notices.filter((n) => !sent.includes(n.key));
      if (fresh.length === 0) return;
      this.#env.write(SENT, JSON.stringify([...sent, ...fresh.map((n) => n.key)].slice(-KEEP)));
      const held = await this.#env.held();
      const unseen = fresh.filter(
        (n) => !held.includes(LOOK + n.project) && !held.includes(LOOK + EVERY),
      );
      const shown = bundle(unseen, this.#now.names);
      if (shown !== null) await this.#env.show(shown);
    });
  }

  /** 答えの済んだ確認の通知を片づける */
  async tidy(waiting: ReadonlySet<string>): Promise<void> {
    if (this.#now.permission !== 'granted') return;
    await this.#env.sweep((keys) => keys.length > 0 && !keys.some((k) => waiting.has(k)));
  }
}

const nowhere: NotifyEnv = {
  permission: () => 'none',
  ask: async () => await Promise.resolve('none' as const),
  read: () => null,
  write: () => undefined,
  hold: () => () => undefined,
  held: async () => await Promise.resolve([]),
  alone: async (run) => await run(),
  show: async () => await Promise.resolve(),
  sweep: async () => await Promise.resolve(),
  focused: () => true,
  onFocus: () => undefined,
  onOpen: () => undefined,
};
export const NotifierContext = createContext(new Notifier(nowhere));

export function useNotifying(): Notifying {
  const notifier = useContext(NotifierContext);
  return useSyncExternalStore(notifier.subscribe, notifier.now);
}

/** 届いた様子を前と比べて、知らせる。atは、この画面に出ているプロジェクト */
export function useNotices(
  view: View | null,
  at: string | null,
  open: (target: Target | null) => void,
): void {
  const notifier = useContext(NotifierContext);
  const seen = useRef<Seen | null>(null);
  useEffect(() => {
    notifier.showing(at);
    return () => notifier.showing(null);
  }, [notifier, at]);
  useEffect(() => notifier.onOpen(open));
  useEffect(() => {
    // 終了の途中で止まるのは、利用者が決めたこと
    if (view === null || view.closing) return;
    const before = seen.current;
    seen.current = seenIn(view);
    // 初めて開いた時に待っていたものは、もう画面に出ている
    if (before !== null) void notifier.announce(newNotices(before, view));
    void notifier.tidy(new Set(view.turns.map(turnKey)));
  }, [notifier, view]);
}
