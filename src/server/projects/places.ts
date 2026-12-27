// ワークスペースの確認と登録。
import path from 'node:path';
import { foldName } from '../../shared/names.ts';
import { isOpen } from '../../shared/states.ts';
import type { Look, Ops, Place, PlaceInput, Project } from '../../shared/types.ts';
import * as Git from '../changes/git.ts';
import type { Core } from '../common/core.ts';
import { Bad, must } from '../common/errors.ts';
import type { Parts } from '../parts.ts';
import { homeDir, look, realDir, systemDirs } from './place.ts';
import type { Grounds } from './place.ts';

export const realOr = (d: string): string => realDir(d) ?? d;

export class Places {
  readonly #core: Core;

  constructor(parts: Parts) {
    this.#core = parts.core;
  }

  grounds(p: Project): Grounds {
    const { root, wtRoot } = this.#core.settings();
    return {
      home: realOr(homeDir()),
      system: systemDirs(),
      // サンプルのワークスペースは記録のフォルダの中に作るので、そこだけは使えるようにする
      own: (this.#core.options.sample ? ['keep', 'agreements', 'agents'] : ['.'])
        .map((d) => path.join(realOr(this.#core.options.data), d))
        .concat(realOr(wtRoot)),
      root: realOr(root),
      project: p.dir,
    };
  }

  async look({ project, dir }: Ops['look']): Promise<Look> {
    const r = await look(dir, this.grounds(this.#core.projectOf(project)));
    if (typeof r === 'string') throw new Bad(r, 'dir');
    return r;
  }

  /** 画面から届いた場所の設定を確かめる */
  async #placeInput(
    project: string,
    input: PlaceInput,
    git: Place['git'],
    id = '',
  ): Promise<PlaceInput> {
    const name = input.name.trim();
    const base = input.base.trim();
    must(
      /^[^\r\n"\\/]{1,60}$/.test(name),
      '名前は60文字までです。「/」「\\」「"」は使えません。',
      'name',
    );
    const twin = this.#core
      .placesOf(project)
      .some((p) => p.id !== id && foldName(p.name) === foldName(name));
    must(!twin, '同じ名前のワークスペースがあります。別の名前にしてください。', 'name');
    if (git !== null) {
      must(await Git.hasBranch(git.top, base), `ブランチ「${base}」が見つかりません。`, 'base');
    }
    return {
      name,
      base,
      about: input.about.trim().slice(0, 500),
      prepare: input.prepare.trim(),
      test: input.test.trim(),
    };
  }

  /** 利用者が許可した場所を記録する */
  async allowPlace(project: string, dir: string, input: PlaceInput): Promise<Place> {
    const seen = await this.look({ project, dir });
    const { base, ...rest } = await this.#placeInput(project, input, seen.git);
    const twin = this.#core.placesOf(project).some((p) => foldName(p.dir) === foldName(seen.dir));
    must(!twin, 'このフォルダは、すでに追加されています。', 'dir');
    const place = this.#core.store.put('place', {
      id: `l${this.#core.store.next('place')}`,
      project,
      ...rest,
      dir: seen.dir,
      git: seen.git === null ? null : { ...seen.git, base },
      size: seen.size,
      notes: seen.notes,
    });
    this.#core.touch();
    return place;
  }

  async addPlace({ project, dir, ...input }: Ops['addPlace']): Promise<{ id: string }> {
    return { id: (await this.allowPlace(project, dir, input)).id };
  }

  async savePlace({ id, ...input }: Ops['savePlace']): Promise<void> {
    const p = this.#core.placeOf(id);
    const { base, ...rest } = await this.#placeInput(p.project, input, p.git, id);
    this.#core.store.put('place', {
      ...p,
      ...rest,
      git: p.git === null ? null : { ...p.git, base },
    });
    this.#core.touch();
  }

  removePlace({ id }: Ops['removePlace']): void {
    const used = this.#core.store.all('task', (t) => t.place === id && isOpen(t.state));
    must(
      used.length === 0,
      'このワークスペースに、終わっていない作業があります。完了か中止にしてから外してください。',
    );
    const left = this.#core.store.all('area', (a) => a.place === id && !a.gone);
    must(
      left.length === 0,
      'このワークスペースの作業用コピーかバックアップが残っています。先に「不要なデータの削除」で削除してください。',
    );
    for (const t of this.#core.store.all('task', (x) => x.place === id && x.state === 'proposed')) {
      this.#core.setTask(t, { state: 'dropped' });
    }
    this.#core.store.del('place', id);
    this.#core.touch();
  }
}
