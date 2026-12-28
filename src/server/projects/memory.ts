// プロジェクトの記憶と、プロジェクトごとの指示。会話ではなく、このアプリの記録に残す。
import { tidy } from '../../shared/guides.ts';
import { guideProblem, noteProblem, notesOf, NOTES_MAX } from '../../shared/memory.ts';
import type { Note, NoteFrom, Ops, Project } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { found, must } from '../common/errors.ts';
import { now } from '../common/values.ts';
import type { Parts } from '../parts.ts';

const GONE = 'この記憶は、もうありません。';

export class Memory {
  readonly #core: Core;
  readonly #parts: Parts;
  /** 利用者が画面で変えた回数。続いているメインセッションに、もう一度渡す目印にする */
  readonly #edits = new Map<string, number>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  edits(project: string): number {
    return this.#edits.get(project) ?? 0;
  }
  #edited(project: string): void {
    this.#edits.set(project, this.edits(project) + 1);
  }

  setProjectGuide({ project, text }: Ops['setProjectGuide']): void {
    const p = this.#core.projectOf(project);
    const guide = tidy(text);
    const bad = guideProblem(guide);
    must(bad === null, bad ?? '', 'text');
    if (guide === (p.guide ?? '')) return;
    this.#core.setProject(p, { guide });
    this.#edited(project);
  }

  setNote({ project, id, text }: Ops['setNote']): void {
    const p = this.#core.projectOf(project);
    const next = tidy(text);
    const bad = noteProblem(next);
    must(bad === null, bad ?? '', 'text');
    if (id === null) {
      must(
        notesOf(p).length < NOTES_MAX,
        `記憶は${NOTES_MAX}件までです。使わないものを消してください。`,
        'text',
      );
      this.#add(p, next, 'user');
    } else {
      found(
        notesOf(p).find((n) => n.id === id),
        GONE,
      );
      // 利用者が書き直した文は、利用者の指示になる
      const memory = notesOf(p).map((n): Note =>
        n.id === id ? { ...n, text: next, from: 'user', at: now() } : n,
      );
      this.#core.setProject(p, { memory });
    }
    this.#edited(project);
  }

  dropNote({ project, id }: Ops['dropNote']): void {
    const p = this.#core.projectOf(project);
    const note = found(
      notesOf(p).find((n) => n.id === id),
      GONE,
    );
    this.#core.setProject(p, { memory: notesOf(p).filter((n) => n !== note) });
    this.#edited(project);
  }

  #add(p: Project, text: string, from: NoteFrom): string {
    const id = `m${this.#core.store.next('note')}`;
    this.#core.setProject(p, { memory: [...notesOf(p), { id, text, from, at: now() }] });
    return id;
  }

  /**
   * メインセッションが残す。利用者の文に答える応答でなければ、作業から分かったこととして区別する。
   * 残したことは会話に出し、利用者が気づいて直せるようにする
   */
  remember(p: Project, raw: string, asked: boolean): boolean {
    const text = tidy(raw);
    if (notesOf(p).some((n) => n.text === text)) return true;
    const full = notesOf(p).length >= NOTES_MAX;
    const bad = full
      ? `記憶は${NOTES_MAX}件までです。使わないものを "forget" で消してから残してください。`
      : noteProblem(text);
    if (bad !== null) {
      this.#parts.main.inform(p.id, `記憶に残せませんでした。${bad}`, '', true);
      return false;
    }
    const id = this.#add(p, text, asked ? 'user' : 'work');
    // 後で消せるように、番号を次の文と一緒に伝える
    this.#parts.main.inform(p.id, `記憶に残しました:\n- ${id}: ${text}`, '', true);
    this.#core.log(p.id, 'manager', 'main', `記憶に残しました: ${text}`);
    return true;
  }

  forget(p: Project, id: string): boolean {
    const note = notesOf(p).find((n) => n.id === id);
    if (note === undefined) return true;
    this.#core.setProject(p, { memory: notesOf(p).filter((n) => n !== note) });
    this.#core.log(p.id, 'manager', 'main', `記憶から消しました: ${note.text}`);
    return true;
  }
}
