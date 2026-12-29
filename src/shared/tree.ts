// 横のツリーの中身と、キーボードでの動き。画面からは切り離して、決まりだけを書く。
// 作業は並べない。右の一覧にまとめ、ここではプロジェクトごとに、待ちと動きだけを伝える。
import { isLive, withMain } from './states.ts';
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
}

const busy = (t: TreeTask): boolean => isLive(t.state) || t.checking || withMain(t);

type Bare = Omit<Row, 'position' | 'size'>;

const numbered = (rows: readonly Bare[]): Row[] =>
  rows.map((r) => {
    const beside = rows.filter((x) => x.parent === r.parent);
    return { ...r, position: beside.indexOf(r) + 1, size: beside.length };
  });

const mainRow = (project: string): string => `${project}/main`;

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
  for (const p of o.projects) {
    const places = o.places.filter((x) => x.project === p.id);
    const { mark, text } = stateOf(p, o);
    const open = o.toggled.get(p.id) ?? p.id === o.project;
    const top: Bare = {
      id: p.id,
      kind: 'project',
      level: 1,
      parent: null,
      project: p.id,
      title: p.name,
      place: '',
      mark,
      text,
      count: mark === 'you' ? Number(text) : 0,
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
    out.push({ ...inside, id: `${p.id}/add`, kind: 'add', title: 'ワークスペースを追加' });
  }
  return numbered(out);
}

/** 読み上げに使う、行の状態 */
export function spoken(row: Row): string {
  return row.count > 0
    ? `${row.count}件の確認が必要`
    : { you: '', run: '実行中', done: '新しい報告', new: '新しい返事', none: '' }[row.mark];
}

/** 左の欄を閉じている間に、開くボタンへ付ける知らせ。確認の数は上の「ホーム」に出るので、ここには出さない */
export type News = '' | '新しい報告があります' | '新しい返事があります';

export function newsOf(rows: readonly Pick<Row, 'kind' | 'mark'>[]): News {
  const marks = rows.filter((r) => r.kind === 'project').map((r) => r.mark);
  if (marks.includes('done')) return '新しい報告があります';
  return marks.includes('new') ? '新しい返事があります' : '';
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
