// メインセッション自身の成果物。プロジェクトのフォルダに直接書き、変更前の内容を残して、後で見て戻せるようにする。
import fs from 'node:fs';
import path from 'node:path';
import type { Area, ChangedFile, Check, Job, Project, Task } from '../../shared/types.ts';
import { folderProblem, foldName } from '../../shared/names.ts';
import { homeId, isHome } from '../../shared/places.ts';
import { isOpen } from '../../shared/states.ts';
import type { Core } from '../common/core.ts';
import { strayAfter, strayFile, strayLeft, strayTell } from '../approvals/namesakes.ts';
import { inside } from '../approvals/inside.ts';
import type { Namesake } from '../approvals/namesakes.ts';
import { found, messageOf } from '../common/errors.ts';
import type { Json } from '../common/json.ts';
import { OUTSIDE } from '../changes/checks.ts';
import { mainId, now, placesIn } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import type { Keep } from '../changes/keep.ts';
import { realOr } from '../projects/places.ts';
import { within } from '../projects/place.ts';

const SHOWN = 5;

const line = (f: ChangedFile): string => [f.file, f.add, f.del, f.origin, f.undone].join('|');
const same = (a: readonly ChangedFile[], b: readonly ChangedFile[]): boolean =>
  a.map(line).join('\n') === b.map(line).join('\n');

const NO_CHECK: Check = {
  test: null,
  files: [],
  log: [],
  head: '',
  dirty: [],
  notes: [],
  at: '',
};

export class Own {
  readonly #core: Core;
  readonly #parts: Parts;
  /** ワークスペースと同じ名前の別のフォルダを、変えようとしたこと。応答の後に、メインセッションに渡す知らせ */
  readonly #strays = new Map<string, string>();
  /** 確認が届かないまま、同じ名前の別のフォルダに書かれたファイル */
  readonly #landed = new Map<string, { stray: Namesake; file: string }[]>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** ワークスペースと重なる所。メインセッションが直接変えると、作業の変更とぶつかる */
  fences(p: Pick<Project, 'dir'>): string[] {
    const root = realOr(p.dir);
    return this.#core.store
      .all('place')
      .map((x) => realOr(x.dir))
      .filter((dir) => within(root, dir) || within(dir, root))
      .map((dir) => (within(dir, root) ? root : dir));
  }

  /** ワークスペースと同じ名前の、プロジェクトのフォルダの中の別のフォルダ。使ってよいと答えたものは除く */
  namesakes(p: Project): Namesake[] {
    const root = realOr(p.dir);
    const fences = this.fences(p);
    const known = new Set((p.namesakes ?? []).map(foldName));
    return this.#core.placesOf(p.id).flatMap((place) =>
      [...new Set([path.basename(place.dir), place.name])]
        .filter((folder) => folderProblem(folder, []) === null && !known.has(foldName(folder)))
        .map((folder) => ({ folder, real: realOr(path.join(root, folder)) }))
        // ワークスペースそのものか、それを含むフォルダは、別のフォルダではない。
        // ほかのワークスペースの中は、そこで確認する。中にほかのワークスペースがあるだけのフォルダは、確認されないので残す
        .filter(({ real }) => {
          const dir = realOr(place.dir);
          return !within(dir, real) && !within(real, dir) && !fences.some((d) => within(d, real));
        })
        .map(({ folder }) => ({
          folder,
          place: place.name,
          dir: place.dir,
          there: fs.existsSync(path.join(root, folder)),
        })),
    );
  }

  /** 利用者が、同じ名前のフォルダを使ってよいと答えた */
  knows(project: string, { folder }: Namesake): void {
    const p = this.#core.projectOf(project);
    this.#core.setProject(p, { namesakes: [...(p.namesakes ?? []), folder] });
  }

  /**
   * 同じ名前のフォルダへの変更を断った。Kiroに伝える文を返し、後でメインセッションにも伝えられるように残す。
   * この応答で、もう伝えていれば空
   */
  turnedAway({ actor, project }: { actor: string; project: string }, stray: Namesake): string {
    const main = actor === mainId(project);
    const t = this.#core.store.get('task', actor);
    const told = strayAfter(stray, main ? '' : `作業 ${actor}「${t?.title ?? ''}」`);
    const before = this.#strays.get(actor) ?? '';
    if (before.includes(told)) return '';
    this.#strays.set(actor, before === '' ? told : `${before}\n${told}`);
    return strayTell(stray, main);
  }

  /** 書き終わったファイル。Kiroの設定で許可されていて、確認が届かなかったものは断れないので、後からでも伝える */
  landed(actor: string, p: Project, tool: Json): void {
    if (tool['kind'] !== 'edit') return;
    for (const s of this.namesakes(p))
      for (const f of placesIn(p.dir, tool)) {
        const rel = strayFile([f], p.dir, [s]) === undefined ? null : inside(p.dir, f);
        if (rel === null) continue;
        const others = (this.#landed.get(actor) ?? []).filter((x) => x.file !== rel);
        this.#landed.set(actor, [...others, { stray: s, file: rel }]);
      }
  }

  /** 新しい会話には、前の会話で断ったことを、まだ伝えていない */
  forget(actor: string): void {
    this.#strays.delete(actor);
    this.#landed.delete(actor);
  }

  /** 応答が終わった。後でメインセッションに伝える知らせを、1度だけ返す */
  strayed(p: Project, actor: string): string {
    const told = [this.#strays.get(actor) ?? ''];
    const left = Map.groupBy(this.#landed.get(actor) ?? [], (x) => x.stray.place);
    this.forget(actor);
    for (const [place, all] of left) {
      const files = all.map((x) => x.file);
      const more = files.length > SHOWN ? `、ほか${files.length - SHOWN}ファイル` : '';
      this.#core.log(
        p.id,
        'manager',
        'main',
        `次のファイルは、プロジェクトのフォルダの中の同じ名前のフォルダにあり、ワークスペース「${place}」には入っていません: ${files.slice(0, SHOWN).join('、')}${more}`,
        this.#core.store.get('task', actor) === undefined ? {} : { task: actor },
      );
      told.push(...all.slice(0, 1).map((x) => strayLeft(x.stray, files)));
    }
    return told.filter((x) => x !== '').join('\n');
  }

  /** 変えるかもしれない操作の前に、今の内容を残す。依頼ごとに1回だけ取る */
  keepFor(p: Project, job: Job | undefined, tool: Json): { keep: Keep | null; safe: boolean } {
    if (tool['kind'] === 'read' || tool['kind'] === 'search') return { keep: null, safe: true };
    try {
      return { keep: this.#keep(p, job), safe: true };
    } catch (e) {
      // 黙って断らず、元に戻せないことを伝えて、利用者に確認する
      const why = `変更前のバックアップを作成できないため、メインセッションの変更を1つずつ確認します: ${messageOf(e)}`;
      this.#core.log(p.id, 'manager', 'main', why);
      return { keep: null, safe: false };
    }
  }

  /** プロジェクトのフォルダを変えている作業 */
  #works(p: Project): Task[] {
    return this.#core.store.all(
      'task',
      (t) => t.place === homeId(p.id) && t.kind !== 'research' && t.area !== null,
    );
  }
  /** 終わっていない作業がある間は、メインセッションが同じフォルダを変えると、変更が混ざる */
  busy(p: Project): boolean {
    return this.#works(p).some((t) => isOpen(t.state) && t.state !== 'proposed');
  }
  /** 変更前の内容を残した後に、作業も同じフォルダを変えた。続けて使うと、作業の変更まで成果物に見える */
  #shared(p: Project): boolean {
    const { at = '' } = p.own ?? {};
    return this.#works(p).some((t) => t.at >= at);
  }

  #keep(p: Project, job: Job | undefined): Keep {
    const id = job?.id ?? '';
    const old = this.#core.store.get('area', p.own?.area ?? '');
    if (p.own?.job === id && old !== undefined && !old.gone && !this.#shared(p)) {
      if (!p.own.open) this.#core.setProject(p, { own: { ...p.own, open: true } });
      return this.#watched(old);
    }
    this.settle(p);
    const area = this.#parts.areas.ownArea(p, this.skipped({ place: '', dir: p.dir }));
    this.#core.setProject(p, {
      own: { job: id, area: area.id, open: true, at: now() },
    });
    return this.#watched(area);
  }

  /** 応答が終わるまで、コマンドが動いていない時の変更を見分ける */
  #watched(area: Area): Keep {
    const keep = found(this.#parts.areas.keepOf(area), 'バックアップがありません。');
    this.#parts.areas.watch.follow(area.id, keep, area.dir, () => this.skipped(area));
    return keep;
  }

  /** プロジェクトのフォルダの中にあるワークスペース。そこの変更は、作業の側で記録する */
  skipped(a: Pick<Area, 'place' | 'dir'>): string[] {
    if (a.place !== '' && !isHome(a.place)) return [];
    const root = realOr(a.dir);
    return this.fences(a)
      .map((dir) => path.relative(root, dir).replaceAll('\\', '/'))
      .filter((rel) => rel !== '');
  }

  /** 応答が終わって、どの依頼のことかが分かった。書き始めた時の仮の番号を直す */
  belongs(p: Project, from: string, to: string): void {
    if (p.own?.job === from) this.#core.setProject(p, { own: { ...p.own, job: to } });
  }

  /** 編集が終わった後に、書いた内容を覚える */
  wrote(p: Project, tool: Json): void {
    if (tool['kind'] !== 'edit') return;
    const area = this.#core.store.get('area', p.own?.area ?? '');
    const keep = area === undefined || area.gone ? null : this.#parts.areas.keepOf(area);
    for (const f of placesIn(p.dir, tool)) keep?.edited(f);
  }

  /** 応答が終わるか止まった時に、変わったファイルをまとめる。何も変わっていなければ、残した内容も消す */
  settle(p: Project): void {
    const { own } = p;
    if (own?.open !== true) return;
    const area = this.#core.store.get('area', own.area);
    const keep = area === undefined || area.gone ? null : this.#parts.areas.keepOf(area);
    this.#core.setProject(p, { own: { ...own, open: false } });
    if (area === undefined || keep === null || !fs.existsSync(p.dir)) return;
    this.#parts.areas.watch.settle(area.id);
    const all = keep.scan(this.skipped(area));
    // 作業も書いている間は、編集機能で書いたと分かるものだけを、メインセッションの成果物にする
    const files = this.busy(p) ? all.filter((f) => f.origin === 'kiro') : all;
    this.#core.store.put('area', Object.assign(area, { bytes: keep.bytes }));
    const old = this.#core.store.all('task', (t) => t.own === true && t.area === area.id)[0];
    if (old === undefined && files.length === 0) {
      this.#parts.areas.discard(area);
      this.#core.setProject(p, { own: null });
      return;
    }
    if (old !== undefined && same(old.check?.files ?? [], files)) return;
    const check = { ...NO_CHECK, files, notes: this.#notes(keep, files), at: now() };
    const t = old ?? this.#record(p, own.job, area.id);
    this.#core.setTask(t, { check });
    const names = files.filter((f) => !f.undone).map((f) => f.file);
    const more = names.length > SHOWN ? `、ほか${names.length - SHOWN}ファイル` : '';
    this.#core.log(
      p.id,
      'manager',
      'main',
      `プロジェクトのフォルダのファイルを変更しました: ${names.slice(0, SHOWN).join('、')}${more}`,
      { task: t.id },
    );
  }

  #notes(keep: Keep, files: readonly ChangedFile[]): string[] {
    const notes: string[] = [];
    if (files.some((f) => f.origin === 'unknown' && !f.undone))
      notes.push(
        '編集機能以外による変更があります。コマンド、あなた、またはほかのプログラムが変更した可能性があります。',
      );
    if (files.some((f) => f.origin === 'outside' && !f.undone)) notes.push(`一部は、${OUTSIDE}`);
    if (keep.mode === 'edits')
      notes.push('大きいフォルダのため、コマンドによる変更は一覧に表示されません。');
    if (keep.lost.length > 0)
      notes.push(`元に戻せないファイルがあります: ${keep.lost.slice(0, SHOWN).join('、')}`);
    return notes;
  }

  #record(p: Project, job: string, area: string): Task {
    const title = p.jobs?.find((j) => j.id === job)?.title ?? 'メインセッションの成果物';
    const t = this.#parts.starts.newTask(p, {
      place: null,
      look: null,
      kind: 'work',
      title,
      goal: '',
      done: '',
      after: null,
      own: true,
      ...(job === '' ? {} : { job }),
    });
    this.#core.setTask(t, { state: 'done', area, begun: true });
    return t;
  }

  /** 会話を始め直す時に伝える、この依頼で変えたファイル */
  outline(p: Project): string {
    const t = this.#core.store.all('task', (x) => x.own === true && x.area === p.own?.area)[0];
    const names = (t?.check?.files ?? []).filter((f) => !f.undone).map((f) => f.file);
    if (names.length === 0) return '';
    return `あなたがプロジェクトのフォルダで変えたファイル: ${names.slice(0, 40).join('、')}`;
  }

  /** 前回、応答の途中で終わったもの */
  recover(): void {
    for (const p of this.#core.store.all('project')) this.settle(p);
  }
}
