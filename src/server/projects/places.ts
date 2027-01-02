// ワークスペースの確認と登録。
import path from 'node:path';
import { foldName } from '../../shared/names.ts';
import { HOME_NAME, homeId } from '../../shared/places.ts';
import { isOpen } from '../../shared/states.ts';
import type { FolderItem, Look, Ops, Place, PlaceInput, Project } from '../../shared/types.ts';
import * as Git from '../changes/git.ts';
import type { Core } from '../common/core.ts';
import { Bad, must } from '../common/errors.ts';
import type { Parts } from '../parts.ts';
import { worksIn } from './browse.ts';
import { foldDir, homeDir, look, realDir, refusal, systemDirs, within } from './place.ts';
import type { Grounds } from './place.ts';

const MAX_NEAR = 8;

export const realOr = (d: string): string => realDir(d) ?? d;

export class Places {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 重なりを調べる相手のほかは、どのプロジェクトでも同じ */
  grounds(projects: readonly Project[]): Grounds {
    const { root, wtRoot } = this.#core.settings();
    return {
      home: realOr(homeDir()),
      system: systemDirs(),
      // サンプルのワークスペースは記録のフォルダの中に作るので、そこだけは使えるようにする
      own: (this.#core.options.sample ? ['keep', 'agreements', 'agents', 'handed'] : ['.'])
        .map((d) => path.join(realOr(this.#core.options.data), d))
        .concat(realOr(wtRoot)),
      root: realOr(root),
      projects: projects.map(({ name, dir }) => ({ name, dir })),
      places: this.#core.store.all('place').map(({ name, dir }) => ({ name, dir: realOr(dir) })),
    };
  }

  async look({ project, dir }: Ops['look']): Promise<Look> {
    const r = await this.lookAt(this.#core.projectOf(project), dir);
    if (typeof r === 'string') throw new Bad(r, 'dir');
    return r;
  }

  /** ワークスペースに使えるかを調べる。断る時は理由の文を返す */
  async lookAt(p: Project, dir: string): Promise<Look | string> {
    const all = this.#core.store.all('project', (x) => !x.hidden || x.id === p.id);
    const r = await look(dir, this.grounds(all));
    if (typeof r === 'string') return r;
    const around = all.find((x) => x.id !== p.id && within(x.dir, r.dir));
    if (around === undefined) return r;
    const note = `プロジェクト「${around.name}」のフォルダの中です。そのプロジェクトのメインセッションも、このフォルダを読めます。`;
    return { ...r, notes: [note, ...r.notes] };
  }

  /** 名前かフォルダのパスから、使うワークスペースを決める。使えなければ理由の文を返す */
  async whereIs(
    p: Project,
    asked: string,
  ): Promise<{ place: string | null; look: Look | null } | string> {
    const places = this.#core.placesOf(p.id);
    const known = places.find((x) => x.name === asked);
    if (known !== undefined) return { place: known.id, look: null };
    // プロジェクトのフォルダの中の、同じ名前の別のフォルダ。取り違えて使うと、ワークスペースに入らない
    const stray = this.#parts.own
      .namesakes(p)
      .find((s) => foldName(path.resolve(p.dir, s.folder)) === foldName(path.resolve(asked)));
    if (stray !== undefined)
      return `プロジェクトのフォルダの中の、同じ名前の別のフォルダです。ワークスペース「${stray.place}」は ${stray.dir} にあります。placeには「${stray.place}」と書いてください。`;
    // プロジェクトのフォルダは、メインセッションが初めから使える所。登録や許可は要らない
    if (asked === HOME_NAME || foldDir(realOr(path.resolve(asked))) === foldDir(realOr(p.dir))) {
      const same = places.find((x) => foldDir(realOr(x.dir)) === foldDir(realOr(p.dir)));
      return { place: same?.id ?? homeId(p.id), look: null };
    }
    const seen = await this.lookAt(p, asked);
    if (typeof seen === 'string') return seen;
    const same = places.find((x) => foldDir(x.dir) === foldDir(seen.dir));
    return same === undefined ? { place: null, look: seen } : { place: same.id, look: null };
  }

  /** ワークスペースの候補。使えない所と、もう追加したものは出さない */
  nearby({ project }: Ops['nearby']): { items: FolderItem[] } {
    const p = this.#core.projectOf(project);
    const all = this.#core.store.all('project', (x) => !x.hidden || x.id === p.id);
    const g = this.grounds(all);
    const used = new Set(
      [...this.#core.placesOf(project), ...all].map((x) => foldDir(realOr(x.dir))),
    );
    const items = [...worksIn(p.dir), ...worksIn(path.dirname(p.dir))].filter(
      ({ dir }) => !used.has(foldDir(realOr(dir))) && refusal(realOr(dir), g) === null,
    );
    return { items: items.slice(0, MAX_NEAR) };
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
    const twin = this.#core.placesOf(project).some((p) => foldDir(p.dir) === foldDir(seen.dir));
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
    // 同じフォルダを待っていたカードでは、もう聞かない。開始の許可は、今までどおり待つ
    this.#parts.plans.allowed(place);
    for (const t of this.#core.tasksOf(project))
      if (t.state === 'proposed' && t.look !== null && foldDir(t.look.dir) === foldDir(seen.dir))
        this.#core.setTask(t, { place: place.id, look: null });
    this.#core.touch();
    return place;
  }

  async addPlace({ project, dir, ...input }: Ops['addPlace']): Promise<{ id: string }> {
    const place = await this.allowPlace(project, dir, input);
    const about = place.about === '' ? '' : `説明: ${place.about}`;
    this.#tell(
      project,
      `利用者がワークスペースを追加しました。名前: ${place.name}、フォルダ: ${place.dir}。${about}\n次の依頼から使えます。今は、作業を提案しなくてかまいません。`,
      `ワークスペース「${place.name}」を追加しました。`,
    );
    return { id: place.id };
  }

  async savePlace({ id, ...input }: Ops['savePlace']): Promise<void> {
    const p = this.#core.placeOf(id);
    const { base, ...rest } = await this.#placeInput(p.project, input, p.git, id);
    this.#core.store.put('place', {
      ...p,
      ...rest,
      git: p.git === null ? null : { ...p.git, base },
    });
    const about = rest.about === '' ? 'なし' : rest.about;
    if (rest.name !== p.name || rest.about !== p.about)
      this.#tell(
        p.project,
        `利用者が、ワークスペース「${p.name}」（${p.dir}）の設定を変えました。名前: ${rest.name}、説明: ${about}。次からは、この名前で書いてください。`,
        rest.name === p.name
          ? `ワークスペース「${p.name}」の説明を変えました。`
          : `ワークスペース「${p.name}」の名前を「${rest.name}」に変えました。`,
      );
    this.#core.touch();
  }

  /** 続いている会話に、使えるワークスペースが変わったことを伝える。始まる前なら、初めに渡す文に入る */
  #tell(project: string, text: string, shown: string): void {
    if (this.#core.projectOf(project).started) this.#parts.main.inform(project, text, shown, true);
    else this.#core.log(project, 'manager', 'main', shown);
  }

  removePlace({ id }: Ops['removePlace']): void {
    const used = this.#core.store.all(
      'task',
      (t) => t.place === id && (isOpen(t.state) || t.state === 'queued'),
    );
    must(
      used.length === 0,
      'このワークスペースに、終わっていない作業があります。完了か中止にしてから、使用許可を取り消してください。',
    );
    const { project, name, dir } = this.#core.placeOf(id);
    const { plans } = this.#parts;
    const uses = [...plans.going(project), ...plans.proposed(project)].some((p) =>
      p.steps.some((s) => s.place === id),
    );
    must(
      !uses,
      '計画で使うワークスペースです。計画が終わるか、中止してから、使用許可を取り消してください。',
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
    this.#tell(
      project,
      `利用者が、ワークスペース「${name}」（${dir}）の使用許可を取り消しました。使えるワークスペースから外してください。`,
      `ワークスペース「${name}」の使用許可を取り消しました。`,
    );
    this.#core.touch();
  }
}
