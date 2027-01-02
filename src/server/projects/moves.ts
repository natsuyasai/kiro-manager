// 利用者がアプリの外で動かしたフォルダへの、記録の付け直し。
// 直すのは記録と、作業用コピーのGitのつながりだけ。フォルダを動かしたり、写したり、消したりはしない。
import fs from 'node:fs';
import path from 'node:path';
import { homeId } from '../../shared/places.ts';
import { isGoing } from '../../shared/plan.ts';
import { isLive } from '../../shared/states.ts';
import type {
  Area,
  FolderItem,
  Look,
  MoveLook,
  MoveMatch,
  Ops,
  Place,
  Project,
  Rule,
  Task,
} from '../../shared/types.ts';
import { TRUST, trustOf } from '../../shared/trust.ts';
import * as Git from '../changes/git.ts';
import type { Core } from '../common/core.ts';
import { Bad, MISSING, must, NO_FOLDER } from '../common/errors.ts';
import { foldPath } from '../common/proc.ts';
import { mainId } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import {
  badPath,
  hasToolFolder,
  toolNotes,
  lookGit,
  pathNotes,
  plainPath,
  projectRefusal,
  realDir,
  within,
} from './place.ts';

/** 記録にあるファイルを、いくつまで探すか */
const MAX_FILES = 500;
const NOT_SAME =
  '作業用コピーの元のリポジトリではありません。作業用コピーのブランチとコミットのあるリポジトリを指定してください。';
const RELINKED = 'フォルダを付け直しました。再開すると、続きから進みます';

/** 新しい場所に付いていくワークスペース */
interface Carry {
  place: Place;
  dir: string;
  git: Place['git'];
  /** つなぎ直す作業用コピー */
  copies: Area[];
}

/** 付け直すと、どうなるか。まだ何も変えていない */
interface Course {
  p: Project;
  /** ワークスペースだけを付け直す時の、その記録 */
  only: Place | null;
  from: string;
  dir: string;
  look: Look | null;
  carries: Carry[];
  stays: MoveLook['stays'];
  match: MoveMatch;
  seen: number;
  all: number;
}

const movedTo =
  (from: string, dir: string) =>
  (at: string): string =>
    within(from, at) ? path.join(dir, path.relative(from, at)) : at;

const plain = (s: string): string => foldPath(s.replaceAll('\\', '/'));
/** ルールに、このフォルダのパスが書いてあるか。区切りの書き方は問わない */
const names = (rule: Rule, dir: string): boolean => {
  return [...rule.match, ...rule.exclude].some((x) => {
    const at = plain(x).indexOf(plain(dir));
    return at !== -1 && /^$|[/*\s"']/.test(plain(x).charAt(at + dir.length));
  });
};

const item = ({ place, dir }: Carry): FolderItem => ({ name: place.name, dir });

/** 付け直しか、名前の変更の途中 */
export const HELD =
  'フォルダを付け直しているか、名前を変更しています。少し待ってから、もう一度試してください。';

export class Moves {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** このアプリがフォルダの名前を変えた後。中のものは、すべて付いていく */
  async follow(p: Project, dir: string): Promise<void> {
    const from = p.dir;
    await this.#follow(p, dir);
    // 利用者がアプリの中で変えたので、許可はそのまま使う。元のパスを書いたルールだけは、効かなくなる
    const old = this.#oldRules(p, from);
    if (old !== '') this.#core.log(p.id, 'manager', 'main', `フォルダ名を変更しました。${old}`);
  }

  /**
   * 起動した時に、既定のフォルダごと動かしたプロジェクトを見つけた。名前で見つけただけなので、
   * 利用者が付け直した時と同じに、前の場所のための許可は引き継がない
   */
  async found(p: Project, dir: string): Promise<void> {
    const from = p.dir;
    const back = [
      ...(p.autoKeep === true && p.autoLast === true ? ['自動承認はオフ'] : []),
      ...(trustOf(p) === 'all' ? [`任せ方は「${TRUST.plan}」`] : []),
    ];
    const carries = await this.#follow(p, dir);
    const moving = new Set(carries.map((c) => c.place.id));
    const tasks = this.#core.store.all(
      'task',
      (t) => t.project === p.id || moving.has(t.place ?? ''),
    );
    this.#forgetTasks(tasks);
    this.#forgetProject(p);
    const more = back.length === 0 ? '' : `${back.join('、')}に戻しました。`;
    this.#tell({ p, only: null, from, dir, carries }, more);
  }

  async #follow(p: Project, dir: string): Promise<Carry[]> {
    const from = p.dir;
    const to = movedTo(from, dir);
    const carries = this.#inside(from).map((place) => ({
      place,
      dir: to(place.dir),
      git: place.git === null ? null : { ...place.git, top: to(place.git.top) },
      copies: this.#copiesOf(place),
    }));
    this.#write(p, from, dir, carries);
    this.#core.setProject(p, { dir });
    // 作業用コピーは別の場所に残っているので、元のリポジトリとのつながりだけを直す
    for (const { git, copies } of carries) {
      if (git !== null && copies.length > 0)
        await Git.repairWorktrees(
          git.top,
          copies.map((a) => a.dir),
        );
    }
    return carries;
  }

  /** 前の場所で「次から確認しない」にしたコマンドと、フォルダがなくて止まった理由を片付ける */
  #forgetTasks(tasks: readonly Task[]): void {
    for (const t of tasks) {
      const stuck = t.state === 'stopped' && t.why.startsWith(MISSING);
      if (t.remember.length > 0 || stuck)
        this.#core.setTask(t, { remember: [], ...(stuck ? { why: RELINKED } : {}) });
    }
  }

  /** 前のプロジェクトのフォルダのために出した許可を、引き継がない。利用者が付け直した時も、起動した時に見つけた時も同じ */
  #forgetProject(p: Project): void {
    const stuck = p.main === 'stopped' && p.mainWhy.startsWith(NO_FOLDER);
    this.#parts.permits.autoOn.delete(p.id);
    this.#core.setProject(p, {
      skipPlan: false,
      ...(p.namesakes === undefined ? {} : { namesakes: [] }),
      ...(p.autoLast === undefined ? {} : { autoLast: false }),
    });
    // 止まった時刻は変えない。会話の中のカードの場所が動く
    if (stuck) this.#core.setProject(p, { mainWhy: RELINKED });
  }

  /** 元のパスを書いた許可のルールがあることの知らせ。なければ空 */
  #oldRules(p: Project, from: string): string {
    const all = [...this.#parts.book.setOf(p.id).rules, ...this.#parts.book.setOf(null).rules];
    const old = all.filter((r) => names(r, from));
    return old.length === 0
      ? ''
      : `元のパスを書いた許可のルールが${old.length}件あります。書き換えないので、移動先には効きません。必要なら、「許可のルール」で直してください。`;
  }

  /** このフォルダの中を、ワークスペースに使っているプロジェクト */
  owners(dir: string): string[] {
    return this.#inside(dir).map((x) => x.project);
  }

  #inside(from: string): Place[] {
    return this.#core.store.all('place', (x) => within(from, x.dir));
  }

  #copiesOf(place: Place): Area[] {
    return this.#core.store.all(
      'area',
      (a) => a.place === place.id && a.mode === 'worktree' && !a.gone && fs.existsSync(a.dir),
    );
  }

  /** 選んだ場所。なければ作らずに断る */
  #target(asked: string, from: string): string {
    const plain = plainPath(asked);
    const bad = badPath(plain);
    if (bad !== null) throw new Bad(bad, 'dir');
    const dir = realDir(path.resolve(plain));
    must(
      dir !== null,
      'フォルダが見つかりません。移動した先の、今あるフォルダを指定してください。',
      'dir',
    );
    must(
      foldPath(dir) !== foldPath(from),
      '今と同じフォルダです。移動した先のフォルダを指定してください。',
      'dir',
    );
    return dir;
  }

  async #course({ project, place, dir: asked }: Ops['lookMove']): Promise<Course> {
    const p = this.#core.projectOf(project);
    const only = place === null ? null : this.#core.placeOf(place);
    must(only === null || only.project === p.id, 'ワークスペースを選び直してください。');
    must(
      only === null || foldPath(only.dir) !== foldPath(p.dir),
      'プロジェクトのフォルダと同じです。プロジェクトのフォルダを付け直すと、一緒に直ります。',
    );
    const from = only?.dir ?? p.dir;
    const dir = this.#target(asked, from);
    const look = only === null ? null : await this.#lookPlace(p, only, dir);
    if (only === null) {
      const { places, projects } = this.#parts;
      const why = projectRefusal(dir, places.grounds(projects.others(p.id)));
      if (why !== null) throw new Bad(why, 'dir');
    }
    const course: Course = {
      p,
      only,
      from,
      dir,
      look,
      carries: [],
      stays: [],
      match: 'unknown',
      seen: 0,
      all: 0,
    };
    const count = (ok: boolean): void => {
      course.all += 1;
      if (ok) course.seen += 1;
    };
    for (const x of this.#inside(from)) {
      const r = await this.#carry(x, movedTo(from, dir)(x.dir));
      const top = x.id === only?.id;
      if (typeof r === 'string') {
        if (top) throw new Bad(r, 'dir');
        course.stays.push({ name: x.name, dir: x.dir, why: r });
      } else {
        course.carries.push(r);
        for (const _ of r.copies) count(true);
      }
      if (!top) count(typeof r !== 'string' && fs.existsSync(r.dir));
    }
    for (const a of this.#plainAreas(only === null ? p : null, from, course.carries)) {
      const to = movedTo(from, dir)(a.dir);
      for (const file of this.#filesOf(a)) count(fs.existsSync(path.join(to, file)));
    }
    if (course.all > 0) course.match = course.seen > 0 ? 'same' : 'differs';
    return course;
  }

  async #lookPlace(p: Project, only: Place, dir: string): Promise<Look> {
    const look = await this.#parts.places.lookAt(p, dir);
    if (typeof look === 'string') throw new Bad(look, 'dir');
    const twin = this.#core
      .placesOf(p.id)
      .find((x) => x.id !== only.id && foldPath(x.dir) === foldPath(look.dir));
    must(
      twin === undefined,
      `ワークスペース「${twin?.name ?? ''}」が使っているフォルダです。別のフォルダを指定してください。`,
      'dir',
    );
    must(
      foldPath(look.dir) !== foldPath(p.dir),
      'プロジェクトのフォルダです。別のフォルダを指定してください。',
      'dir',
    );
    return look;
  }

  /** 付いていけるなら、その後の記録。付いていけなければ、その理由 */
  async #carry(place: Place, dir: string): Promise<Carry | string> {
    const copies = this.#copiesOf(place);
    if (realDir(dir) === null) {
      if (fs.existsSync(place.dir)) return '移動先に、このフォルダがありません。';
      if (copies.length > 0) return '移動先に、作業用コピーの元のリポジトリがありません。';
      // どちらにもない。プロジェクトと一緒に動かした後で、消したか、さらに動かした
      return { place, dir, git: place.git, copies: [] };
    }
    // Gitのないワークスペースとして許可したものは、後からリポジトリになっても、そのまま使う
    if (place.git === null) return { place, dir, git: null, copies: [] };
    const { git, no } = await lookGit(dir);
    if (no !== undefined) return no;
    if (git === null) return copies.length > 0 ? NOT_SAME : { place, dir, git: null, copies: [] };
    for (const a of copies) {
      const head = await Git.headOf(a.dir);
      const needs = [a.base, `refs/heads/${a.branch}`, ...(head === null ? [] : [head])];
      const has = await Promise.all(needs.map(async (rev) => await Git.hasCommit(git.top, rev)));
      if (has.includes(false)) return NOT_SAME;
    }
    const keeps = await Git.hasBranch(git.top, place.git.base);
    return { place, dir, git: keeps ? { ...git, base: place.git.base } : git, copies };
  }

  /** 付け直すフォルダを直接変えた記録。作業用コピーの分は入らない。pは、プロジェクトのフォルダを付け直す時だけ */
  #plainAreas(p: Project | null, from: string, carries: readonly Carry[]): Area[] {
    const moving = new Set(carries.map((c) => c.place.id));
    const mine = (a: Area): boolean =>
      a.project === p?.id && (a.place === '' || a.place === homeId(p.id));
    return this.#core.store.all(
      'area',
      (a) => a.mode !== 'worktree' && (moving.has(a.place) || mine(a)) && within(from, a.dir),
    );
  }

  #filesOf(a: Area): string[] {
    if (a.gone) return [];
    try {
      return (this.#parts.areas.keepOf(a)?.known() ?? []).slice(0, MAX_FILES);
    } catch {
      return [];
    }
  }

  /** 付け直すフォルダで進める作業。ほかのプロジェクトの作業も入る */
  #tasks({ p, only, carries }: Course): Task[] {
    const moving = new Set(carries.map((c) => c.place.id));
    return this.#core.store.all(
      'task',
      (t) => (only === null && t.project === p.id) || moving.has(t.place ?? ''),
    );
  }

  /** 付け直す前に、何が付いていき、何が変わるかを伝える */
  async lookMove(o: Ops['lookMove']): Promise<MoveLook> {
    const c = await this.#course(o);
    return {
      from: c.from,
      dir: c.dir,
      match: c.match,
      notes: this.#notes(c, o.dir),
      along: c.carries
        .filter((x) => x.place.id !== c.only?.id)
        .map((x) => ({ ...item(x), found: realDir(x.dir) !== null })),
      stays: c.stays,
    };
  }

  #notes(c: Course, asked: string): string[] {
    const { p, only, from, dir, look, match, seen, all } = c;
    const notes = [
      {
        same: `前と同じフォルダです。記録と比べた${all}件のうち、${seen}件が見つかりました。`,
        differs:
          '記録にあるファイルやワークスペースが、1つも見つかりません。別のフォルダかもしれません。',
        unknown:
          '比べられる記録がないため、前と同じフォルダかどうかは確かめられません。パスを確認してください。',
      }[match],
    ];
    if (fs.existsSync(from))
      notes.push(
        `元のフォルダもまだあります（${from}）。付け直した後は、移動先だけを使います。元のフォルダは変わりません。`,
      );
    if (only?.git && c.carries.some((x) => x.place.id === only.id && x.git === null))
      notes.push(
        'Gitのリポジトリではなくなっているため、これからは、このフォルダを直接変更します。',
      );
    const kiro = hasToolFolder(dir) ? toolNotes(dir) : [];
    notes.push(...(look?.notes ?? [...pathNotes(plainPath(asked), dir), ...kiro]));
    return [...notes, ...this.#permitNotes(c), ...this.#planNotes(p, only)];
  }

  /** 許可のうち、引き継がないものと、そのまま使うもの */
  #permitNotes(c: Course): string[] {
    const { p, only, from } = c;
    const notes: string[] = [];
    const auto = this.#parts.permits.autoOn.has(p.id);
    const back = [
      ...(auto ? ['自動承認はオフ'] : []),
      ...(trustOf(p) === 'all' ? [`任せ方は「${TRUST.plan}」`] : []),
    ];
    if (only === null && back.length > 0)
      notes.push(
        `${back.join('、')}に戻します。移動先でも使う時は、付け直した後に変えてください。`,
      );
    if (only !== null && auto) notes.push('このプロジェクトの自動承認は、オンのままです。');
    if (this.#tasks(c).some((t) => t.remember.length > 0))
      notes.push('「次から確認しない」にしたコマンドは、もう一度確認します。');
    const own = this.#parts.book.setOf(p.id).rules;
    const allows = own.filter((r) => r.effect === 'allow').length;
    if (only === null && allows > 0)
      notes.push(
        `このプロジェクトだけの許可のルール（「許可」が${allows}件）は、移動先でも使います。`,
      );
    const old = [...own, ...this.#parts.book.setOf(null).rules].filter((r) => names(r, from));
    if (old.length > 0)
      notes.push(
        `元のパスを書いた許可のルールが${old.length}件あります。書き換えないので、移動先には効きません。必要なら、付け直した後に「許可のルール」で直してください。`,
      );
    return notes;
  }

  #planNotes(p: Project, only: Place | null): string[] {
    if (only !== null || !this.#parts.plans.all(p.id).some(isGoing)) return [];
    return ['進行中の計画は一時停止にします。会話のカードの「依頼を再開」で進みます。'];
  }

  #mustRest(c: Course): void {
    const busy = this.#tasks(c).some((t) => isLive(t.state) || t.checking);
    must(
      !busy && (c.only !== null || c.p.main !== 'running'),
      'このフォルダを使う、実行中の作業があります。停止してから、付け直してください。',
    );
    // 開いているターミナルは、元のフォルダで動き続ける。名前だけが新しい場所のものに見えてしまう
    const { terms } = this.#parts;
    must(
      ![...terms.views, ...terms.ending].some((t) => within(c.from, t.dir)),
      'このフォルダの中で、ターミナルを開いています。閉じてから、付け直してください。',
    );
  }

  async relink({ sure, ...o }: Ops['relink']): Promise<void> {
    const c = await this.#course(o);
    must(
      c.match !== 'differs' || sure,
      '別のフォルダかもしれません。内容を確認して、チェックを入れてください。',
      'sure',
    );
    this.#mustRest(c);
    const tasks = this.#tasks(c);
    const held = [...new Set([c.p.id, ...tasks.map((t) => t.project)])];
    must(!held.some((id) => this.#core.isHeld(id)), HELD);
    for (const id of held) this.#core.moving.add(id);
    try {
      const { actors } = this.#parts;
      await Promise.all(tasks.map(async (t) => await actors.stopActor(t.id)));
      if (c.only === null) await actors.stopActor(mainId(c.p.id));
      // 先につなぎ直す。できなければ、記録は変えない
      for (const { git, copies, place } of c.carries) {
        if (git === null || copies.length === 0) continue;
        const ok = await Git.repairWorktrees(
          git.top,
          copies.map((a) => a.dir),
        );
        must(
          ok,
          `ワークスペース「${place.name}」の作業用コピーを、移動先のリポジトリにつなげませんでした。`,
        );
      }
      this.#settle(c, tasks);
    } finally {
      for (const id of held) this.#core.moving.delete(id);
      this.#core.touch();
    }
  }

  /** 前の場所のための許可と予定を片付けてから、記録を直す */
  #settle(c: Course, tasks: readonly Task[]): void {
    const { p, only, from, dir, carries } = c;
    if (only === null) {
      this.#parts.plans.halt(p.id, RELINKED);
      for (const t of this.#parts.queue.loose(p.id)) {
        this.#parts.queue.rest(t, RELINKED);
        this.#core.waitsForUser(t);
      }
    }
    this.#forgetTasks(tasks);
    this.#write(only === null ? p : null, from, dir, carries);
    if (only === null) {
      this.#forgetProject(p);
      // 利用者が選んだ場所なので、既定のフォルダと一緒に探したり、アプリが作ったものとして消したりしない
      this.#core.setProject(p, { dir, free: true, made: false });
    }
    this.#tell(c);
  }

  /** 中を指していた記録を、そろえて直す。pは、プロジェクトのフォルダを付け直す時だけ */
  #write(p: Project | null, from: string, dir: string, carries: readonly Carry[]): void {
    const { store } = this.#core;
    const to = movedTo(from, dir);
    const areas = this.#plainAreas(p, from, carries);
    for (const { place, dir: at, git } of carries) store.put('place', { ...place, dir: at, git });
    for (const a of areas) {
      this.#parts.areas.keeps.delete(a.id);
      store.put('area', { ...a, dir: to(a.dir), cwd: to(a.cwd) });
    }
    // まだ許可していない場所も、中にあれば付いていく。元の場所だけにあれば、そのまま
    const seen = (look: Look): Look => ({
      ...look,
      dir: to(look.dir),
      git: look.git === null ? null : { ...look.git, top: to(look.git.top) },
    });
    const inside = (look: Look | null): look is Look =>
      look !== null &&
      within(from, look.dir) &&
      (fs.existsSync(to(look.dir)) || !fs.existsSync(look.dir));
    for (const t of store.all('task', (x) => inside(x.look)))
      if (t.look !== null) this.#core.setTask(t, { look: seen(t.look) });
    for (const plan of store.all('plan', (x) => x.steps.some((s) => inside(s.look)))) {
      const steps = plan.steps.map((s) => (inside(s.look) ? { ...s, look: seen(s.look) } : s));
      this.#parts.plans.set(plan, { steps });
    }
  }

  /** 続いている会話に、場所が変わったことを伝える。始まる前なら、初めに渡す文に入る。moreは、会話だけに足す文 */
  #tell(
    { p, only, from, dir, carries }: Pick<Course, 'p' | 'only' | 'from' | 'dir' | 'carries'>,
    more = '',
  ): void {
    const what =
      only === null ? 'プロジェクトのフォルダ' : `ワークスペース「${only.name}」のフォルダ`;
    const now = carries
      .filter((c) => c.place.project === p.id && c.place.id !== only?.id)
      .map((c) => `\n- ${c.place.name}: ${c.dir}`);
    const text = `利用者が、${what}を ${from} から ${dir} に移しました。これからは、移動先だけを使ってください。前のパスは、もう使えません。${now.length === 0 ? '' : `\n一緒に移ったワークスペース:${now.join('')}`}`;
    const shown = `${what}を付け直しました: ${from} → ${dir}${more === '' ? '' : `。${more}`}`;
    if (p.started) this.#parts.main.inform(p.id, text, shown, true);
    else this.#core.log(p.id, 'manager', 'main', shown);
    const guests = Map.groupBy(
      carries.filter((c) => c.place.project !== p.id),
      (c) => c.place.project,
    );
    for (const [id, theirs] of guests)
      for (const { place, dir: at } of theirs)
        this.#core.log(
          id,
          'manager',
          'main',
          `ワークスペース「${place.name}」のフォルダを付け直しました: ${place.dir} → ${at}`,
        );
  }
}
