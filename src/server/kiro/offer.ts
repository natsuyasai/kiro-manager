// Kiroが知らせる、選べるモデルとエフォート。選んだものを、会話に指定する。
import { setTimeout as sleep } from 'node:timers/promises';
import { FOLLOW, resolvePick } from '../../shared/models.ts';
import type { KiroPick, KiroUse, ModelItem } from '../../shared/types.ts';
import { Fail } from '../common/errors.ts';
import { asList, asText, dig } from '../common/json.ts';

/** 今の会話で使っているものと、選べるもの */
export interface Offer {
  model: string;
  items: ModelItem[];
  /** 今のモデルにエフォートがなければ空 */
  effort: string;
  levels: string[];
}

/** 個別に選んだものと、選んでいない時に使う既定 */
export interface Choice {
  own: KiroPick;
  standard: KiroPick;
}

export type OptionId = 'model' | 'effortLevel';

/** 会話のうち、指定に使う分 */
export interface Chooser {
  readonly offer: Offer | null;
  choose: (id: OptionId, value: string) => Promise<void>;
}

/** 全部の一覧と、切り替わった知らせを待つ長さ。Kiroは、今のモデルだけの一覧を先に送ることがある */
export const LIST_MS = Number(process.env['KM_LIST_MS'] ?? 3000);
const STEP_MS = 20;

export async function until(ready: () => boolean, ms = LIST_MS): Promise<boolean> {
  for (const end = Date.now() + ms; !ready() && Date.now() < end;) await sleep(STEP_MS);
  return ready();
}

const texts = (v: unknown): string[] => asList(v).filter((x): x is string => typeof x === 'string');

/** 選択肢は、まとまりに分けて届くこともある */
const optionsIn = (v: unknown): unknown[] =>
  asList(dig(v, 'options')).flatMap((o) => (Array.isArray(dig(o, 'options')) ? optionsIn(o) : [o]));

function itemOf(o: unknown): ModelItem {
  const id = asText(dig(o, 'value'));
  const name = asText(dig(o, 'name'));
  const about = dig(o, '_meta', 'kiro');
  const rate = dig(about, 'rateMultiplier');
  return {
    id,
    name: name === '' ? id : name,
    rate: typeof rate === 'number' ? rate : null,
    levels: texts(dig(about, 'effortLevels')),
    standard: asText(dig(about, 'defaultEffortLevel')),
  };
}

/** Kiroが送った設定の一覧を読む。モデルの項目がなければnull */
export function readOffer(options: unknown): Offer | null {
  const one = (id: OptionId): unknown => asList(options).find((o) => dig(o, 'id') === id);
  const model = one('model');
  const now = asText(dig(model, 'currentValue'));
  if (now === '') return null;
  const effort = one('effortLevel');
  return {
    model: now,
    items: optionsIn(model)
      .map(itemOf)
      .filter((m) => m.id !== ''),
    effort: asText(dig(effort, 'currentValue')),
    levels: optionsIn(effort)
      .map((o) => asText(dig(o, 'value')))
      .filter((v) => v !== ''),
  };
}

export const nowUsing = (o: Offer | null): KiroUse | null =>
  o === null
    ? null
    : {
        model: o.model,
        name: o.items.find((m) => m.id === o.model)?.name ?? o.model,
        effort: o.effort,
      };

/** Kiroが知らせる、会話を進めるエージェント */
export interface Agents {
  first: string;
  ids: string[];
}

export function readAgents(modes: unknown): Agents | null {
  const first = asText(dig(modes, 'currentModeId'));
  if (first === '') return null;
  const ids = asList(dig(modes, 'availableModes')).map((m) => asText(dig(m, 'id')));
  return { first, ids: ids.filter((id) => id !== '') };
}

/** 会話のうち、エージェントの切り替えに使う分 */
export interface Performer {
  readonly agents: Agents | null;
  become: (id: string) => Promise<void>;
}

/** 会話を進めるエージェントを、選んだものに合わせる。使えない時は、標準のまま黙って続けずに止める */
export class Caster {
  readonly #chat: Performer;
  /** 今のエージェント。初めから変えていなければ空 */
  #now = '';

  constructor(chat: Performer) {
    this.#chat = chat;
  }

  async apply(wanted: string): Promise<void> {
    if (wanted === this.#now) return;
    const { agents } = this.#chat;
    if (agents === null) throw new Fail('このKiroでは、エージェントを選べません', OTHER_AGENT);
    if (wanted !== '' && !agents.ids.includes(wanted)) {
      const why = `選んだエージェント「${wanted}」が、今のKiroの一覧にありません`;
      throw new Fail(why, OTHER_AGENT);
    }
    await this.#chat.become(wanted === '' ? agents.first : wanted);
    this.#now = wanted;
  }
}

const OTHER_AGENT =
  '定義のファイルを確認するか、「エージェント」で選び直してから、再開してください。Gitのフォルダでは、コミットしていない定義は作業用コピーに入りません';
const AGAIN = '「モデルとエフォート」で選び直してから、再開してください';

/**
 * 1つの会話のモデルとエフォートを、選んだものに合わせる。
 * 使えない時は、Kiroが選んだ別のモデルで続けずに、理由を付けて止める
 */
export class Tuner {
  readonly #chat: Chooser;
  /** 初めに指定する前に使っていたもの。選ぶのをやめた時に戻す。指定していなければnull */
  #own: { model: string; effort: string } | null = null;
  /** エフォートを指定する前の、モデルごとの値 */
  readonly #natural = new Map<string, string>();
  #forced = false;
  /** 全部の一覧を待った。1つしか選べないKiroで、応答のたびに待たない */
  #waited = false;

  constructor(chat: Chooser) {
    this.#chat = chat;
  }

  async apply({ own, standard }: Choice): Promise<void> {
    const wanted = own.model === '' ? standard.model : own.model;
    const has = (): boolean => this.#chat.offer?.items.some((m) => m.id === wanted) ?? false;
    if (wanted !== FOLLOW && this.#chat.offer !== null && !this.#waited) {
      await until(() => has() || (this.#chat.offer?.items.length ?? 0) > 1);
      this.#waited = true;
    }
    const { offer } = this.#chat;
    const { model, effort } = resolvePick(own, standard, offer?.items ?? null);
    if (model === '') {
      await this.#release();
      return;
    }
    if (offer === null) throw new Fail('このKiroでは、モデルを選べません', AGAIN);
    if (!has()) throw new Fail(`選んだモデル「${model}」が、今のKiroの一覧にありません`, AGAIN);
    this.#own ??= { model: offer.model, effort: offer.effort };
    await this.#model(model);
    if (effort === '') await this.#calm();
    else await this.#effort(effort);
  }

  /** モデルを変えると、選べるエフォートも変わるので、必ず先に決める */
  async #model(model: string): Promise<void> {
    if (this.#chat.offer?.model !== model) {
      await this.#chat.choose('model', model);
      const done = await until(() => this.#chat.offer?.model === model);
      if (!done) throw new Fail('Kiroが、選んだモデルに切り替わりませんでした', AGAIN);
    }
    if (!this.#forced) this.#natural.set(model, this.#chat.offer?.effort ?? '');
  }

  async #effort(effort: string): Promise<void> {
    const { offer } = this.#chat;
    if (offer?.effort === effort) return;
    if (offer?.levels.includes(effort) !== true) {
      throw new Fail(`選んだエフォート「${effort}」を、今のモデルでは使えません`, AGAIN);
    }
    this.#forced = true;
    await this.#chat.choose('effortLevel', effort);
    const done = await until(() => this.#chat.offer?.effort === effort);
    if (!done) throw new Fail('Kiroが、選んだエフォートに切り替わりませんでした', AGAIN);
  }

  /** 前に指定したエフォートが残っていれば、指定する前の値か、モデルの標準に戻す */
  async #calm(): Promise<void> {
    const { offer } = this.#chat;
    if (!this.#forced || offer === null) return;
    const item = offer.items.find((m) => m.id === offer.model);
    const natural = this.#natural.get(offer.model) ?? item?.standard ?? '';
    if (offer.levels.includes(natural)) await this.#effort(natural);
  }

  async #release(): Promise<void> {
    const own = this.#own;
    if (own === null) return;
    await this.#model(own.model);
    if (own.effort !== '') await this.#effort(own.effort);
    this.#own = null;
  }
}
