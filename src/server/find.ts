// 検索。プロジェクト、依頼、作業、会話、記憶を、同じ言葉で探す。
import { notesOf } from '../shared/memory.ts';
import type { Found, FoundAll, Message, Project, Task } from '../shared/types.ts';
import type { Core } from './common/core.ts';

/** 種類ごとに返す数 */
const MOST = 20;
/** 見せる文の長さと、合った所より前に残す長さ */
const WIDTH = 120;
const BEFORE = 24;

/** 全角と半角、大文字と小文字を区別しない形 */
export const folded = (text: string): string => text.normalize('NFKC').toLowerCase();

/** 空白で区切った言葉を、すべて含む時だけ合う */
export function matcher(query: string): ((text: string) => boolean) | null {
  const words = folded(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  return (text) => {
    const all = folded(text);
    return words.every((w) => all.includes(w));
  };
}

/** 合った所の前後だけを、1行にして見せる */
export function around(text: string, query: string): string {
  const line = text.replaceAll(/\s+/g, ' ').trim();
  const [word = ''] = folded(query).split(/\s+/).filter(Boolean);
  // 半角に直すと長さが変わる文字があるので、位置は目安にする
  const at = Math.max(0, folded(line).indexOf(word) - BEFORE);
  const from = line.length <= WIDTH ? 0 : Math.min(at, line.length - WIDTH);
  const part = line.slice(from, from + WIDTH);
  return `${from > 0 ? '…' : ''}${part}${from + WIDTH < line.length ? '…' : ''}`;
}

const inTalk = (m: Message): boolean => (m.who === 'main' || m.to === 'main') && m.quiet !== true;

const of = (p: Project): Pick<Found, 'project' | 'projectName'> => ({
  project: p.id,
  projectName: p.name,
});

export class Finder {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  find(query: string): FoundAll {
    const hit = matcher(query);
    if (hit === null) return { items: [], cut: [] };
    const { store } = this.#core;
    const projects = store.all('project', (p) => !p.hidden);
    const byId = new Map(projects.map((p) => [p.id, p]));
    const named = projects
      .filter((p) => hit(p.name))
      .map((p): Found => ({ kind: 'project', id: p.id, ...of(p), text: p.name, at: '' }));
    const requests = projects.flatMap((p) =>
      (p.jobs ?? [])
        .filter((j) => hit(`${j.title} ${j.result ?? ''}`))
        .map((j): Found => {
          const { id, title, result = '' } = j;
          const more = result === '' ? '' : around(result, query);
          return { kind: 'request', id, ...of(p), text: title, more, at: j.over ?? '' };
        }),
    );
    const tasks = this.#in(store.all('task'), byId)
      .filter(([t]) => t.state !== 'dropped' && t.own !== true && hit(this.#wordsOf(t)))
      .map(([t, p]): Found => {
        const more = this.#core.placeName(t);
        return { kind: 'task', id: t.id, ...of(p), text: t.title, more, at: t.since };
      });
    const talk = this.#in(store.all('msg'), byId)
      .filter(
        ([m]) => inTalk(m) && hit(`${m.text} ${(m.files ?? []).map((f) => f.name).join(' ')}`),
      )
      .map(([m, p]): Found => ({
        kind: 'message',
        id: m.id,
        ...of(p),
        text: around(m.text, query),
        at: m.at,
      }));
    const notes = projects.flatMap((p) =>
      notesOf(p)
        .filter((n) => hit(n.text))
        .map((n): Found => ({
          kind: 'note',
          id: n.id,
          ...of(p),
          text: around(n.text, query),
          at: n.at,
        })),
    );
    // どの種類も、新しいものから
    const all = [named, requests, tasks, notes, talk];
    return {
      items: all.flatMap((found) => found.toReversed().slice(0, MOST)),
      cut: all.flatMap(([first, ...more]) =>
        first === undefined || more.length < MOST ? [] : [first.kind],
      ),
    };
  }

  #wordsOf(t: Task): string {
    return `${t.title} ${t.goal} ${this.#core.placeName(t)} ${t.report?.summary ?? ''}`;
  }

  #in<T extends { project: string }>(
    all: readonly T[],
    projects: ReadonlyMap<string, Project>,
  ): [T, Project][] {
    return all.flatMap((x) => {
      const p = projects.get(x.project);
      return p === undefined ? [] : [[x, p]];
    });
  }
}
