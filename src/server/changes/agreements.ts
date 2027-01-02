// 共通仕様の承認と、ほかの作業への受け渡し。
import fs from 'node:fs';
import path from 'node:path';
import type { Agreement, Area, Ops, Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { must } from '../common/errors.ts';
import { now } from '../common/values.ts';
import { agreementNote } from '../agents/prompts.ts';
import type { Parts } from '../parts.ts';
import * as Git from './git.ts';

const SHORT = 9;

export class Agreements {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 共通仕様の写しを読める所に置き、伝える文を返す */
  giveAgreement(t: Task, a: Area): string {
    const agreement = this.#parts.jobs.agreement(t.project, t.job);
    if (agreement === null || t.kind === 'agree') return '';
    const source = this.#agreementDir(agreement.id);
    if (a.mode !== 'worktree') return agreementNote(agreement, source);
    if (this.#core.taskOf(agreement.task).area === a.id) return agreementNote(agreement, null);
    const own = path.join(a.dir, Git.OWN_DIR);
    fs.mkdirSync(own, { recursive: true });
    fs.writeFileSync(path.join(own, '.gitignore'), '*\n');
    const to = path.join(own, agreement.id);
    fs.cpSync(source, to, { recursive: true });
    return agreementNote(agreement, to);
  }

  #agreementDir(id: string): string {
    return path.join(this.#core.options.data, 'agreements', id);
  }

  /** byMainは、任されたメインセッションが内容を見て決めた時 */
  async approveAgreement({ id }: Ops['approveAgreement'], byMain = false): Promise<void> {
    const t = this.#core.taskOf(id);
    const w = this.#core.areaOf(t);
    const place = this.#core.placeOf(t.place);
    must(
      t.state === 'agree' && !t.checking,
      'この共通仕様は、今は承認できません。画面の表示が変わるまで待ってください。',
    );
    this.#parts.queue.mustBeTold(t);
    const s = await this.#parts.checks.changes(w);
    must(
      s.dirty.length === 0,
      'コミットしていない変更があります。「修正を依頼」でコミットを依頼してから、承認してください。',
    );
    const files = s.files.filter((f) => !f.undone).map((f) => f.file);
    must(files.length > 0, '変更がないため、承認できません。');
    must(
      s.head === t.check?.head,
      '表示した後に変更が入りました。「もう一度検査」を押し、内容を確認してから承認してください。',
    );
    const agreement: Agreement = {
      id: `g${this.#core.store.next('agreement')}`,
      task: id,
      place: place.id,
      placeName: place.name,
      version: w.mode === 'worktree' ? s.head.slice(0, SHORT) : `${id}の結果`,
      files,
      at: now(),
      ...(t.job === undefined ? {} : { job: t.job }),
    };
    await this.#copyAgreement(w, this.#agreementDir(agreement.id), files, s.head);
    this.#parts.jobs.agreed(this.#core.projectOf(t.project), agreement);
    const { since } = t;
    if (!byMain) this.#parts.plans.answered(t);
    this.#core.setTask(t, { state: 'done' });
    void this.#parts.actors.stopActor(id);
    this.#parts.main.report(
      t,
      `${byMain ? '共通仕様として記録しました' : '利用者が共通仕様を承認しました'}。${place.name} の ${agreement.version}、ファイル: ${files.join('、')}。内容の要約: ${t.report?.summary ?? ''}\n残りの作業を頼んでください。`,
      `${byMain ? 'メインセッションが内容を確認し、' : ''}「${t.title}」を共通仕様として承認しました。ファイル: ${files.join('、')}`,
      byMain ? {} : { asked: since },
    );
  }

  async #copyAgreement(w: Area, dir: string, files: string[], head: string): Promise<void> {
    fs.mkdirSync(dir, { recursive: true });
    const keep = this.#parts.areas.keepOf(w);
    const patches: string[] = [];
    for (const f of files) {
      let body: Buffer | null;
      if (keep === null) {
        const r = await Git.tryGit(w.dir, ['show', `${head}:${f}`]);
        body = r.code === 0 ? r.out : null;
      } else {
        body = keep.contentAfter(f);
        patches.push(`${f}\n${await keep.patch(f)}`);
      }
      // 消したファイルは写せない。changes.diffに残る
      if (body === null) continue;
      const to = path.join(dir, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, body);
    }
    const args = ['diff', '--no-ext-diff', '--no-textconv', w.base, head];
    const diff = keep === null ? await Git.git(w.dir, args) : patches.join('\n');
    fs.writeFileSync(path.join(dir, 'changes.diff'), diff);
  }
}
