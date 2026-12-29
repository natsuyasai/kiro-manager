// 後でやること。依頼にする前の書き留め。始めるまで、Kiroには渡さない。
import { LATER_MAX, laterProblem } from '../../shared/later.ts';
import type { Ops } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { found, must } from '../common/errors.ts';
import { now } from '../common/values.ts';
import type { Parts } from '../parts.ts';

export class LaterList {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  addLater({ project, text }: Ops['addLater']): void {
    const p = this.#core.projectOf(project);
    const bad = laterProblem(text);
    must(bad === null, bad ?? '', 'later');
    const all = p.later ?? [];
    must(all.length < LATER_MAX, `書き留められるのは${LATER_MAX}件までです。`, 'later');
    const id = `w${this.#core.store.next('later')}`;
    this.#core.setProject(p, { later: [...all, { id, text: text.trim(), at: now() }] });
  }

  dropLater({ project, id }: Ops['dropLater']): void {
    const p = this.#core.projectOf(project);
    this.#core.setProject(p, { later: (p.later ?? []).filter((x) => x.id !== id) });
  }

  /** 新しい依頼として送信してから、一覧から消す。送信できなければ残る */
  startLater({ project, id }: Ops['startLater']): void {
    const p = this.#core.projectOf(project);
    const { text } = found(
      (p.later ?? []).find((x) => x.id === id),
      'この書き留めは、もうありません。',
    );
    this.#parts.main.say({ project, text, fresh: true });
    this.dropLater({ project, id });
  }
}
