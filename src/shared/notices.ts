// 画面を見ていない利用者に、何を知らせるかの決まり。通知はほかの人の目に触れるので、コマンドや会話の文は入れない。
import { isLive } from './states.ts';
import type { Turn, View } from './types.ts';

export interface Notice {
  /** 同じ出来事なら、どの画面で作っても同じになる */
  key: string;
  project: string;
  projectName: string;
  /** 開く作業。メインセッションの用ならnull */
  task: string | null;
  /** 見せるカード。完了の知らせにはない */
  turn?: string;
  title: string;
  /** 作業の名前。メインセッションの用なら空 */
  name: string;
  /** 利用者の答えを待っている */
  waits: boolean;
}

/** 通知から新しく開く画面のアドレス。開くものを、?open= に書いて渡す */
export const openPath = (target: unknown): string =>
  target === null || target === undefined
    ? '/'
    : `/?open=${encodeURIComponent(JSON.stringify(target))}`;

/** アドレスの ?open= に書いてあるもの。なければnull。読めなければ、ホームを開くものとして扱う */
export function openIn(search: string): { open: unknown } | null {
  const text = new URLSearchParams(search).get('open');
  if (text === null) return null;
  try {
    const open: unknown = JSON.parse(text);
    return { open };
  } catch {
    return { open: null };
  }
}

/** 前に見た時の様子。これとの違いを知らせる */
export interface Seen {
  turns: ReadonlySet<string>;
  live: ReadonlySet<string>;
}

type Watched = Pick<View, 'turns' | 'tree' | 'projects'>;

export const turnKey = (t: Pick<Turn, 'id' | 'label' | 'since'>): string =>
  `${t.id}|${t.label}|${t.since}`;

export const seenIn = (view: Watched): Seen => ({
  turns: new Set(view.turns.map(turnKey)),
  live: new Set(view.tree.filter((t) => isLive(t.state)).map((t) => t.id)),
});

/** 新しく利用者を待ち始めたものと、動いていて自分で完了した作業（調査） */
export function newNotices(before: Seen, view: Watched): Notice[] {
  const waiting = view.turns
    .filter((t) => !before.turns.has(turnKey(t)))
    .map((t) => ({
      key: turnKey(t),
      project: t.project,
      projectName: t.projectName,
      task: t.task,
      turn: t.id,
      title: t.label,
      name: view.tree.find((x) => x.id === t.task)?.title ?? '',
      waits: t.calm !== true,
    }));
  const finished = view.tree
    .filter((t) => t.state === 'done' && before.live.has(t.id))
    .map((t) => ({
      key: `${t.id}|done|${t.since}`,
      project: t.project,
      projectName: view.projects.find((p) => p.id === t.project)?.name ?? '',
      task: t.id,
      title: '作業の完了',
      name: t.title,
      waits: false,
    }));
  return [...waiting, ...finished];
}

/** 押した時に開くもの。nullならホーム */
export interface Target {
  project: string;
  task: string | null;
  /** 会話の中のカード。同じ依頼元のカードが並んでいても、これで区別する */
  turn?: string;
}

export interface Shown {
  /** 同じtagの通知は、OSが1つにまとめる */
  tag: string;
  title: string;
  body: string;
  /** すべて答え終わったら片づける。空なら、片づけない */
  keys: string[];
  open: Target | null;
}

/** 一度に届いた分を、1つの通知にする */
export function bundle(notices: readonly Notice[], names: boolean): Shown | null {
  const [first, ...rest] = notices;
  if (first === undefined) return null;
  const waits = notices.every((n) => n.waits);
  // カードのあるものは、カードがなくなったら、通知も片づける
  const keys = notices.every((n) => n.waits || n.turn !== undefined)
    ? notices.map((n) => n.key)
    : [];
  if (rest.length === 0) {
    const { projectName, name, project, task, turn } = first;
    const body = names && name !== '' ? `${projectName}: ${name}` : projectName;
    return {
      tag: first.key,
      title: first.title,
      body,
      keys,
      open: { project, task, ...(turn === undefined ? {} : { turn }) },
    };
  }
  const count = notices.length;
  return {
    tag: `many|${first.key}`,
    title: waits ? `確認が必要なものが${count}件あります` : `お知らせが${count}件あります`,
    body: [...new Set(notices.map((n) => n.projectName))].join('、'),
    keys,
    open: null,
  };
}
