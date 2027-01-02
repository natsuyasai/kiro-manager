// 作業の提案と開始。同じフォルダを同時に変えないことも、ここで守る。
import { jobTitle } from '../../shared/names.ts';
import { isLive, isOpen, ROUNDS } from '../../shared/states.ts';
import type { Agreement, Job, Ops, Project, Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { found, must } from '../common/errors.ts';
import { now } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import { foldDir, within } from '../projects/place.ts';

const mergesWith = (t: Task): string => `続きの作業「${t.title}」と一緒にマージします`;

/** 段に分けるか、できるまで繰り返すか。繰り返す時は、始める操作が、そのまま承認になる */
function wayOf({
  flow,
  rounds,
}: {
  flow?: boolean;
  rounds?: number;
}): Pick<Task, 'flow' | 'rounds'> {
  if (rounds !== undefined) {
    must(
      ROUNDS.some((r) => r === rounds),
      '繰り返しの上限を選び直してください。',
    );
    return { rounds, flow: { approved: true, run: null } };
  }
  return flow === true ? { flow: { approved: false, run: null } } : {};
}

export class Starts {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  newTask(
    p: Project,
    o: Pick<Task, 'place' | 'look' | 'kind' | 'title' | 'goal' | 'done' | 'after'> &
      Pick<Partial<Task>, 'job' | 'direct' | 'own' | 'plan' | 'led' | 'flow' | 'rounds'>,
  ): Task {
    const at = now();
    const task = this.#core.store.put('task', {
      id: `t${this.#core.store.next('task')}`,
      project: p.id,
      ...o,
      state: 'proposed',
      why: '',
      remember: [],
      agreed: null,
      proposal: null,
      report: null,
      result: '',
      check: null,
      checking: false,
      prep: null,
      warn: '',
      begun: false,
      merged: '',
      halt: null,
      area: null,
      since: at,
      at,
    });
    this.#core.touch();
    return task;
  }

  /** 利用者が、メインセッションを通さずに作業を始める。決まりは、メインセッションの提案を許可した時と同じ */
  async newSession(o: Ops['newSession']): Promise<{ id: string }> {
    const p = this.#core.projectOf(o.project);
    const goal = o.goal.trim();
    must(goal !== '', '作業の内容を入力してください。', 'goal');
    const way = wayOf(o);
    let place = o.place === null ? null : this.#core.placeOf(o.place);
    must(place === null || place.project === p.id, 'ワークスペースを選び直してください。', 'place');
    if (place === null) {
      const { dir, ...input } = found(o.folder, 'ワークスペースを選んでください。');
      // 前の送信で追加だけ済んでいれば、それを使う
      place =
        this.#core.placesOf(p.id).find((x) => foldDir(x.dir) === foldDir(dir)) ??
        (await this.#parts.places.allowPlace(p.id, dir, input));
    }
    const title = jobTitle(goal);
    const job: Job = { id: `k${this.#core.store.next('job')}`, title, direct: true };
    this.#core.setProject(p, { jobs: [...(p.jobs ?? []), job] });
    const done = o.done.trim() === '' ? '作業の内容が、すべて終わっていること' : o.done.trim();
    const t = this.newTask(p, {
      place: place.id,
      kind: o.kind,
      look: null,
      title,
      goal,
      done,
      after: null,
      job: job.id,
      direct: true,
      ...way,
    });
    this.#parts.main.inform(
      p.id,
      `利用者が、あなたを通さずに、作業 ${t.id}（${place.name}「${title}」）を用意しました。すること: ${goal}\n同じ作業を重ねて提案しないでください。`,
      `セッション「${title}」を追加しました。`,
      true,
      { task: t.id },
    );
    this.#start(t);
    return { id: t.id };
  }

  async approveStart(o: Ops['approveStart']): Promise<void> {
    const { id, title, goal, done, place } = o;
    const t = this.#core.taskOf(id);
    must(t.state === 'proposed', 'この作業は、もう開始しています。');
    must(title.trim() !== '', '作業名を入力してください。', 'title');
    must(goal.trim() !== '', '作業の内容を入力してください。', 'goal');
    must(done.trim() !== '', '完了の条件を入力してください。', 'done');
    const way = wayOf(o);
    let where = t.place;
    if (where === null) {
      const seen = found(
        t.look,
        'フォルダの情報がありません。この作業を中止し、もう一度依頼してください。',
      );
      // 同じ場所の別の案を先に許可していれば、それを使う
      const known = this.#core
        .placesOf(t.project)
        .find((p) => foldDir(p.dir) === foldDir(seen.dir));
      where =
        known?.id ??
        (
          await this.#parts.places.allowPlace(
            t.project,
            seen.dir,
            found(place, 'ワークスペースの設定を入力してください。'),
          )
        ).id;
      this.#core.setTask(t, { place: where, look: null });
    }
    // 場所を調べる間に、同じ案が2回押されたかもしれない
    must(this.#core.taskOf(id).state === 'proposed', 'この作業は、もう開始しています。');
    const { since } = t;
    // 共通仕様は、決める内容だけを1つの会話で書く
    delete t.flow;
    delete t.rounds;
    if (t.kind !== 'agree') Object.assign(t, way);
    this.#parts.plans.adopt(t, where);
    this.#start(t, { title: title.trim(), goal: goal.trim(), done: done.trim() });
    this.#core.chose(t, since, 'の開始を許可しました。');
  }

  /** 使うフォルダと共通仕様を決める。始めるのは、順番が来てから */
  ready(t: Task): void {
    const agreement = this.#parts.jobs.agreement(t.project, t.job);
    const old = this.#core.store.get('task', t.after ?? '');
    const area = this.#continued(t, t.place ?? '', agreement);
    const agreed = t.kind === 'agree' ? null : (agreement?.id ?? null);
    this.#core.setTask(t, { area, agreed });
    // マージ待ちの作業の続きなら、変更は続きのブランチに入る。マージは1回で済む
    if (area !== null && old?.state === 'ready' && old.area === area)
      this.#core.setTask(old, {
        state: 'done',
        merged: mergesWith(t),
      });
  }

  /** 利用者が始めた作業。いっぱいなら、順番を待つ */
  #start(t: Task, change: Partial<Task> = {}): void {
    // 利用者が直した題名を先に入れる。前の作業に残す「一緒にマージします」の文は、中止した時に、この題名と比べる
    this.#core.setTask(t, change);
    this.ready(t);
    this.#parts.queue.add(t, '');
  }

  /** 終わった作業の続きなら、そのフォルダを使う。共通仕様をした場所では、共通仕様の続きにする */
  #continued(t: Task, place: string, agreement: Agreement | null): string | null {
    if (t.kind !== 'work' || this.#core.placeOf(place).git === null) return null;
    const from = t.after ?? (agreement?.place === place ? agreement.task : null);
    const old = from === null ? undefined : this.#core.store.get('task', from);
    const area = this.#core.store.get('area', old?.area ?? '');
    const usable =
      area !== undefined && !area.gone && area.mode === 'worktree' && area.place === place;
    // まだ渡していない指示が残っていれば、終わっていない
    if (old?.next !== undefined) return null;
    const over = old?.state === 'done' || (old?.state === 'ready' && old.led === true);
    if (!usable || !over) return null;
    const shared = this.#core.store.all(
      'task',
      (x) =>
        x.area === area.id &&
        x.id !== t.id &&
        x.id !== old.id &&
        (isOpen(x.state) || x.state === 'queued'),
    );
    return shared.length === 0 ? area.id : null;
  }

  dropTask({ id }: Ops['dropTask']): void {
    const t = this.#core.taskOf(id);
    must(!isLive(t.state) && !t.checking, '実行中の作業は中止できません。先に停止してください。');
    must(t.state !== 'done', 'この作業は、もう完了しています。');
    // 2回押しても、記録とメインセッションへの知らせを重ねない
    must(t.state !== 'dropped', 'この作業は、もう中止しています。');
    const area = this.#core.store.get('area', t.area ?? '');
    const what =
      t.state === 'proposed'
        ? '開始せずに中止しました'
        : area === undefined || area.mode === 'read'
          ? '中止しました'
          : area.mode === 'worktree'
            ? '中止しました。変更は、作業用コピーとブランチに残っています'
            : '中止しました。変更は、元のフォルダに残っています';
    const { since } = t;
    this.drop(t);
    this.#parts.main.report(
      t,
      `利用者が作業 ${id}「${t.title}」を${what}。`,
      `作業「${t.title}」を${what}。`,
      {
        asked: since,
      },
    );
  }

  /** 作業を終わらせる。マージ待ちを引き継いでいたら、前の作業に戻す */
  drop(t: Task): void {
    this.#core.setTask(t, { state: 'dropped', proposal: null, checking: false, next: undefined });
    void this.#parts.actors.stopActor(t.id);
    const old = this.#core.store.get('task', t.after ?? '');
    if (old?.state !== 'done' || old.area !== t.area || old.merged !== mergesWith(t)) return;
    this.#core.setTask(old, { state: t.begun ? 'check' : 'ready', merged: '', led: false });
    // 同じ作業用コピーに変更が足されているかもしれない。今の中身を見せ直す
    if (t.begun) void this.#parts.checks.inspect(old, this.#core.areaOf(old), 0);
    this.#core.waitsForUser(old);
  }

  slot(): void {
    const { max } = this.#core.settings();
    const live = this.#core.store.all('task', (t) => isLive(t.state)).length;
    must(
      live < max,
      `同時に実行できる作業は${max}つまでです。ほかの作業が終わると、自動で始まります。数は、アプリ設定の「ツールとモデル」で変えられます。`,
    );
  }

  /** Gitのない場所では、重なる場所の変更を1つずつにする。先に終わるのを待つ相手 */
  rivals(t: Pick<Task, 'id' | 'place' | 'kind'>): Task[] {
    const place = this.#core.findPlace(t.place);
    if (place === undefined || t.kind === 'research' || place.git !== null) return [];
    return (
      this.#core.store
        .all('task', (x) => x.id !== t.id && x.kind !== 'research' && isOpen(x.state))
        // 始まる前に止めた作業は、まだ何も変えていない
        .filter((x) => x.begun || isLive(x.state))
        .filter((x) => {
          const other = this.#core.findPlace(x.place);
          if (other === undefined || other.git !== null) return false;
          return within(other.dir, place.dir) || within(place.dir, other.dir);
        })
    );
  }

  mustBeAlone(t: Pick<Task, 'id' | 'place' | 'kind'>): void {
    this.#core.placeOf(t.place);
    const [rival] = this.rivals(t);
    must(
      rival === undefined,
      `同じフォルダを変更する作業は、Gitがないと1つずつ進めます。先に「${rival?.title ?? ''}」を完了か中止にすると、自動で始まります。`,
    );
  }
}
