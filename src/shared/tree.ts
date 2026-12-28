// 横のツリーの中身と、キーボードでの動き。画面からは切り離して、決まりだけを書く。
import { isLive, STATE_LABEL, withMain } from './states.ts';
import { foldName } from './names.ts';
import { HOME_NAME, isHome } from './places.ts';
import { pressing } from './requests.ts';
import type { ProjectView, TaskState, TreePlace, TreeTask, Turn } from './types.ts';

/** you: 利用者の番 / run: 動いている / done: 終わった / none: 何もしていない */
export type Mark = 'you' | 'run' | 'done' | 'none';

/**
 * main: メインセッション / place: ワークスペース / group: 記録にないワークスペースの作業のまとまり
 * done: 完了した作業のまとまり / add: ワークスペースを追加する行
 */
export type RowKind = 'project' | 'main' | 'place' | 'group' | 'done' | 'task' | 'add';

export interface Row {
  id: string;
  kind: RowKind;
  level: 1 | 2 | 3 | 4;
  /** 1つ上の行。いちばん上ならnull */
  parent: string | null;
  project: string;
  /** 作業の行だけ */
  task: string | null;
  title: string;
  /** 作業はワークスペースの名前、ワークスペースはフォルダのパス */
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
  places: readonly TreePlace[];
  tasks: readonly TreeTask[];
  turns: readonly Pick<Turn, 'project' | 'task' | 'label' | 'calm'>[];
  /** 開いているプロジェクト */
  project: string;
  /** 開いている作業かワークスペース。メインセッションならnull */
  picked: string | null;
  /** 利用者が自分で開け閉めした行 */
  toggled: ReadonlyMap<string, boolean>;
  /** 検索の言葉。空でなければ、当てはまるものだけを開いて見せる */
  find?: string;
}

/** 1行に収まるように短くした状態 */
const SHORT: Record<TaskState, string> = {
  ...STATE_LABEL,
  proposed: '開始待ち',
  agree: '承認待ち',
  plan: '承認待ち',
  unread: '報告なし',
  check: '確認待ち',
  done: '',
};

const NEW_FOLDER = '新しいフォルダ';
const GONE = '以前のワークスペース';
const DONE = '完了した作業';

const own = (text: string, count: number): string => (count > 1 ? `${text} ${count}` : text);

const busy = (t: TreeTask): boolean => isLive(t.state) || t.checking || withMain(t);

/** 1行に収まる長さの、今の状態 */
function shortState(t: TreeTask): string {
  if (t.checking) return '検査中';
  if (t.next !== undefined) return SHORT.queued;
  return withMain(t) ? '確認中' : SHORT[t.state];
}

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

const mainRow = (project: string): string => `${project}/main`;
const doneRow = (space: string): string => `${space}/done`;

/** 作業を入れる行の番号。まだ許可していないフォルダと、外したワークスペースは、別にまとめる */
function spaceOf(t: TreeTask, places: readonly TreePlace[]): string {
  if (t.placeId === null) return `${t.project}/new/${t.place}`;
  return isHome(t.placeId) || places.some((p) => p.id === t.placeId)
    ? t.placeId
    : `${t.project}/gone`;
}

interface Space {
  id: string;
  kind: 'place' | 'group';
  title: string;
  dir: string;
  text: string;
  tasks: TreeTask[];
}

/** プロジェクトの中のまとまり。許可前のフォルダ、ワークスペース、外したワークスペースの順 */
function spacesOf(project: string, o: TreeInput): Space[] {
  const mine = o.places.filter((p) => p.project === project);
  const spaces: Space[] = mine.map(({ id, name, dir }) => ({
    id,
    kind: 'place',
    title: name,
    dir,
    text: '',
    tasks: [],
  }));
  // 新しい作業を上にする
  for (const t of o.tasks.filter((x) => x.project === project).toReversed()) {
    const id = spaceOf(t, mine);
    const known = spaces.find((s) => s.id === id);
    if (known !== undefined) {
      known.tasks.push(t);
      continue;
    }
    const fresh = t.placeId === null;
    const space: Space = {
      id,
      kind: 'group',
      title: fresh ? t.place || NEW_FOLDER : isHome(t.placeId) ? HOME_NAME : GONE,
      dir: '',
      text: fresh ? '許可前' : '',
      tasks: [t],
    };
    if (fresh) spaces.unshift(space);
    else spaces.push(space);
  }
  return spaces;
}

/** 見えている行を、上から順に並べる */
export function rowsOf(o: TreeInput): Row[] {
  const urgent = pressing(o.turns);
  const waitsOf = (project: string, task: string | null): Pick<Turn, 'label'>[] =>
    urgent.filter((t) => t.project === project && t.task === task);
  const reports = (project: string): number =>
    o.turns.filter((t) => t.calm === true && t.project === project && t.task === null).length;
  const waits = (list: readonly TreeTask[]): number =>
    list.reduce((n, t) => n + waitsOf(t.project, t.id).length, 0);
  const taskRow = (t: TreeTask, level: 3 | 4, parent: string): Bare => {
    const turns = waitsOf(t.project, t.id);
    const permit = turns.some((w) => w.label === '許可待ち');
    const state = permit ? '許可待ち' : shortState(t);
    return {
      id: t.id,
      kind: 'task',
      level,
      parent,
      project: t.project,
      task: t.id,
      title: t.title,
      place: t.place,
      mark: taskMark(t, turns.length > 0),
      text: own(state, turns.length),
      count: turns.length,
      open: null,
    };
  };
  const out: Bare[] = [];
  const find = foldName((o.find ?? '').trim());
  const forced = find === '' ? undefined : true;
  const hit = (...names: (string | undefined)[]): boolean =>
    names.some((n) => n !== undefined && foldName(n).includes(find));
  for (const p of o.projects) {
    const bare: Bare = {
      id: p.id,
      kind: 'project',
      level: 1,
      parent: null,
      project: p.id,
      task: null,
      title: p.name,
      place: '',
      mark: 'none',
      text: '',
      count: 0,
      open: null,
    };
    const spaces = spacesOf(p.id, o)
      .map((s) => ({
        ...s,
        tasks: s.tasks.filter((t) =>
          hit(p.name, s.title, t.title, p.jobs?.find((j) => j.id === t.job)?.title),
        ),
      }))
      .filter((s) => find === '' || s.tasks.length > 0 || hit(p.name, s.title));
    if (find !== '' && spaces.length === 0 && !hit(p.name)) continue;
    const tasks = spaces.flatMap((s) => s.tasks);
    const mine = waitsOf(p.id, null).length;
    const told = reports(p.id);
    const thinking = p.main === 'running';
    const open = forced ?? o.toggled.get(p.id) ?? p.id === o.project;
    out.push(closedOver({ ...bare, open }, mine + waits(tasks), thinking || tasks.some(busy)));
    if (!open) continue;
    const inside: Bare = { ...bare, level: 2, parent: p.id };
    out.push({
      ...inside,
      id: mainRow(p.id),
      kind: 'main',
      title: 'メインセッション',
      mark: mine > 0 ? 'you' : thinking ? 'run' : told > 0 ? 'done' : 'none',
      text: mine > 0 ? own('要確認', mine) : thinking ? '応答中' : told > 0 ? '新しい報告' : '',
      count: mine,
    });
    for (const s of spaces) {
      const { id, kind, title, text } = s;
      const shown = s.tasks.length === 0 ? null : (forced ?? o.toggled.get(id) ?? true);
      const row: Bare = { ...inside, id, kind, title, text, place: s.dir, open: shown };
      out.push(closedOver(row, waits(s.tasks), s.tasks.some(busy)));
      if (shown !== true) continue;
      const over = s.tasks.filter((t) => t.state === 'done' && !busy(t) && waits([t]) === 0);
      const left = s.tasks.filter((t) => !over.includes(t));
      out.push(...left.map((t) => taskRow(t, 3, id)));
      if (over.length === 0) continue;
      const doneId = doneRow(id);
      const holds = over.some((t) => t.id === o.picked);
      const unfolded = forced ?? o.toggled.get(doneId) ?? holds;
      out.push({
        ...inside,
        id: doneId,
        kind: 'done',
        level: 3,
        parent: id,
        title: DONE,
        mark: 'done',
        text: String(over.length),
        open: unfolded,
      });
      if (unfolded) out.push(...over.map((t) => taskRow(t, 4, doneId)));
    }
    if (find === '')
      out.push({ ...inside, id: `${p.id}/add`, kind: 'add', title: 'ワークスペースを追加' });
  }
  return numbered(out);
}

/** 読み上げに使う、行の状態 */
export function spoken(row: Row): string {
  if (row.kind === 'done') return `${row.text}件`;
  if (row.open === false && row.count > 0) return `${row.count}件の確認が必要`;
  if (row.text !== '') return row.text;
  return { you: '確認が必要', run: '実行中', done: '完了', none: '' }[row.mark];
}

/** 今開いている行。閉じた中にあれば、見えているいちばん近い上の行 */
export function currentRow(rows: readonly Row[], o: TreeInput): string {
  const { project, picked } = o;
  const task = o.tasks.find((t) => t.id === picked && t.project === project);
  const space = task === undefined ? '' : spaceOf(task, o.places);
  const chain =
    picked === null
      ? [mainRow(project)]
      : [picked, ...(space === '' ? [] : [doneRow(space), space])];
  return chain.find((id) => rows.some((r) => r.id === id)) ?? project;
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
