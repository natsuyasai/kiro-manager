// 横のツリーの中身と、キーボードでの動き。画面からは切り離して、決まりだけを書く。
import { isLive, STATE_LABEL } from './states.ts';
import type { ProjectView, TaskState, TreeTask, Turn } from './types.ts';

/** you: 利用者の番 / run: 動いている / done: 終わった / none: 何もしていない */
export type Mark = 'you' | 'run' | 'done' | 'none';

export interface Row {
  id: string;
  kind: 'project' | 'job' | 'task';
  level: 1 | 2 | 3;
  /** 1つ上の行。いちばん上ならnull */
  parent: string | null;
  project: string;
  /** 作業の行だけ */
  task: string | null;
  title: string;
  place: string;
  mark: Mark;
  /** 右に出す短い状態。なければ空 */
  text: string;
  /** この行が受け持つ、利用者の番の数。閉じていれば中の分も足す */
  count: number;
  /** 中のない行はnull */
  open: boolean | null;
  position: number;
  size: number;
}

export interface TreeInput {
  projects: readonly Pick<ProjectView, 'id' | 'name' | 'main' | 'jobs'>[];
  tasks: readonly TreeTask[];
  turns: readonly Pick<Turn, 'project' | 'task' | 'label'>[];
  /** 開いているプロジェクトと作業。メインを開いていれば、作業はnull */
  project: string;
  task: string | null;
  /** 利用者が自分で開け閉めした行 */
  toggled: ReadonlyMap<string, boolean>;
}

/** 1行に収まるように短くした状態 */
const SHORT: Record<TaskState, string> = {
  ...STATE_LABEL,
  proposed: '開始待ち',
  agree: '承認待ち',
  unread: '読めない',
  done: '',
};

const EARLIER = 'これまでの作業';

const own = (text: string, count: number): string => (count > 1 ? `${text} ${count}` : text);

const busy = (t: TreeTask): boolean => isLive(t.state) || t.checking;

function taskMark(t: TreeTask, waits: boolean): Mark {
  if (waits) return 'you';
  if (busy(t)) return 'run';
  return t.state === 'done' ? 'done' : 'none';
}

type Bare = Omit<Row, 'position' | 'size'>;

/** 親が受け持つ行。閉じていれば、中の待ちと動きを引き受ける */
function closedOver(row: Bare, count: number, running: boolean): Bare {
  if (row.open !== false) return row;
  const total = row.count + count;
  if (total > 0) return { ...row, count: total, mark: 'you', text: String(total) };
  return running && row.mark !== 'run' ? { ...row, mark: 'run', text: '' } : row;
}

const numbered = (rows: readonly Bare[]): Row[] =>
  rows.map((r) => {
    const beside = rows.filter((x) => x.parent === r.parent);
    return { ...r, position: beside.indexOf(r) + 1, size: beside.length };
  });

/** 見えている行を、上から順に並べる */
export function rowsOf(o: TreeInput): Row[] {
  const waitsOf = (project: string, task: string | null): Pick<Turn, 'label'>[] =>
    o.turns.filter((t) => t.project === project && t.task === task);
  const out: Bare[] = [];
  for (const p of o.projects) {
    const tasks = o.tasks.filter((t) => t.project === p.id);
    const waits = (list: readonly TreeTask[]): number =>
      list.reduce((n, t) => n + waitsOf(p.id, t.id).length, 0);
    const mine = waitsOf(p.id, null).length;
    const thinking = p.main === 'running';
    const open = tasks.length === 0 ? null : (o.toggled.get(p.id) ?? p.id === o.project);
    const top: Bare = {
      id: p.id,
      kind: 'project',
      level: 1,
      parent: null,
      project: p.id,
      task: null,
      title: p.name,
      place: '',
      mark: mine > 0 ? 'you' : thinking ? 'run' : 'none',
      text: mine > 0 ? own('あなたの番', mine) : thinking ? '考え中' : '',
      count: mine,
      open,
    };
    out.push(closedOver(top, waits(tasks), tasks.some(busy)));
    if (open !== true) continue;
    // 新しい頼みごとを上にする。頼みごとの分からない前の版の作業は、最後にまとめる
    const jobs = [...(p.jobs ?? [])].toReversed();
    const known = new Set(jobs.map((j) => j.id));
    const isKnown = (t: TreeTask): boolean => t.job !== undefined && known.has(t.job);
    const groups = jobs.map((j) => ({ ...j, tasks: tasks.filter((t) => t.job === j.id) }));
    const rest = tasks.filter((t) => !isKnown(t));
    for (const g of [...groups, { id: 'earlier', title: EARLIER, tasks: rest }]) {
      if (g.tasks.length === 0) continue;
      const id = `${p.id}/${g.id}`;
      const over = g.tasks.every((t) => t.state === 'done');
      const holds = p.id === o.project && g.tasks.some((t) => t.id === o.task);
      const shown = o.toggled.get(id) ?? (!over || holds);
      const job: Bare = {
        ...top,
        id,
        kind: 'job',
        level: 2,
        parent: p.id,
        title: g.title,
        mark: over && !shown ? 'done' : 'none',
        text: '',
        count: 0,
        open: shown,
      };
      out.push(closedOver(job, waits(g.tasks), g.tasks.some(busy)));
      if (!shown) continue;
      for (const t of g.tasks) {
        const turns = waitsOf(p.id, t.id);
        const permit = turns.some((w) => w.label === '許可待ち');
        const state = permit ? '許可待ち' : t.checking ? '確認中' : SHORT[t.state];
        out.push({
          id: t.id,
          kind: 'task',
          level: 3,
          parent: id,
          project: p.id,
          task: t.id,
          title: t.title,
          place: t.place,
          mark: taskMark(t, turns.length > 0),
          text: own(state, turns.length),
          count: turns.length,
          open: null,
        });
      }
    }
  }
  return numbered(out);
}

/** 読み上げに使う、行の状態 */
export function spoken(row: Row): string {
  if (row.open === false && row.count > 0) return `あなたの番 ${row.count}件`;
  if (row.text !== '') return row.text;
  return { you: 'あなたの番', run: '動いています', done: '完了', none: '' }[row.mark];
}

/** 今開いている行。閉じた中にあれば、見えているいちばん近い上の行 */
export function currentRow(rows: readonly Row[], project: string, task: string | null): string {
  const exact = rows.find((r) => r.id === (task ?? project));
  if (exact !== undefined) return exact.id;
  return rows.findLast((r) => r.project === project && r.open === false)?.id ?? project;
}

/** キーを押した後の動き。移る先の行か、開け閉めする行 */
export type Move = { focus: string } | { toggle: string } | null;

export function moveBy(rows: readonly Row[], from: string, key: string): Move {
  const at = rows.findIndex((r) => r.id === from);
  const row = rows[at];
  if (row === undefined) return null;
  const to = (r: Row | undefined): Move => (r === undefined ? null : { focus: r.id });
  switch (key) {
    case 'ArrowDown':
      return to(rows[at + 1]);
    case 'ArrowUp':
      return to(rows[at - 1]);
    case 'Home':
      return to(rows[0]);
    case 'End':
      return to(rows.at(-1));
    case 'ArrowRight':
      if (row.open === false) return { toggle: row.id };
      return row.open === true ? to(rows[at + 1]) : null;
    case 'ArrowLeft':
      if (row.open === true) return { toggle: row.id };
      return row.parent === null ? null : { focus: row.parent };
    default: {
      if (key.length !== 1 || key.trim() === '') return null;
      const next = [...rows.slice(at + 1), ...rows.slice(0, at + 1)];
      return to(next.find((r) => r.title.toLowerCase().startsWith(key.toLowerCase())));
    }
  }
}
