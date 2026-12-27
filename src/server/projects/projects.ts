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
import type { Ops, Place, Project } from '../../shared/types.ts';
import * as Git from '../changes/git.ts';
import type { Core } from '../common/core.ts';
import { Bad, found, messageOf, must } from '../common/errors.ts';
import { mainId, now } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import { realDir, within } from './place.ts';
import { realOr } from './places.ts';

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

  /** 利用者が動かしたプロジェクトのフォルダを、今の保存先から見つけて記録を直す。フォルダには触らない */
  async findMoved(): Promise<void> {
    const old = this.#core.settings();
    // 保存先ごと動かされていて、初めの値の場所にフォルダがあれば、そちらを使う
    if (!fs.existsSync(old.root) && fs.existsSync(this.#core.options.root))
      this.#parts.settings.setRoot(this.#core.options.root);
    const { root } = this.#core.settings();
    const all = this.#core.store.all('project');
    for (const p of all) {
      if (fs.existsSync(p.dir)) continue;
      const dir = realDir(path.join(root, folderOf(p.dir)));
      if (dir === null || path.dirname(dir) !== realDir(root)) continue;
      if (all.some((x) => foldName(x.dir) === foldName(dir))) continue;
      await this.#relocate(p, dir);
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

  /** ルートのすぐ下のフォルダを用意する。すでにあれば、中身に触らずそのまま使う */
  makeProject(name: string, folder: string): Project {
    const { root } = this.#core.settings();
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
    const [old] = this.#core.store.all('project', (p) => foldName(p.dir) === foldName(dir));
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
      at: now(),
    });
    this.#core.touch();
    return project;
  }

  newProject({ name, folder }: Ops['newProject']): { id: string } {
    this.#checkLabel(name);
    this.#checkFolder(this.#core.settings().root, folder);
    const made = this.makeProject(name, folder);
    this.#core.setProject(made, { named: true });
    return { id: made.id };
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
    const dir = path.join(path.dirname(p.dir), folder);
    const same = foldName(dir) === foldName(p.dir);
    must(same || !fs.existsSync(dir), '同じ名前のフォルダがすでにあります。', 'folder');
    await Promise.all(
      this.#core.tasksOf(id).map(async (t) => await this.#parts.actors.stopActor(t.id)),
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

  /** 一覧から外すだけ。フォルダも記録も残り、同じフォルダ名で作ると戻る */
  async hideProject({ id }: Ops['hideProject']): Promise<void> {
    const p = this.#core.projectOf(id);
    this.#mustRest(p, '一覧から外して');
    must(this.#others(id).length > 0, '最後の1つのプロジェクトは、一覧から外せません。');
    for (const t of this.#core.tasksOf(id)) void this.#parts.actors.stopActor(t.id);
    await this.#parts.actors.stopActor(mainId(id));
    this.#parts.permits.autoOn.delete(id);
    this.#core.setProject(p, { hidden: true });
  }
}
