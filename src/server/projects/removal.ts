// プロジェクトの完全な削除。先に全部を調べて見せ、同じ内容のままなら、停止してから消す。
// 消すのは、このアプリが作ったものだけ。ワークスペースとブランチには触らない。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isLive } from '../../shared/states.ts';
import type {
  Area,
  BackupLoss,
  CopyLoss,
  DeletePreview,
  FolderLoss,
  Leftover,
  OpResults,
  Ops,
  Place,
  Project,
} from '../../shared/types.ts';
import * as Git from '../changes/git.ts';
import type { Core } from '../common/core.ts';
import { messageOf, must } from '../common/errors.ts';
import { asText } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { killTree } from '../common/proc.ts';
import { mainId, random } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import { HELD } from './moves.ts';
import { projectRefusal, realDir, within } from './place.ts';

const STOP_MS = 30_000;
const STEP_MS = 50;
/** 中身を確かめられる数。これより多いフォルダは、利用者に任せる */
const MAX_INSIDE = 20_000;
const STOPPED = 'プロジェクトを削除するために停止しました';

/** 消せないファイルがあると、Nodeは、フォルダとして消し直した時の誤り（ENOTDIR）を返すこともある */
const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY', 'ENOTDIR']);

const markOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);

/** ドライブがつながっていない。フォルダがないこととは分ける */
const isAway = (dir: string): boolean => !fs.existsSync(path.parse(dir).root);
const AWAY = 'ドライブがつながっていません。つないでから、もう一度削除してください。';

const isUsed = (e: unknown): boolean =>
  e instanceof Error && 'code' in e && typeof e.code === 'string' && BUSY.has(e.code);

/** フォルダを消す。中のリンクは、リンクだけを消す。消せなければ理由を返す */
async function erase(dir: string): Promise<string> {
  if (isAway(dir)) return AWAY;
  try {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    return '';
  } catch (e) {
    return isUsed(e)
      ? 'ほかのプログラムが使っているため、消せませんでした。閉じてから、もう一度削除してください。'
      : messageOf(e);
  }
}

/** 名前を変える。できなければ、少し待ってやり直し、だめなら理由を返す */
async function move(from: string, to: string): Promise<string> {
  for (let left = 5; ; left--) {
    try {
      fs.renameSync(from, to);
      return '';
    } catch (e) {
      if (left === 0) return messageOf(e);
    }
    await sleep(200);
  }
}

/** 使われているフォルダは名前を変えられない。途中まで消してから気付かないよう、先に確かめる */
async function mustBeUnused(dir: string): Promise<void> {
  const other = `${dir}.${random()}`;
  must(
    (await move(dir, other)) === '',
    'プロジェクトのフォルダを、ほかのプログラムが使っています。まだ何も削除していません。そのプログラムを閉じるか、フォルダは残すほうを選んで、もう一度削除してください。',
  );
  const why = await move(other, dir);
  must(why === '', `フォルダの名前を元に戻せませんでした。${other} にあります（${why}）。`);
}

interface Inside {
  why: string;
  files: number;
  mark: string;
}

/** フォルダの中を数え、消してはいけないものがないかを調べる。リンクはたどらない */
function inspect(dir: string): Inside {
  const seen: string[] = [];
  const queue = [dir];
  let files = 0;
  const no = (why: string): Inside => ({ why, files, mark: '' });
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(at, { withFileTypes: true });
    } catch {
      return no('中に、開けないフォルダがあります。');
    }
    for (const e of entries) {
      const full = path.join(at, e.name);
      if (e.name.toLowerCase() === '.git') return no('中に、Gitのリポジトリがあります。');
      if (e.isDirectory()) queue.push(full);
      else files++;
      const st = fs.lstatSync(full, { throwIfNoEntry: false });
      seen.push(`${full}:${e.isDirectory() ? '' : `${st?.size}:${st?.mtimeMs}`}`);
      if (seen.length > MAX_INSIDE) return no('中のファイルが多すぎて、確かめられません。');
    }
  }
  return { why: '', files, mark: markOf(seen.toSorted()) };
}

export class Removal {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 削除か付け直しのために止めているプロジェクトには、新しい操作をさせない */
  mustStay(a: Json): void {
    const { store, ending, moving } = this.#core;
    if (ending.size === 0 && moving.size === 0) return;
    const id = asText(a['project'] ?? a['id']);
    const owner =
      store.get('task', id)?.project ??
      store.get('plan', id)?.project ??
      store.get('place', id)?.project ??
      store.get('area', id)?.project ??
      this.#parts.permits.asks.get(id)?.view.project ??
      id;
    must(!ending.has(owner), 'このプロジェクトは削除しています。');
    must(!moving.has(owner), HELD);
  }

  async deleteProject({
    id,
    sure,
    stamp,
    folder,
  }: Ops['deleteProject']): Promise<OpResults['deleteProject']> {
    const p = this.#core.projectOf(id);
    const first = await this.#preview(p);
    if (!sure) return { preview: first, changed: false, left: [] };
    const differs = (now: DeletePreview): boolean => {
      const same = (part: 0 | 1): boolean => now.stamp.split(':')[part] === stamp.split(':')[part];
      return !same(0) || (folder && !same(1));
    };
    // 動いているものがなければ、止める前に見比べる。動いている間は、止めるまで内容が変わり続ける
    if (first.running === 0 && differs(first)) return { preview: first, changed: true, left: [] };
    const auto = { on: this.#parts.permits.autoOn.has(id), last: p.autoLast };
    const talks = this.#talking(id);
    let gone = false;
    this.#core.ending.add(id);
    try {
      await this.#stopAll(p);
      const now = await this.#preview(p);
      if (differs(now)) return { preview: now, changed: true, left: [] };
      const dir = folder && now.folder !== null ? now.folder : null;
      if (dir !== null) {
        must(dir.why === '', `プロジェクトのフォルダは削除できません。${dir.why}`);
        await mustBeUnused(dir.dir);
      }
      gone = true;
      return { preview: null, changed: false, left: await this.#remove(p, dir?.dir ?? null) };
    } finally {
      if (!gone) this.#stay(p, first, auto, talks);
      this.#core.ending.delete(id);
      this.#core.touch();
    }
  }

  /** 自動承認、指示の書き換え、会話から分けた相談のどれかが開いている。削除の準備で、閉じる */
  #talking(id: string): boolean {
    const { advisor, guides, asides } = this.#parts;
    return (
      advisor.of(id) !== undefined ||
      guides.talkOf(id) !== undefined ||
      asides.of(id).aside !== undefined
    );
  }

  /** 削除しないで終わった。止めるために変えた設定を戻し、止めたものを会話に残す */
  #stay(
    p: Project,
    was: DeletePreview,
    auto: { on: boolean; last: boolean | undefined },
    talks: boolean,
  ): void {
    if (auto.on) this.#parts.permits.autoOn.add(p.id);
    if (auto.last !== undefined) this.#core.setProject(p, { autoLast: auto.last });
    const did = [
      was.running === 0 ? '' : '実行中のセッションを停止しました',
      was.terms === 0 ? '' : `ターミナルを${was.terms}つ閉じました`,
      talks ? '開いていた相談を閉じました' : '',
    ].filter((x) => x !== '');
    if (did.length === 0) return;
    const text = `プロジェクトは、まだ削除していません。削除の準備で、${did.join('。')}。`;
    this.#core.log(p.id, 'manager', 'main', text);
  }

  /** 削除の途中でアプリが終わっていたら、続きをする。プロジェクトのフォルダは、もう一度選ばれるまで消さない */
  async resume(): Promise<void> {
    for (const p of this.#core.store.all('project', (x) => x.deleting !== undefined)) {
      await this.#remove(
        p,
        null,
        p.deleting?.left.filter((x) => x.dir === p.dir && fs.existsSync(x.dir)),
      );
    }
  }

  // 調べる

  #nameOf(a: Area): string {
    // ワークスペースのない分は、メインセッションがプロジェクトのフォルダに作った成果物
    if (a.place === '') return 'メインセッションの成果物';
    return this.#core.findPlace(a.place)?.name ?? '';
  }

  /** このプロジェクトのために作った、作業用コピーとバックアップ */
  #areas(id: string, mode: Area['mode']): Area[] {
    return this.#core.store.all('area', (a) => a.project === id && a.mode === mode && !a.gone);
  }

  /** 保存先を変えた後などに、ほかのプロジェクトがこの中を使い始めていないか */
  #isShared(p: Project, dir: string): boolean {
    const { store } = this.#core;
    return (
      store.all('project', (x) => x.id !== p.id && within(dir, x.dir)).length > 0 ||
      store.all('place', (x) => x.project !== p.id && within(dir, x.dir)).length > 0
    );
  }

  /** 消してよい作業用コピー。名前がこのアプリの付けたものと違えば触らない */
  #copies(p: Project): Area[] {
    return this.#areas(p.id, 'worktree').filter(
      (a) => path.basename(a.dir).startsWith(`${a.id}-`) && !this.#isShared(p, a.dir),
    );
  }

  async #copyLoss(a: Area): Promise<CopyLoss> {
    const none = { dirty: [], ignored: [], loose: 0, why: '' };
    const git = this.#core.store.get('place', a.place)?.git ?? null;
    const merged = git !== null && (await Git.isMerged(git.top, a.branch, git.base));
    const same = { dir: a.dir, place: this.#nameOf(a), branch: a.branch, merged };
    if (isAway(a.dir)) return { ...same, ...none, why: AWAY };
    try {
      const { gone, dirty, ignored } = await Git.removable(a);
      if (gone) return { ...same, ...none };
      return { ...same, ...none, dirty, ignored, loose: await Git.looseCommits(a) };
    } catch {
      return { ...same, ...none, why: '残っている変更を確かめられません。' };
    }
  }

  #backupLoss(a: Area): BackupLoss {
    const same = { dir: a.dir, place: this.#nameOf(a), bytes: a.bytes };
    if (!fs.existsSync(a.dir)) return { ...same, files: [] };
    try {
      // 見せるだけなので、記録は変えない。変えると、利用者が後から変えたファイルを、聞かずに戻してしまう
      const files = this.#parts.areas.keepOf(a)?.peek(this.#parts.own.skipped(a)) ?? [];
      return { ...same, files };
    } catch {
      return { ...same, files: [] };
    }
  }

  /** プロジェクトのフォルダを消してよいか。中に、ほかの用のものが1つでもあれば残す */
  #folder(p: Project): { loss: FolderLoss | null; mark: string } {
    const { dir } = p;
    const st = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (st === undefined) return { loss: null, mark: '' };
    const no = (why: string): { loss: FolderLoss; mark: string } => ({
      loss: { dir, why, files: 0, names: [] },
      mark: markOf(why),
    });
    if (p.made !== true) return no('このアプリが作ったと確かめられないフォルダです。');
    if (!st.isDirectory() || realDir(dir) !== dir) return no('ほかのフォルダへのリンクです。');
    const { store } = this.#core;
    const others = store.all('project', (x) => x.id !== p.id);
    const refused = projectRefusal(dir, this.#parts.places.grounds(others));
    if (refused !== null) return no('ほかのプロジェクトか、このアプリのフォルダと重なっています。');
    const place = store.all('place', (x) => within(dir, x.dir) || within(x.dir, dir))[0];
    if (place !== undefined) {
      const where = within(dir, place.dir) ? '中に' : '外側に';
      return no(`${where}、ワークスペース「${place.name}」があります。`);
    }
    const { why, files, mark } = inspect(dir);
    if (why !== '') return no(why);
    return { loss: { dir, why, files, names: fs.readdirSync(dir).toSorted() }, mark };
  }

  async #preview(p: Project): Promise<DeletePreview> {
    const { store } = this.#core;
    const { id } = p;
    const copies: CopyLoss[] = [];
    for (const a of this.#copies(p)) copies.push(await this.#copyLoss(a));
    const backups = this.#areas(id, 'plain').map((a) => this.#backupLoss(a));
    const folder = this.#folder(p);
    const tasks = this.#core.tasksOf(id).filter((t) => t.own !== true);
    return {
      stamp: `${markOf([copies, backups])}:${folder.mark}`,
      running:
        tasks.filter((t) => isLive(t.state) || t.checking).length + (p.main === 'running' ? 1 : 0),
      terms: this.#parts.terms.views.filter((t) => t.project === id).length,
      msgs: store.all('msg', (m) => m.project === id).length,
      jobs: p.jobs?.length ?? 0,
      tasks: tasks.length,
      plans: this.#parts.plans.all(id).length,
      perms: store.all('perm', (x) => x.project === id).length,
      copies,
      backups,
      places: this.#core.placesOf(id).map(({ name, dir }) => ({ name, dir })),
      folder: folder.loss,
    };
  }

  // 止める

  /** 動いているものをすべて止め、途中の処理が書き終わるまで待つ */
  async #stopAll(p: Project): Promise<void> {
    const { actors, checks } = this.#parts;
    // 削除をやめるかもしれないので、プッシュの止め方は、消すと決まるまで外さない
    this.#parts.permits.autoOff(p.id);
    await this.#parts.terms.closeAll(p.id);
    await this.#parts.advisor.closeAdvice({ project: p.id });
    await this.#parts.guides.closeFixed({ project: p.id });
    this.#parts.asides.closeAside({ project: p.id });
    this.#core.setProject(p, { autoLast: false });
    // 削除をやめた時に、1枚のカードから続きを再開できるようにする
    for (const t of this.#core.tasksOf(p.id))
      if (isLive(t.state) || t.checking) this.#parts.plans.keepForResume(t);
    this.#parts.plans.halt(p.id, STOPPED);
    const end = Date.now() + STOP_MS;
    for (;;) {
      const tasks = this.#core.tasksOf(p.id);
      for (const t of tasks) {
        if (isLive(t.state) && t.halt === null) this.#core.setTask(t, { halt: STOPPED });
        killTree(checks.commands.get(t.id)?.pid);
      }
      const running = [mainId(p.id), ...tasks.map((t) => t.id)].filter((x) =>
        actors.running.has(x),
      );
      await Promise.all(running.map(async (x) => await actors.stopActor(x)));
      const busy = tasks.some((t) => isLive(t.state) || t.checking) || p.main === 'running';
      if (!busy && running.length === 0) return;
      must(
        Date.now() < end,
        '実行中の作業を停止できないため、まだ何も削除していません。少し待ってから、もう一度試してください。',
      );
      await sleep(STEP_MS);
    }
  }

  // 消す

  /** ここから先は、途中で終わっても、次に起動した時に続きができる順に進める */
  async #remove(p: Project, folder: string | null, left: Leftover[] = []): Promise<Leftover[]> {
    const { store } = this.#core;
    const { id } = p;
    const agreements = [...(p.deleting?.agreements ?? []), ...this.#agreements(p)];
    this.#parts.permits.forget(id);
    store.refuse(id);
    this.#core.setProject(p, {
      hidden: true,
      main: 'idle',
      deleting: {
        // 消し終える前にアプリが終わったら、次に起動した時に、残ったことを伝える
        left: folder === null ? left : [{ dir: folder, why: 'アプリが途中で終了しました。' }],
        agreements,
      },
    });
    const drop = async (dir: string): Promise<boolean> => {
      const why = await erase(dir);
      if (why !== '') left.push({ dir, why });
      return why === '';
    };
    const { data } = this.#core.options;
    for (const g of new Set(agreements)) await drop(path.join(data, 'agreements', g));
    for (const t of this.#core.tasksOf(id))
      if (t.handed !== undefined) await drop(this.#parts.handed.dirOf(t.id));
    await drop(this.#parts.attached.dirOf(id));
    const waiting = new Set<string>();
    for (const a of this.#areas(id, 'plain')) {
      this.#parts.areas.keeps.delete(a.id);
      if (!(await drop(path.join(data, 'keep', a.id)))) waiting.add(a.id);
    }
    for (const a of this.#copies(p)) {
      if (!((await drop(a.dir)) && (await this.#unlink(a, left)))) waiting.add(a.id);
    }
    const stay = (d: Place | Area): boolean =>
      'mode' in d
        ? waiting.has(d.id)
        : store.all('area', (a) => a.place === d.id && waiting.has(a.id)).length > 0;
    store.forget(id, stay);
    if (folder !== null) await drop(folder);
    if (left.length === 0) store.del('project', id);
    else {
      const empty = {
        jobs: [],
        inbox: [],
        agreement: null,
        agreements: [],
        question: null,
        more: [],
        finish: null,
        finishes: [],
      };
      this.#core.setProject(p, { ...empty, mainWhy: '', deleting: { left, agreements } });
    }
    this.#core.touch();
    return left;
  }

  /** このプロジェクトの共通仕様の写し。ほかにプロジェクトがなければ、置き換えた古いものも含める */
  #agreements(p: Project): string[] {
    const used = [
      ...[p.agreement, ...(p.agreements ?? [])].map((a) => a?.id),
      ...this.#core.tasksOf(p.id).map((t) => t.agreed),
    ];
    const known = used.filter((g): g is string => typeof g === 'string');
    if (this.#core.store.all('project').length > 1) return known;
    try {
      return [...known, ...fs.readdirSync(path.join(this.#core.options.data, 'agreements'))];
    } catch {
      return known;
    }
  }

  /** 消した作業用コピーの記録を、リポジトリからも消す。リポジトリごとなくなっていれば、することはない */
  async #unlink(a: Area, left: Leftover[]): Promise<boolean> {
    const top = this.#core.store.get('place', a.place)?.git?.top;
    if (top === undefined) return true;
    if (isAway(top)) {
      left.push({ dir: top, why: AWAY });
      return false;
    }
    if (!fs.existsSync(top)) return true;
    const why = await Git.forgetWorktree(top, a.dir);
    if (why !== '') left.push({ dir: top, why: `作業用コピーの記録を消せませんでした（${why}）` });
    return why === '';
  }
}
