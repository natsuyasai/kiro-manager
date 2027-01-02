// 作業をするフォルダ。作業用コピー、変更前のバックアップ、削除。
import fs from 'node:fs';
import path from 'node:path';
import { isOpen } from '../../shared/states.ts';
import { contentOf } from './preview.ts';
import type { Area, CleanupPreview, FileContent, Ops, Project, Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad, found, messageOf, missingFolder, must } from '../common/errors.ts';
import { random } from '../common/values.ts';
import type { Progress } from '../agents/prompts.ts';
import type { Parts } from '../parts.ts';
import { realDir } from '../projects/place.ts';
import * as Git from './git.ts';
import { Keep, LIMITS } from './keep.ts';
import { Watch } from './watch.ts';

/** バックアップを作れない時は、英語の理由のままにせず、利用者にできることを書く */
export const unkept = (why: string): string =>
  /ENOSPC|full/i.test(why)
    ? 'ディスクの空き容量が足りないため、変更前のバックアップを作成できません。空き容量を増やしてから、もう一度操作してください。'
    : `変更前のバックアップを作成できません。フォルダのファイルを読めるか、記録のフォルダに書き込めるかを確認してから、もう一度操作してください（${why}）。`;

/** 元にするブランチが、登録した後になくなった */
export const noBase = (place: string, base: string): string =>
  `元にするブランチ「${base}」が見つかりません。プロジェクト設定の「ワークスペースとモデル」で、ワークスペース「${place}」の「作業用コピーの元にするブランチ」を変更してください。`;

export class Areas {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly keeps = new Map<string, Keep>();
  /** 作業の間に、ツール以外が変えたファイルを見分ける */
  readonly watch = new Watch();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 始める前に、作業のフォルダを用意する。Gitなら写しを作り、なければ変更前の内容を保管する */
  async ensureArea(t: Task): Promise<Area> {
    const old = this.#core.store.get('area', t.area ?? '');
    if (old !== undefined && !old.gone) {
      must(
        fs.existsSync(old.cwd),
        old.mode === 'worktree'
          ? `作業用コピーが見つかりません: ${old.cwd}。元の位置に戻してください。`
          : missingFolder(old.cwd),
      );
      return old;
    }
    const place = this.#core.placeOf(t.place);
    must(realDir(place.dir) !== null, missingFolder(place.dir));
    const id = `f${this.#core.store.next('area')}`;
    const common = { id, project: t.project, place: place.id, copied: [], bytes: 0, gone: false };
    let area: Area;
    if (t.kind === 'research' || place.git === null) {
      const mode = t.kind === 'research' ? 'read' : 'plain';
      const here = { dir: place.dir, cwd: place.dir, branch: '', base: '', prepared: true };
      let bytes = 0;
      if (mode === 'plain') {
        const skip = this.#parts.own.skipped({ place: place.id, dir: place.dir });
        const keep = this.#take(place.dir, id, skip);
        this.keeps.set(id, keep);
        ({ bytes } = keep);
      }
      area = { ...common, ...here, mode, bytes };
    } else {
      // なくなったブランチは、Gitの英語の理由で止めずに、どこを変えるかを伝える
      const { top, base } = place.git;
      must(await Git.hasBranch(top, base), noBase(place.name, base));
      const name = `${id}-${random()}`;
      const branch = `kiro/${name}`;
      const dir = path.join(this.#core.settings().wtRoot, name);
      const made = await Git.addWorktree(place.git, dir, branch);
      const cwd = path.join(dir, place.git.sub);
      const prepared = place.prepare === '';
      area = { ...common, mode: 'worktree', dir, cwd, branch, ...made, prepared };
    }
    this.#core.store.put('area', area);
    this.#core.setTask(t, { area: id });
    return area;
  }

  /** メインセッションが自分で書く時の、プロジェクトのフォルダの記録。skipは、別に記録するフォルダ */
  ownArea(p: Project, skip: readonly string[]): Area {
    const id = `f${this.#core.store.next('area')}`;
    const keep = this.#take(p.dir, id, skip);
    this.keeps.set(id, keep);
    return this.#core.store.put('area', {
      id,
      project: p.id,
      place: '',
      mode: 'plain',
      dir: p.dir,
      cwd: p.dir,
      branch: '',
      base: '',
      copied: [],
      prepared: true,
      bytes: keep.bytes,
      gone: false,
    });
  }

  /** 始める前のバックアップ。作れなければ、途中までの分を残さずに、理由を伝える */
  #take(root: string, id: string, skip: readonly string[]): Keep {
    const dir = this.#keepDir(id);
    try {
      return Keep.take(root, dir, LIMITS, skip);
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw e instanceof Bad ? e : new Bad(unkept(messageOf(e)));
    }
  }

  /** 何も変わらなかった記録を消す */
  discard(a: Area): void {
    this.keeps.delete(a.id);
    this.watch.drop(a.id);
    fs.rmSync(this.#keepDir(a.id), { recursive: true, force: true });
    this.#core.store.del('area', a.id);
    this.#core.touch();
  }

  #keepDir(area: string): string {
    return path.join(this.#core.options.data, 'keep', area);
  }

  keepOf(a: Area): Keep | null {
    if (a.mode !== 'plain') return null;
    const keep = this.keeps.get(a.id) ?? Keep.open(a.dir, this.#keepDir(a.id));
    this.keeps.set(a.id, keep);
    return keep;
  }

  async progress(a: Area): Promise<Progress> {
    if (a.mode === 'worktree') {
      const s = await Git.summary(a);
      return { log: s.log.map((c) => `${c.hash} ${c.subject}`), changed: s.dirty };
    }
    const files = this.keepOf(a)?.scan(this.#parts.own.skipped(a)) ?? [];
    return { log: [], changed: files.filter((f) => !f.undone).map((f) => f.file) };
  }

  /** sureでなければ、消えるものを挙げるだけ */
  async cleanup({ id, sure }: Ops['cleanup']): Promise<{ preview: CleanupPreview | null }> {
    const w = found(
      this.#core.store.get('area', id),
      '作業用コピーかバックアップの記録が見つかりません。',
    );
    must(!w.gone && w.mode !== 'read', 'すでに削除されています。');
    // 順番を待つ続きの作業も、このフォルダの変更から始める
    const used = this.#core.store.all(
      'task',
      (t) => t.area === id && (isOpen(t.state) || t.state === 'queued'),
    );
    must(
      used.length === 0,
      'このフォルダを使う作業が終わっていません。完了か中止にしてから削除してください。',
    );
    if (!sure) {
      const { mode, dir, branch, bytes } = w;
      const none = { dirty: [], ignored: [] };
      const { dirty, ignored } = mode === 'worktree' ? await Git.removable(w) : none;
      return { preview: { mode, dir, branch, bytes, dirty, ignored } };
    }
    if (w.mode === 'worktree') {
      await Git.removeWorktree(
        found(this.#core.placeOf(w.place).git, 'Gitのないワークスペースです。'),
        w,
      );
    } else {
      this.keeps.delete(id);
      fs.rmSync(this.#keepDir(id), { recursive: true, force: true });
    }
    this.#core.store.put('area', Object.assign(w, { gone: true, bytes: 0 }));
    this.#core.touch();
    return { preview: null };
  }

  /** 作業が変えたファイルの、今の中身。作業用コピーを消した後は、元のフォルダから読む */
  content(id: string, file: string): FileContent {
    const t = this.#core.taskOf(id);
    must(
      t.check?.files.some((f) => f.file === file) === true,
      'この作業が作成か変更したファイルではありません。',
    );
    const w = this.#core.areaOf(t);
    const top = this.#core.findPlace(w.place)?.git?.top;
    return contentOf(w.gone && w.mode === 'worktree' && top !== undefined ? top : w.dir, file);
  }

  async diff(id: string, file: string): Promise<string> {
    const w = this.#core.areaOf(this.#core.taskOf(id));
    must(!w.gone, '作業用コピーかバックアップを削除したため、差分は表示できません。');
    const keep = this.keepOf(w);
    return keep === null ? await Git.patch(w, file) : await keep.patch(file);
  }
}
