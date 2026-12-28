// 選べるモデルの一覧と、選んだものの記録。一覧は、起動している間だけ覚える。
import fs from 'node:fs';
import path from 'node:path';
import { NO_PICK, pickProblem } from '../../shared/models.ts';
import type { KiroPick, ModelItem, Ops } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad, must, reasonOf } from '../common/errors.ts';
import type { Parts } from '../parts.ts';
import { until } from './offer.ts';
import type { Offer } from './offer.ts';

/** 一覧を読むためだけに起動するKiroの名前 */
export const LISTER = 'models';

export class Models {
  readonly #core: Core;
  readonly #parts: Parts;
  #loading: Promise<void> | null = null;
  items: ModelItem[] | null = null;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 会話が始まるたびに届く。今のモデルだけの一覧では、全部の一覧を消さない */
  note({ items }: Offer): void {
    if (items.length === 1 && this.items !== null) return;
    this.items = items;
    this.#core.touch();
  }

  /** 短くKiroを起動して、一覧だけを受け取る。文は送らない */
  async load(): Promise<void> {
    this.#loading ??= this.#load().finally(() => {
      this.#loading = null;
    });
    await this.#loading;
  }

  async #load(): Promise<void> {
    // 利用者のフォルダの設定やhooksに触れない、空のフォルダで動かす
    const dir = path.join(this.#core.options.data, 'models');
    fs.mkdirSync(dir, { recursive: true });
    try {
      const { session } = await this.#parts.actors.startActor(LISTER, dir, {
        // 文を送らないので、許可の求めは来ない
        onAsk: async () => await Promise.resolve(false),
        pick: () => NO_PICK,
        hooks: false,
      });
      await until(() => (session?.offer?.items.length ?? 0) > 1);
      const items = session?.offer?.items ?? [];
      if (items.length === 0) throw new Bad('このKiroは、モデルの一覧を送りませんでした');
      this.items = items;
    } catch (e) {
      throw new Bad(
        `モデルの一覧を受け取れませんでした（${reasonOf(e)}）。サインインしているかを確認して、もう一度試してください。`,
      );
    } finally {
      await this.#parts.actors.stopActor(LISTER);
      this.#core.touch();
    }
  }

  setPick({ project, place, model, effort }: Ops['setPick']): void {
    const p = this.#core.projectOf(project);
    const pick: KiroPick = { model, effort };
    const problem = pickProblem(pick, this.items);
    if (problem !== null) throw new Bad(problem);
    if (place === null) {
      this.#core.setProject(p, { pick });
      return;
    }
    const at = this.#core.placeOf(place);
    must(at.project === p.id, 'ワークスペースを選び直してください。');
    this.#core.store.put('place', { ...at, pick });
    this.#core.touch();
  }
}
