// Gitのないフォルダの変更を、元に戻す。
import { isLive } from '../../shared/states.ts';
import type { Ops, Task, UndoResult } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { found, must } from '../common/errors.ts';
import type { Parts } from '../parts.ts';
import type { Keep } from './keep.ts';

export class Undo {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  #undoable(id: string): { t: Task; keep: Keep } {
    const t = this.#core.taskOf(id);
    must(
      !isLive(t.state) && !t.checking,
      'この作業は実行中です。停止してから、元に戻してください。',
    );
    must(
      t.own !== true || this.#core.projectOf(t.project).main !== 'running',
      'メインセッションが応答しています。終わってから、元に戻してください。',
    );
    const area = this.#core.areaOf(t);
    must(!area.gone, 'バックアップを削除したため、元に戻せません。');
    const keep = found(
      this.#parts.areas.keepOf(area),
      'この作業の変更は、作業用コピーの中だけにあります。元に戻す必要はありません。',
    );
    return { t, keep };
  }

  #afterUndo(t: Task, keep: Keep, r: UndoResult, what: string): UndoResult {
    if (t.check !== null) this.#core.setTask(t, { check: { ...t.check, files: keep.list() } });
    if (r.done.length > 0) {
      const done = `${what}: ${r.done.join('、')}`;
      this.#parts.main.report(
        t,
        `利用者が作業 ${t.id} の変更を${done}`,
        `作業「${t.title}」の変更を${done}`,
        {
          hold: true,
        },
      );
    }
    return r;
  }

  undo({ id, files, force }: Ops['undo']): UndoResult {
    must(files.length > 0, '元に戻すファイルを選んでください。', 'files');
    const { t, keep } = this.#undoable(id);
    return this.#afterUndo(t, keep, keep.undo(files, force), '元に戻しました');
  }

  redo({ id, files }: Ops['redo']): UndoResult {
    const { t, keep } = this.#undoable(id);
    return this.#afterUndo(t, keep, keep.redo(files), '再適用しました');
  }
}
