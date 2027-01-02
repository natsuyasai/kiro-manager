// 終わったと報告された作業の検査と、承認。
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { FLOW_LABEL, isLive, isOpen, stateAfterCheck } from '../../shared/states.ts';
import type {
  Area,
  ChangedFile,
  Check,
  OpResults,
  Ops,
  Task,
  TaskState,
} from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { found, messageOf, missingFolder, must } from '../common/errors.ts';
import { afterCheck } from '../agents/lead-prompts.ts';
import { killTree } from '../common/proc.ts';
import { cut, Tail } from '../common/text.ts';
import { MAX_SHOWN, now } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import * as Git from './git.ts';

const TEST_MS = Number(process.env['KM_TEST_MS'] ?? 15 * 60_000);

const MAX_OUTPUT = 4_000_000;
/** メインセッションに見せる、共通仕様のファイルの数と長さ */
const MAX_AGREED = 10;
const MAX_DIFF = 8000;

/** 検査が最後まで終わっていない。メインセッションは受け入れられない */
const UNDONE = '検査が終わっていません。';
export const unchecked = (t: Pick<Task, 'check'>): boolean =>
  t.check === null || t.check.bar?.why === UNDONE;

export const noCheck = (note: string): Check => ({
  test: null,
  files: [],
  log: [],
  head: '',
  dirty: [],
  notes: [note],
  bar: { by: 'fix', why: UNDONE },
  at: now(),
});

interface CommandResult {
  ok: boolean;
  out: string;
  ms: number;
}

/** 途中で止まっている状態。確認しても、この状態のままにする */
const PAUSED: ReadonlySet<TaskState> = new Set([
  'plan',
  'question',
  'blocked',
  'unread',
  'stopped',
]);

/** 検査の結果を1行で */
function checkLine(c: Check): string {
  const test = c.test === null ? '' : `、テスト${c.test.ok ? '合格' : '不合格'}`;
  const notes = c.notes.length > 0 ? `。${c.notes.join('')}` : '';
  return `変更${c.files.length}ファイル、コミット${c.log.length}件${test}${notes}`;
}

function checkMessage(t: Task, place: string, c: Check): string {
  const failed =
    c.test === null || c.test.ok ? '' : `\nテストの出力の終わり:\n${c.test.out.slice(-1500)}`;
  const wait =
    t.led === true
      ? afterCheck(
          t.state === 'ready'
            ? 'マージ待ちです。マージは利用者が行います。することはありません。'
            : (c.bar?.why ?? null),
        )
      : t.kind === 'agree'
        ? '\nこの共通仕様は、利用者が承認するまで待ってください。'
        : '';
  return `作業 ${t.id}（${place}「${t.title}」）が終わったと報告しました: ${t.report?.summary ?? ''}
管理アプリの検査: ${checkLine(c)}${failed}${wait}`;
}

const mergeLine = (base: string, inBase: boolean): string =>
  inBase
    ? `${base} にマージされています`
    : `${base} に、このコミットは見つかりません（スカッシュマージなら正常です）`;

const fix = (why: string): Pick<Check, 'bar'> => ({ bar: { by: 'fix', why } });

/** 作業の間に、コマンドも編集機能も動いていない時に変わったファイルの注意 */
export const OUTSIDE =
  'コマンドが動いていない間に変わりました。あなたか、ほかのプログラムが変更した可能性があります。元に戻す前に確認します。';

export class Checks {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly commands = new Map<string, ChildProcess>();
  /** 作業ごとの、今の検査。止めた検査が後から結果を出しても、使わない */
  readonly #runs = new Map<string, object>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 「完了」と書かれても完了にはしない。差分とテストをこのアプリが自分で調べる */
  async inspect(t: Task, w: Area, open: number): Promise<void> {
    // 止まっている作業なら、今の変更を見るだけで状態は変えない
    const paused = PAUSED.has(t.state);
    const run = {};
    this.#runs.set(t.id, run);
    // 停止したか、後から始めた検査に替わった
    const stale = (): boolean => !t.checking || this.#runs.get(t.id) !== run;
    this.#core.setTask(t, { ...(paused ? {} : { state: 'check' }), checking: true, check: null });
    const place = this.#core.placeOf(t.place);
    const testing = !paused && t.kind === 'work' && place.test !== '';
    try {
      const before = await this.changes(w);
      // 変更を調べている間に停止したら、テストは始めない
      if (stale()) return;
      const test = testing ? await this.command(t.id, place.test, w.cwd) : null;
      const s = w.mode === 'worktree' ? await this.changes(w) : before;
      if (stale()) return;
      const notes = this.#checkNotes(t, w, s, open);
      if (t.kind === 'work' && w.mode === 'worktree' && !testing && !paused) {
        notes.push('テストコマンドが設定されていないため、テストは実行していません。');
      }
      const check: Check = {
        ...s,
        test: test === null ? null : { ...test, cmd: place.test },
        notes,
        ...this.#bar(t, w, s, test, open),
        at: now(),
      };
      if (paused) {
        this.#core.setTask(t, { checking: false, check });
        return;
      }
      // 状態を変えてから待つ間があると、止まっているように見える。先に用意する
      const diff = await this.#agreeDiff(t, w, check);
      if (stale()) return;
      this.#core.setTask(t, {
        checking: false,
        check,
        // 元に戻せない変更があるかもしれない結果は、任されていても利用者が決める
        ...(check.bar?.by === 'user' ? { led: false } : {}),
        state: stateAfterCheck(t.kind, w.mode, check),
      });
      this.#parts.main.report(
        t,
        checkMessage(t, place.name, check) + diff,
        `作業「${t.title}」の変更とテストを検査しました: ${checkLine(check)}`,
      );
      this.#core.waitsForUser(t);
    } catch (e) {
      if (stale()) return;
      const note = `変更の検査中にエラーが起きました。「もう一度検査」で、やり直せます: ${messageOf(e).slice(0, 300)}`;
      // やり直すかどうかは、任されていても利用者が決める
      this.#core.setTask(t, {
        checking: false,
        check: noCheck(note),
        ...(paused ? {} : { led: false }),
      });
      if (!paused) this.#core.waitsForUser(t);
    } finally {
      if (this.#runs.get(t.id) === run) this.#runs.delete(t.id);
    }
  }

  /** メインセッションだけでは受け入れられない理由 */
  #bar(
    t: Task,
    w: Area,
    s: { files: ChangedFile[]; dirty: string[] },
    test: { ok: boolean } | null,
    open: number,
  ): Pick<Check, 'bar'> {
    if (test?.ok === false) return fix('テストに不合格です。');
    if (s.files.length === 0) return fix('変更が1つもありません。');
    if (s.dirty.length > 0) return fix('コミットしていない変更があります。');
    if (open > 0) return fix('まだ終わっていないコマンドがあるかもしれません。');
    const run = t.flow?.run;
    if (run && (run.state !== 'completed' || run.steps.some((x) => x.extra === true)))
      return {
        bar: {
          by: 'user',
          why: 'ワークフローが計画のとおりに終わっていないため、利用者が確認します。',
        },
      };
    const keep = this.#parts.areas.keepOf(w);
    if (keep !== null && (keep.mode === 'edits' || keep.lost.length > 0)) {
      const why = '元に戻せない変更があるかもしれないため、利用者が確認します。';
      return { bar: { by: 'user', why } };
    }
    return {};
  }

  /** 共通仕様は、ほかの作業が合わせる元になる。中身を見てから決められるように、差分も渡す */
  async #agreeDiff(t: Task, w: Area, c: Check): Promise<string> {
    if (t.led !== true || t.kind !== 'agree') return '';
    const parts: string[] = [];
    for (const { file } of c.files.slice(0, MAX_AGREED))
      parts.push(`${file}\n${await this.#parts.areas.diff(t.id, file)}`);
    return `\n変更の内容（${w.mode === 'worktree' ? 'コミット済み' : '元のフォルダに反映済み'}）:\n${cut(parts.join('\n'), MAX_DIFF)}`;
  }

  async changes(w: Area): Promise<Omit<Check, 'test' | 'notes' | 'at'>> {
    if (w.mode === 'worktree') return await Git.summary(w);
    const keep = this.#parts.areas.keepOf(w);
    // 検査は、応答が終わってから行う。最後のコマンドの後に変わった分も、ここで見比べる
    this.#parts.areas.watch.settle(w.id);
    const files = keep?.scan(this.#parts.own.skipped(w)) ?? [];
    this.#core.store.put('area', Object.assign(w, { bytes: keep?.bytes ?? 0 }));
    // コミットの代わりに、調べた中身の印を残す。見せた後に変わっていれば、承認の前に気付ける
    return { files, log: [], head: keep?.digest() ?? '', dirty: [] };
  }

  #checkNotes(
    t: Task,
    w: Area,
    s: { files: ChangedFile[]; dirty: string[] },
    open: number,
  ): string[] {
    const notes: string[] = [];
    if (open > 0) notes.push('まだ終わっていないコマンドがあるかもしれません。');
    const run = t.flow?.run;
    if (run && run.state !== 'completed') {
      notes.push(`ワークフローが最後まで終わっていません（${FLOW_LABEL[run.state]}）。`);
    }
    const extra = (run?.steps ?? []).filter((x) => x.extra === true).map((x) => x.title);
    if (extra.length > 0) {
      notes.push(`承認した計画にない段が、ワークフローに含まれていました: ${extra.join('、')}`);
    }
    if (s.files.length === 0) notes.push('変更が1つもありません。');
    if (s.dirty.length > 0) notes.push(`コミットしていない変更が${s.dirty.length}件あります。`);
    const keep = this.#parts.areas.keepOf(w);
    if (keep !== null) {
      const unknown = s.files.filter((f) => f.origin === 'unknown' && !f.undone).length;
      if (unknown > 0) {
        notes.push(
          `${unknown}件は、コマンドなどで変わったファイルです。あなたか、ほかのプログラムが変更した可能性もあります。`,
        );
      }
      const outside = s.files.filter((f) => f.origin === 'outside' && !f.undone).length;
      if (outside > 0) notes.push(`${outside}件は、${OUTSIDE}`);
      if (keep.lost.length > 0) {
        const names = keep.lost.slice(0, 5).join('、');
        notes.push(`バックアップできなかったため、元に戻せないファイルがあります: ${names}`);
      }
      if (keep.mode === 'edits') {
        notes.push('大きいフォルダのため、コマンドによる変更は一覧に表示されません。');
      }
    }
    const agreement = this.#parts.jobs.agreement(t.project, t.job);
    // ほかの依頼が終わって使えるようになった共通仕様は、この作業が古いことを意味しない
    const mine = agreement !== null && (agreement.job === undefined || agreement.job === t.job);
    if (mine && t.kind === 'work' && t.agreed !== agreement.id) {
      notes.push('共通仕様が変わる前に開始した作業です。');
    }
    return notes;
  }

  /** 登録されたコマンドを実行する */
  async command(id: string, cmd: string, cwd: string): Promise<CommandResult> {
    return await new Promise((resolve) => {
      const start = Date.now();
      const p = spawn(cmd, {
        cwd,
        shell: true,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CI: '1' },
      });
      const tail = new Tail(MAX_OUTPUT);
      let late = false;
      p.stdout.on('data', (d: Buffer) => tail.push(d));
      p.stderr.on('data', (d: Buffer) => tail.push(d));
      this.commands.set(id, p);
      const timer = setTimeout(() => {
        late = true;
        killTree(p.pid);
      }, TEST_MS);
      const end = (code: number | null): void => {
        clearTimeout(timer);
        if (this.commands.get(id) === p) this.commands.delete(id);
        const head = late ? '（制限時間を超えたため停止しました）\n' : '';
        const out = head + tail.text().slice(-MAX_SHOWN);
        resolve({ ok: code === 0, ms: Date.now() - start, out });
      };
      p.on('error', (e) => {
        tail.push(Buffer.from(messageOf(e)));
        end(-1);
      });
      p.on('close', end);
    });
  }

  recheck({ id }: Ops['recheck']): void {
    const t = this.#core.taskOf(id);
    const can = t.kind !== 'research' && isOpen(t.state) && !isLive(t.state);
    must(can && !t.checking, '今は検査できません。実行中の作業が終わってから試してください。');
    const area = this.#core.areaOf(t);
    // 調べられないまま始めると、前の検査の結果を失う
    must(fs.existsSync(area.dir), missingFolder(area.dir));
    // 前の検査の後に変わった分は、作業の変更ではない
    if (t.check !== null && !unchecked(t)) this.#parts.areas.keepOf(area)?.noteLater();
    void this.inspect(t, area, 0);
  }

  /** 任されたメインセッションが、検査の結果を受け入れた。できない結果は、呼ぶ前に断ってある */
  take(t: Task): void {
    const plain = this.#core.areaOf(t).mode !== 'worktree';
    this.#core.setTask(t, plain ? { state: 'done', merged: '' } : { state: 'ready' });
    if (plain) void this.#parts.actors.stopActor(t.id);
    this.#core.log(
      t.project,
      'manager',
      'main',
      `メインセッションが、作業「${t.title}」の結果を確認し、${plain ? '完了' : 'マージ待ち'}にしました。`,
      { task: t.id, quiet: true },
    );
  }

  /** 確認した。Gitならマージ待ちに、その場の変更なら完了にする */
  accept({ id }: Ops['accept']): void {
    const t = this.#core.taskOf(id);
    must(
      t.state === 'check' && !t.checking,
      'この作業は、今は承認できません。画面の表示が変わるまで待ってください。',
    );
    this.#parts.queue.mustBeTold(t);
    this.#parts.plans.answered(t);
    if (this.#core.areaOf(t).mode !== 'worktree') {
      this.#complete(t, '');
      return;
    }
    const { since } = t;
    this.#core.setTask(t, { state: 'ready' });
    this.#core.chose(t, since, 'の変更を承認しました。');
    this.#core.waitsForUser(t);
  }

  /** 1件を完了にする。マージが見つからなければ、確かめるまで何も変えない */
  async merged({ id, sure }: Ops['merged']): Promise<OpResults['merged']> {
    const t = this.#core.taskOf(id);
    const mustWait = (): void =>
      must(t.state === 'ready' && !t.checking, 'マージ待ちの作業だけで使える操作です。');
    mustWait();
    const { base, inBase } = await this.#merge(t);
    if (!inBase && !sure) return { missing: [{ place: this.#core.placeOf(t.place).name, base }] };
    // 調べている間に、ほかの画面で完了にしたか、続きを始めたかもしれない
    mustWait();
    this.#parts.queue.mustBeTold(t);
    this.#complete(t, mergeLine(base, inBase));
    return { missing: [] };
  }

  /** 作業のコミットが、元のブランチに入っているか */
  async #merge(t: Task): Promise<{ base: string; inBase: boolean }> {
    const { top, base } = found(this.#core.placeOf(t.place).git, 'Gitのないワークスペースです。');
    const args = ['merge-base', '--is-ancestor', t.check?.head ?? '', `refs/heads/${base}`];
    return { base, inBase: (await Git.tryGit(top, args)).code === 0 };
  }

  /** 依頼の変更を、まとめて完了にする。1つでもマージが見つからなければ、確かめるまで何も変えない */
  async mergedAll({ project, job, sure }: Ops['mergedAll']): Promise<OpResults['mergedAll']> {
    const { jobs } = this.#parts;
    const waits = (): Task[] =>
      this.#core
        .tasksOf(project)
        .filter((t) => (t.job ?? '') === job && t.state === 'ready' && !t.checking);
    const seen = await Promise.all(
      waits().map(async (t) => ({
        t,
        name: this.#core.placeOf(t.place).name,
        ...(await this.#merge(t)),
      })),
    );
    const missing = seen.filter((x) => !x.inBase).map(({ name, base }) => ({ place: name, base }));
    if (missing.length > 0 && !sure) return { missing };
    // 調べている間に、1件ずつ完了にしたものは除く
    const left = new Set(waits());
    for (const t of left) this.#parts.queue.mustBeTold(t);
    for (const { t, base, inBase } of seen)
      if (left.has(t)) this.#complete(t, mergeLine(base, inBase));
    jobs.keepGoing({ project, job });
    return { missing: [] };
  }

  #complete(t: Task, merged: string): void {
    const { since } = t;
    this.#core.setTask(t, { state: 'done', merged });
    void this.#parts.actors.stopActor(t.id);
    this.#parts.main.report(
      t,
      `作業 ${t.id} の結果を、利用者が確認して完了にしました。`,
      `作業「${t.title}」を完了にしました。`,
      // 完了の報告を見た後のマージは、メインセッションを起こすほどのことではない
      { asked: since, hold: this.#core.store.get('plan', t.plan ?? '')?.state === 'done' },
    );
  }
}
