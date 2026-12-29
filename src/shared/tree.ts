// 横のツリーの中身と、キーボードでの動き。画面からは切り離して、決まりだけを書く。
// 作業は並べない。右の一覧にまとめ、ここではプロジェクトごとに、待ちと動きだけを伝える。
import { isLive, withMain } from './states.ts';
import { foldName } from './names.ts';
import { pressing } from './requests.ts';
import type { ProjectView, TreePlace, TreeTask, Turn } from './types.ts';

/** you: 利用者の番 / run: 動いている / done: 新しい報告がある / new: まだ見ていない返事がある / none: 何もしていない */
export type Mark = 'you' | 'run' | 'done' | 'new' | 'none';

/** main: メインセッション / place: ワークスペース / add: ワークスペースを追加する行 */
export type RowKind = 'project' | 'main' | 'place' | 'add';

export interface Row {
  id: string;
  kind: RowKind;
  level: 1 | 2;
  /** 1つ上の行。いちばん上ならnull */
  parent: string | null;
  project: string;
  title: string;
  /** ワークスペースのフォルダのパス */
  place: string;
  /** プロジェクトの行だけに付ける */
  mark: Mark;
  /** 右に出す短い状態。なければ空 */
  text: string;
  /** プロジェクトの、利用者の番の数 */
  count: number;
  /** 検索の言葉に合う、依頼と作業の数 */
  hits: number;
  /** 中のない行はnull */
  open: boolean | null;
  position: number;
  size: number;
}

export interface TreeInput {
  projects: readonly Pick<ProjectView, 'id' | 'name' | 'main' | 'jobs' | 'fresh'>[];
  places: readonly TreePlace[];
  tasks: readonly TreeTask[];
  turns: readonly Pick<Turn, 'project' | 'job' | 'calm' | 'task'>[];
  /** 開いているプロジェクト */
  project: string;
  /** 開いている作業かワークスペース。メインセッションならnull */
  picked: string | null;
  /** 利用者が自分で開け閉めした行 */
  toggled: ReadonlyMap<string, boolean>;
  /** 検索の言葉。空でなければ、当てはまるものだけを開いて見せる */
  find?: string;
}

const busy = (t: TreeTask): boolean => isLive(t.state) || t.checking || withMain(t);

type Bare = Omit<Row, 'position' | 'size'>;

const numbered = (rows: readonly Bare[]): Row[] =>
  rows.map((r) => {
    const beside = rows.filter((x) => x.parent === r.parent);
    return { ...r, position: beside.indexOf(r) + 1, size: beside.length };
  });

const mainRow = (project: string): string => `${project}/main`;

/** 検索の言葉に合う、依頼の数。依頼のない作業は、1つずつ数える。会話だけのものは、右の一覧に出ないので数えない */
function hitsOf(
  p: TreeInput['projects'][number],
  o: TreeInput,
  hit: (name: string) => boolean,
): number {
  const tasks = o.tasks.filter((t) => t.project === p.id);
  const jobs = p.jobs ?? [];
  const known = new Set(jobs.map((j) => j.id));
  const shown = jobs.filter(
    (j) =>
      j.over !== undefined ||
      tasks.some((t) => t.job === j.id) ||
      o.turns.some((t) => t.project === p.id && t.job === j.id),
  );
  const matched = shown.filter(
    (j) => hit(j.title) || tasks.some((t) => t.job === j.id && (hit(t.title) || hit(t.place))),
  );
  const loose = tasks.filter(
    (t) => (t.job === undefined || !known.has(t.job)) && (hit(t.title) || hit(t.place)),
  );
  return matched.length + loose.length;
}

/** プロジェクトの今。確認の数、動いているか、まだ見ていない報告、返事の順に見る */
function stateOf(p: TreeInput['projects'][number], o: TreeInput): Pick<Row, 'mark' | 'text'> {
  const waits = pressing(o.turns).filter((t) => t.project === p.id).length;
  if (waits > 0) return { mark: 'you', text: String(waits) };
  if (p.main === 'running' || o.tasks.some((t) => t.project === p.id && busy(t)))
    return { mark: 'run', text: '' };
  // 作業のマージ待ちは、右の一覧で分かる
  const told = o.turns.some((t) => t.calm === true && t.project === p.id && t.task === null);
  if (told) return { mark: 'done', text: '新しい報告' };
  return p.fresh > 0 ? { mark: 'new', text: '新しい返事' } : { mark: 'none', text: '' };
}

/** 見えている行を、上から順に並べる */
export function rowsOf(o: TreeInput): Row[] {
  const out: Bare[] = [];
  const find = foldName((o.find ?? '').trim());
  const hit = (name: string): boolean => foldName(name).includes(find);
  for (const p of o.projects) {
    const mine = o.places.filter((x) => x.project === p.id);
    const named = find === '' || hit(p.name);
    const places = named ? mine : mine.filter((x) => hit(x.name));
    const hits = find === '' ? 0 : hitsOf(p, o, hit);
    if (!named && places.length + hits === 0) continue;
    const { mark, text } = stateOf(p, o);
    const open = find === '' ? (o.toggled.get(p.id) ?? p.id === o.project) : true;
    const top: Bare = {
      id: p.id,
      kind: 'project',
      level: 1,
      parent: null,
      project: p.id,
      title: p.name,
      place: '',
      mark,
      text: hits > 0 ? `一致 ${hits}件` : text,
      count: mark === 'you' ? Number(text) : 0,
      hits,
      open,
    };
    out.push(top);
    if (!open) continue;
    const inside: Bare = {
      ...top,
      level: 2,
      parent: p.id,
      mark: 'none',
      text: '',
      count: 0,
      hits: 0,
      open: null,
    };
    out.push(
      { ...inside, id: mainRow(p.id), kind: 'main', title: 'メインセッション' },
      ...places.map((x): Bare => ({
        ...inside,
        id: x.id,
        kind: 'place',
        title: x.name,
        place: x.dir,
      })),
    );
    if (find === '')
      out.push({ ...inside, id: `${p.id}/add`, kind: 'add', title: 'ワークスペースを追加' });
  }
  return numbered(out);
}

/** 読み上げに使う、行の状態 */
export function spoken(row: Row): string {
  const state =
    row.count > 0
      ? `${row.count}件の確認が必要`
      : { you: '', run: '実行中', done: '新しい報告', new: '新しい返事', none: '' }[row.mark];
  return [row.hits > 0 ? row.text : '', state].filter((x) => x !== '').join('、');
}

/** 今開いている行。作業なら、そのワークスペース。閉じた中にあれば、プロジェクトの行 */
export function currentRow(rows: readonly Row[], o: TreeInput): string {
  const { project, picked } = o;
  const space = o.tasks.find((t) => t.id === picked && t.project === project)?.placeId ?? picked;
  const chain = [...(space === null ? [] : [space]), mainRow(project), project];
  return chain.find((id) => rows.some((r) => r.id === id)) ?? rows[0]?.id ?? '';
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
