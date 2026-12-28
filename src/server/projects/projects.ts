// プロジェクトの作成、名前、フォルダの移動。
import fs from 'node:fs';
import path from 'node:path';
import {
  FIRST_PROJECT,
  OLD_FIRST_NAME,
  foldName,
  folderOf,
  folderProblem,
  labelProblem,
} from '../../shared/names.ts';
import { isLive } from '../../shared/states.ts';
import type { Ops, Place, Project, ProjectLook } from '../../shared/types.ts';
import * as Git from '../changes/git.ts';
import type { Core } from '../common/core.ts';
import { Bad, found, messageOf, must } from '../common/errors.ts';
import { mainId, now } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import {
  badPath,
  kiroNotes,
  lookGit,
  overlap,
  pathNotes,
  plainPath,
  projectRefusal,
  realAhead,
  realDir,
  within,
} from './place.ts';
import { realOr } from './places.ts';

/** フォルダが、それを置いていたフォルダごとなくなっている。ドライブがつながっていないだけの時は含めない */
function wasMoved(dir: string): boolean {
  if (fs.existsSync(dir) || !fs.existsSync(path.parse(dir).root)) return false;
  try {
    return fs.readdirSync(path.dirname(dir)).length === 0;
  } catch {
    return true;
  }
}

/** isNewなら、このアプリが作ったフォルダ */
interface Target {
  dir: string;
  isNew: boolean;
}

export class Projects {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 前の版の初めのプロジェクトを、利用者が名前を決めていない時だけ、分かりやすい表示名にする。フォルダは変えない */
  renameOldFirst(): void {
    const taken = this.#core.store.all('project', (p) => p.name === FIRST_PROJECT.name).length > 0;
    const [old] = this.#core.store.all(
      'project',
      (p) => p.name === OLD_FIRST_NAME && folderOf(p.dir) === OLD_FIRST_NAME && p.named !== true,
    );
    if (old !== undefined && !taken) this.#core.setProject(old, { name: FIRST_PROJECT.name });
  }

  /**
   * 利用者が、既定のフォルダごと動かしたプロジェクトを、今の既定のフォルダから見つけて記録を直す。フォルダには触らない。
   * 同じ名前なだけの別のフォルダを使わないよう、元の既定のフォルダが残っている時、ドライブがつながっていない時、
   * 利用者が指定したフォルダの時は、探さない
   */
  async findMoved(): Promise<void> {
    const all = this.#core.store.all('project');
    const gone = all.filter((p) => p.free !== true && p.deleting === undefined && wasMoved(p.dir));
    const old = this.#core.settings();
    const first = this.#core.options.root;
    // 既定のフォルダごと動かされていて、初めの値の場所にプロジェクトがあれば、そちらを使う
    const beside = gone.some(
      (p) =>
        foldName(path.dirname(p.dir)) === foldName(old.root) &&
        realDir(path.join(first, folderOf(p.dir))) !== null,
    );
    if (!fs.existsSync(old.root) && beside) this.#parts.settings.setRoot(first);
    const { root } = this.#core.settings();
    for (const p of gone) {
      const dir = realDir(path.join(root, folderOf(p.dir)));
      if (dir === null || path.dirname(dir) !== realDir(root)) continue;
      if (all.some((x) => foldName(x.dir) === foldName(dir))) continue;
      await this.#relocate(p, dir);
      // 名前で見つけただけなので、このアプリが作ったフォルダとは言い切れない
      this.#core.setProject(p, { made: false });
    }
  }

  /** プロジェクトのフォルダの場所が変わった後に、その中を指していた記録もそろえて直す */
  async #relocate(p: Project, dir: string): Promise<void> {
    const from = p.dir;
    const moved = (at: string): string =>
      within(from, at) ? path.join(dir, path.relative(from, at)) : at;
    const gitMoved = (g: Place['git']): Place['git'] =>
      g === null ? null : { ...g, top: moved(g.top) };
    for (const x of this.#core.store.all('place', (y) => within(from, y.dir))) {
      const place = { ...x, dir: moved(x.dir), git: gitMoved(x.git) };
      this.#core.store.put('place', place);
      // 作業用コピーは別の場所に残っているので、元のリポジトリとのつながりだけを直す
      const copies = this.#core.store.all(
        'area',
        (a) => a.place === x.id && a.mode === 'worktree' && !a.gone && fs.existsSync(a.dir),
      );
      if (place.git !== null && copies.length > 0) {
        await Git.tryGit(place.git.top, ['worktree', 'repair', ...copies.map((a) => a.dir)]);
      }
    }
    for (const a of this.#core.store.all('area', (y) => y.mode !== 'worktree')) {
      if (within(from, a.dir)) {
        this.#parts.areas.keeps.delete(a.id);
        this.#core.store.put('area', { ...a, dir: moved(a.dir), cwd: moved(a.cwd) });
      }
    }
    for (const t of this.#core.store.all('task')) {
      if (t.look !== null && within(from, t.look.dir)) {
        const look = { ...t.look, dir: moved(t.look.dir), git: gitMoved(t.look.git) };
        this.#core.setTask(t, { look });
      }
    }
    this.#core.setProject(p, { dir });
  }

  #others(except = ''): Project[] {
    return this.#core.store.all('project', (p) => p.id !== except && !p.hidden);
  }

  #checkLabel(name: string, except = ''): void {
    const problem = labelProblem(
      name,
      this.#others(except).map((p) => p.name),
    );
    if (problem !== null) throw new Bad(problem, 'name');
  }

  /** rootのすぐ下のフォルダ名として使えるか */
  #checkFolder(root: string, folder: string, except = ''): void {
    const beside = this.#others(except).filter(
      (p) => foldName(path.dirname(p.dir)) === foldName(realOr(root)),
    );
    const problem = folderProblem(
      folder,
      beside.map((p) => folderOf(p.dir)),
    );
    if (problem !== null) throw new Bad(problem, 'folder');
  }

  /** 練習とサンプルで、すぐに試せるように用意するプロジェクト */
  makeFirst(name: string, folder: string): void {
    this.#open(name, this.#folderIn(folder), false);
  }

  /** 既定のフォルダのすぐ下のフォルダを用意する。すでにあれば、中身に触らずそのまま使う */
  #folderIn(folder: string): Target {
    const { root } = this.#core.settings();
    const isNew = !fs.existsSync(path.join(root, folder));
    fs.mkdirSync(path.join(root, folder), { recursive: true });
    const dir = found(
      realDir(path.join(root, folder)),
      'プロジェクトのフォルダを作れませんでした。',
    );
    must(
      path.dirname(dir) === realDir(root),
      'その名前のフォルダは、ほかのフォルダへのリンクです。別の名前にしてください。',
      'folder',
    );
    return { dir, isNew };
  }

  /**
   * プロジェクトに使うよう指定されたフォルダ。リンクをたどった場所と、まだないかを返す。何も作らない。
   * 書き間違えたパスで何段も作らないよう、作るのは1段だけにする
   */
  #targetOf(asked: string): { dir: string; isNew: boolean } {
    const plain = plainPath(asked);
    const bad = badPath(plain);
    if (bad !== null) throw new Bad(bad, 'dir');
    const at = path.resolve(plain);
    const real = realDir(at);
    if (real === null) {
      const name = folderProblem(path.basename(at), []);
      if (name !== null && path.dirname(at) !== at) throw new Bad(name, 'dir');
      must(
        !fs.existsSync(at),
        'このパスにはファイルがあります。フォルダを指定してください。',
        'dir',
      );
      const up = realDir(path.dirname(at));
      must(
        up !== null,
        '1つ上のフォルダが見つかりません。パスを確認するか、先に作成してください。',
        'dir',
      );
      const dir = path.join(up, path.basename(at));
      this.#mustBeFree(dir);
      return { dir, isNew: true };
    }
    this.#mustBeFree(real);
    return { dir: real, isNew: false };
  }

  #mustBeFree(dir: string): void {
    const why = projectRefusal(dir, this.#parts.places.grounds(this.#others()));
    if (why !== null) throw new Bad(why, 'dir');
  }

  /** 作成する前に、そのフォルダで何が起きるかを伝える */
  async lookProject({ dir: asked }: Ops['lookProject']): Promise<ProjectLook> {
    const { dir, isNew } = this.#targetOf(asked);
    const at = pathNotes(plainPath(asked), dir);
    if (isNew) return { dir, isNew, notes: ['このフォルダを新しく作成します。', ...at] };
    const old = this.#recorded(dir);
    const first =
      old === undefined
        ? '今あるフォルダを、中身を変えずに使います。'
        : `一覧から外したプロジェクト「${old.name}」のフォルダです。会話と記録を、続きから使えます。`;
    const { git } = await lookGit(dir);
    const straight =
      'Gitのリポジトリです。メインセッションは、作業用コピーではなく、このフォルダで直接開始します。';
    const kiro = fs.existsSync(path.join(dir, '.kiro')) ? kiroNotes(dir) : [];
    return { dir, isNew, notes: [first, ...at, ...(git === null ? [] : [straight]), ...kiro] };
  }

  #recorded(dir: string): Project | undefined {
    const same = (p: Project): boolean => foldName(p.dir) === foldName(dir);
    return this.#core.store.all('project', (p) => p.deleting === undefined && same(p))[0];
  }

  /** そのフォルダのプロジェクトを始める。前に使っていたフォルダなら、その記録の続きにする */
  #open(name: string, { dir, isNew }: Target, free: boolean): Project {
    const old = this.#recorded(dir);
    if (old !== undefined) {
      this.#core.setProject(old, { hidden: false, name });
      return old;
    }
    const project = this.#core.store.put('project', {
      id: `j${this.#core.store.next('project')}`,
      name,
      dir,
      main: 'idle',
      mainWhy: '',
      inbox: [],
      agreement: null,
      question: null,
      finish: null,
      started: false,
      hidden: false,
      ...(free ? { free } : {}),
      ...(isNew ? { made: true } : {}),
      at: now(),
    });
    this.#core.touch();
    return project;
  }

  newProject({ name, folder, dir }: Ops['newProject']): { id: string } {
    this.#checkLabel(name);
    const made =
      dir === undefined
        ? this.#open(name, this.#inRoot(folder), false)
        : this.#open(name, this.#given(dir), true);
    this.#core.setProject(made, { named: true });
    return { id: made.id };
  }

  #inRoot(folder: string): Target {
    const { root } = this.#core.settings();
    this.#checkFolder(root, folder);
    const why = overlap(path.join(realAhead(root), folder), this.#others());
    if (why !== null) throw new Bad(why, 'folder');
    return this.#folderIn(folder);
  }

  #given(asked: string): Target {
    const { dir, isNew } = this.#targetOf(asked);
    if (!isNew) return { dir, isNew };
    try {
      fs.mkdirSync(dir);
    } catch (e) {
      throw new Bad(`フォルダを作成できません（${messageOf(e)}）。`, 'dir');
    }
    return { dir, isNew };
  }

  #mustRest(p: Project, what: string): void {
    const busy = this.#core.tasksOf(p.id).some((t) => isLive(t.state) || t.checking);
    must(p.main !== 'running' && !busy, `実行中の作業があります。停止してから、${what}ください。`);
  }

  /** 表示名だけを変える。フォルダにも、動いている作業にも触らない */
  renameProject({ id, name }: Ops['renameProject']): void {
    this.#checkLabel(name, id);
    this.#core.setProject(this.#core.projectOf(id), { name, named: true });
  }

  async moveProject({ id, folder }: Ops['moveProject']): Promise<void> {
    const p = this.#core.projectOf(id);
    this.#checkFolder(path.dirname(p.dir), folder, id);
    this.#mustRest(p, 'フォルダ名を変更して');
    // 指定したフォルダの中は、ほかのプロジェクトもワークスペースに使える
    const guests = this.#core.store.all('task', (t) => {
      const place = this.#core.store.get('place', t.place ?? '');
      return t.project !== id && place !== undefined && within(p.dir, place.dir);
    });
    must(
      !guests.some((t) => isLive(t.state) || t.checking),
      'ほかのプロジェクトに、このフォルダの中で実行中の作業があります。停止してから、フォルダ名を変更してください。',
    );
    const dir = path.join(path.dirname(p.dir), folder);
    const same = foldName(dir) === foldName(p.dir);
    must(same || !fs.existsSync(dir), '同じ名前のフォルダがすでにあります。', 'folder');
    await Promise.all(
      [...this.#core.tasksOf(id), ...guests].map(
        async (t) => await this.#parts.actors.stopActor(t.id),
      ),
    );
    await this.#parts.actors.stopActor(mainId(id));
    try {
      fs.renameSync(p.dir, dir);
    } catch (e) {
      throw new Bad(
        `フォルダ名を変更できません。ほかのプログラムがこのフォルダを使っていないか確認してください（${messageOf(e)}）。`,
        'folder',
      );
    }
    await this.#relocate(p, dir);
  }

  /** 前の版で一覧から外したプロジェクトを、一覧に戻す */
  showProject({ id }: Ops['showProject']): void {
    const p = this.#core.projectOf(id);
    must(p.hidden && p.deleting === undefined, 'このプロジェクトは、一覧にあります。');
    const others = this.#others(id);
    const why = overlap(p.dir, others);
    must(why === null, why ?? '');
    const taken = new Set(others.map((x) => foldName(x.name)));
    let { name } = p;
    for (let n = 2; taken.has(foldName(name)); n++) name = `${p.name}（${n}）`;
    this.#core.setProject(p, { hidden: false, name });
  }
}
