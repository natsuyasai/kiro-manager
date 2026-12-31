// 選べるモデルの一覧と、選んだものの記録。一覧は、起動している間だけ覚える。
import fs from 'node:fs';
import path from 'node:path';
import { FOLLOW, NO_PICK, pickProblem, standardFor, standardProblem } from '../../shared/models.ts';
import { isHome } from '../../shared/places.ts';
import { FIRST_TOOL, pickedFor, toolFor, TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { KiroChat, KiroPick, ModelItem, Ops, Place, Project } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad, must, reasonOf } from '../common/errors.ts';
import type { Parts } from '../parts.ts';
import { until } from './offer.ts';
import type { Choice, Offer } from './offer.ts';

/** 一覧を読むためだけに起動するKiroの名前 */
export const LISTER = 'models';

/** 会話に使う、選んだもの。応答のたびに聞く */
export interface Chosen {
  pick: () => Choice;
  agentName: () => string;
}

export class Models {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly #loading = new Map<ToolId, Promise<void>>();
  /** ツールごとの一覧。まだ受け取っていなければない */
  readonly items: Partial<Record<ToolId, ModelItem[]>> = {};

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 会話が始まるたびに届く。今のモデルだけの一覧では、全部の一覧を消さない */
  note(tool: ToolId, { items }: Offer): void {
    if (items.length === 1 && this.items[tool] !== undefined) return;
    this.items[tool] = items;
    this.#core.touch();
  }

  /** 短くツールを起動して、一覧だけを受け取る。文は送らない */
  async load({ tool }: Ops['loadModels']): Promise<void> {
    const going = this.#loading.get(tool) ?? this.#load(tool);
    this.#loading.set(tool, going);
    try {
      await going;
    } finally {
      this.#loading.delete(tool);
    }
  }

  async #load(tool: ToolId): Promise<void> {
    // 利用者のフォルダの設定やhooksに触れない、空のフォルダで動かす
    const dir = path.join(this.#core.options.data, 'models');
    fs.mkdirSync(dir, { recursive: true });
    const id = `${LISTER}-${tool}`;
    try {
      const { session } = await this.#parts.actors.startActor(id, dir, {
        tool,
        // 文を送らないので、許可の求めは来ない
        onAsk: async () => await Promise.resolve(false),
        // 利用者のツールの設定のままで読む
        pick: () => ({ own: { ...NO_PICK, model: FOLLOW }, standard: NO_PICK }),
        hooks: false,
      });
      await until(() => (session?.offer?.items.length ?? 0) > 1);
      // 会話の中で使う分には、「設定に従う」を表すものも入っている。選ぶ一覧は、知らせの分を使う
      const items = this.items[tool] ?? [];
      if (items.length === 0)
        throw new Bad(`この${TOOLS[tool].name}は、モデルの一覧を送りませんでした`);
    } catch (e) {
      throw new Bad(
        `モデルの一覧を受け取れませんでした（${reasonOf(e)}）。サインインしているかを確認して、もう一度試してください。`,
      );
    } finally {
      await this.#parts.actors.stopActor(id);
      this.#core.touch();
    }
  }

  setStandard({ tool, model, effort }: Ops['setStandard']): void {
    const pick: KiroPick = { model, effort };
    const problem = standardProblem(pick, this.items[tool] ?? null, tool);
    if (problem !== null) throw new Bad(problem);
    const change = tool === FIRST_TOOL ? { pick } : { claudePick: pick };
    this.#core.store.put('kv', { ...this.#core.settings(), ...change });
    this.#core.touch();
  }

  /** 個別に選んだものと、今の既定 */
  choice(tool: ToolId, own: KiroPick | undefined): Choice {
    return { own: own ?? NO_PICK, standard: standardFor(tool, this.#core.settings()) };
  }

  /** その所で選んだモデル。別のツールの時に選んだものは、使わない */
  pickAt(x: Pick<Project | Place, 'tool' | 'pick'>, tool: ToolId): Choice {
    return this.choice(tool, pickedFor(x, tool) ? x.pick : undefined);
  }

  /**
   * 会話に使う、選んだもの。途中で別のツールに変えられても、動いている会話には、そのツールで選んだものを使い続ける。
   * モデルもエージェントも、ツールごとに違う
   */
  chosen(tool: ToolId, at: () => Pick<Project | Place, 'tool' | 'pick' | 'agent'>): Chosen {
    // 覚えるのは、その時の内容の写し。所の記録そのものは、後から別のツールの内容に書き換わる
    let last: ReturnType<typeof at> | null = null;
    const now = (): typeof last => {
      const x = at();
      if (pickedFor(x, tool)) last = { ...x };
      // このツールに戻した後は、別のツールで選んだものが残っていても、ここでは何も選んでいない
      else if (this.#core.toolOf(x) === tool) last = null;
      return last;
    };
    return {
      pick: () => this.choice(tool, now()?.pick),
      agentName: () => now()?.agent ?? '',
    };
  }

  /**
   * これから始める会話のツール。アプリ設定で選んであれば、どこでもそのツール。
   * まだ選んでいない間は、前の版と同じように、その所で選んだものか、前に使ったものを続ける。
   * 前に使ったツールがPCに見つからない時に、黙って別のツールに変えないため
   */
  toolToStart(project: string, place: string | null, chat: KiroChat | undefined): ToolId {
    const at = place === null ? this.#core.projectOf(project) : this.#core.placeOf(place);
    const app = this.#core.settings().tool;
    if (app !== undefined || at.tool !== undefined || chat === undefined)
      return this.#core.toolOf(at);
    const tool = chat.tool ?? FIRST_TOOL;
    this.keepTool(project, place, tool);
    return tool;
  }

  /** まだアプリ設定で選んでいない間だけ、会話を始めたツールを、選んだものとして残す */
  keepTool(project: string, place: string | null, tool: ToolId): void {
    if (this.#core.settings().tool !== undefined) return;
    const home = place === null || isHome(place);
    const at = home ? this.#core.projectOf(project) : this.#core.placeOf(place);
    if (at.tool === undefined) this.#save(project, home ? null : place, { tool });
  }

  #save(
    project: string,
    place: string | null,
    change: Pick<Project, 'pick' | 'tool' | 'agent'>,
  ): void {
    if (place === null) {
      this.#core.setProject(this.#core.projectOf(project), change);
      return;
    }
    const at = this.#core.placeOf(place);
    must(at.project === project, 'ワークスペースを選び直してください。');
    this.#core.store.put('place', { ...at, ...change });
    this.#core.touch();
  }

  setPick({ project, place, model, effort }: Ops['setPick']): void {
    const p = this.#core.projectOf(project);
    const pick: KiroPick = { model, effort };
    const tool = this.#core.toolOf(place === null ? p : this.#core.placeOf(place));
    const problem = pickProblem(pick, this.items[tool] ?? null);
    if (problem !== null) throw new Bad(problem);
    // 選んだモデルは、このツールのもの。ツールも一緒に残す。別のツールで選んだエージェントは、消す
    const at = place === null ? p : this.#core.placeOf(place);
    this.#save(project, place, { pick, tool, ...(pickedFor(at, tool) ? {} : { agent: '' }) });
  }

  /**
   * アプリ全体で使うツールを選ぶ。初期設定と、アプリ設定から。
   * 動いている会話は、今の応答が終わるまでそのまま。次の応答から、記録を引き継いだ新しいセッションで進める
   */
  setTool({ tool }: Ops['setTool']): void {
    const old = this.#core.settings();
    if (old.tool === tool) return;
    const { name } = TOOLS[tool];
    must(
      this.#core.options.tools[tool] !== undefined,
      `${name}がこのPCに見つかりません。インストールしてから、このアプリを起動し直してください。`,
    );
    this.#core.store.put('kv', { ...old, tool });
    for (const p of this.#core.store.all('project')) {
      // 分けた相談は、前のツールの会話の写しなので、続けられない
      this.#parts.asides.closeAside({ project: p.id });
      // 初めて選んだ時に、今までと同じツールなら、何も変わらない
      if (old.tool === undefined && this.#core.toolOf(p) === toolFor(p.tool, this.#core.here))
        continue;
      // まだ会話のないプロジェクトには、引き継ぐものがない
      if (this.#core.store.all('msg', (m) => m.project === p.id).length === 0) continue;
      this.#core.log(
        p.id,
        'manager',
        'main',
        `使うツールを${name}にしました。次の応答から、記録を引き継いだ新しいセッションで進めます。`,
        { quiet: true },
      );
    }
    this.#core.touch();
  }
}
