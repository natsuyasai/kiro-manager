// メインセッションの会話の写しでする、別の相談。元の会話には混ざらず、ファイルも変えない。
import { ASIDE_BAR } from '../../shared/aside.ts';
import type { Aside, AsideBar, AsideSaid, Ops, ProjectView } from '../../shared/types.ts';
import { withoutBlocks } from '../../shared/replies.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { Core } from '../common/core.ts';
import { Bad, must, reasonOf, unable } from '../common/errors.ts';
import { mainId, random } from '../common/values.ts';
import type { Session } from '../agents/talk.ts';
import type { Actor } from '../agents/actors.ts';
import { Tuner } from '../agents/offer.ts';
import type { Parts } from '../parts.ts';

const MAX_TEXT = 4000;
const MAX_ANSWER = 20_000;
const MAX_TALK = 40;
/** 画面に渡す、分けられる返事の数。新しいほうから */
const MAX_FORKS = 100;

const FIRST = `ここからは、管理アプリが作った、この会話のコピーです。利用者が、元の会話とは別に相談しています。
- 元の会話には、ここでの話は伝わりません。
- ファイルの変更、コマンドの実行、作業の開始はしません。求めても、管理アプリがすべて拒否します。
- 管理アプリが読む枠は書かず、利用者にそのまま答えてください。

利用者から:
`;

interface Going {
  actor: Actor;
  session: Session;
  tuner: Tuner;
  view: Aside;
}

export class Asides {
  readonly #core: Core;
  readonly #parts: Parts;
  /** 起動している間だけ覚える */
  readonly #all = new Map<string, Going>();

  /** 返事ごとの、Kiroの番号。会話が新しくなると、使えなくなる */
  readonly #marks = new Map<
    string,
    { session: Session; compacted: number; at: Map<string, string> }
  >();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 終わったばかりの応答の番号を、会話に残した返事に結び付ける */
  mark(project: string, message: string, session: Session): void {
    if (session.ended === '') return;
    const old = this.#marks.get(project);
    // Kiroが会話をまとめると、それより前には戻れない
    const { compacted } = session;
    const same = old?.session === session && old.compacted === compacted;
    const at = same ? old.at : new Map<string, string>();
    if ([...at.values()].includes(session.ended)) return;
    at.set(message, session.ended);
    this.#marks.set(project, { session, compacted, at });
  }

  /** 今の会話の中の、そこから分けられる返事 */
  #from(project: string): ReadonlyMap<string, string> {
    const marks = this.#marks.get(project);
    const actor = this.#parts.actors.running.get(mainId(project));
    if (marks === undefined || actor === undefined || actor.agent.dead) return new Map();
    const same = actor.session === marks.session && marks.session.compacted === marks.compacted;
    return same ? marks.at : new Map();
  }

  /** 今の会話から、新しい相談を始められない理由 */
  #bar(project: string): AsideBar | null {
    const actor = this.#parts.actors.running.get(mainId(project));
    if (actor === undefined || actor.agent.dead)
      return this.#core.projectOf(project).started ? 'asleep' : 'none';
    // 起動の途中も、初めの応答が終わるまで待つ
    return actor.session === null || actor.busy || actor.fresh || actor.packing !== null
      ? 'busy'
      : null;
  }

  of(project: string): Pick<ProjectView, 'aside' | 'asideBar' | 'forks'> {
    const ids = [...this.#from(project).keys()].slice(-MAX_FORKS);
    const bar = this.#bar(project);
    const forks = {
      ...(ids.length === 0 ? {} : { forks: ids }),
      ...(bar === null ? {} : { asideBar: bar }),
    };
    const going = this.#all.get(project);
    if (going === undefined) return forks;
    // 写しは、元の会話と同じKiroの中にある
    return {
      ...forks,
      aside: going.actor.agent.dead ? { ...going.view, state: 'over' } : going.view,
    };
  }

  #put(going: Going, change: Partial<Aside>): void {
    going.view = { ...going.view, ...change };
    this.#core.touch();
  }

  async askAside({ project, text, from }: Ops['askAside']): Promise<void> {
    const p = this.#core.projectOf(project);
    const said = text.trim();
    must(said !== '', '相談の内容を入力してください。', 'text');
    must(said.length <= MAX_TEXT, `${MAX_TEXT}文字までにしてください。`, 'text');
    // 会話を写せないツールでは、ツールに頼む前に断る
    const tool = this.#parts.actors.running.get(mainId(project))?.tool ?? this.#core.toolOf(p);
    must(TOOLS[tool].can.aside, `${unable(TOOLS[tool].name)}。`);
    const old = this.#all.get(project);
    must(old?.view.state !== 'thinking', '返事を待っています。');
    must(
      old === undefined || !old.actor.agent.dead,
      '元の会話が新しくなったため、この相談は続けられません。「相談を終わらせる」を押してから、始め直してください。',
    );
    const first = old === undefined;
    const going = old ?? (await this.#begin(project, p.dir, from));
    const talk: AsideSaid[] = [...going.view.talk, { who: 'me' as const, text: said }];
    this.#put(going, { state: 'thinking', talk: talk.slice(-MAX_TALK), why: '' });
    void this.#answer(project, going, first ? FIRST + said : said);
  }

  /** 今の会話の、最後までか、選んだ返事までを写す */
  async #begin(project: string, cwd: string, from?: string): Promise<Going> {
    const { actors } = this.#parts;
    const actor = actors.running.get(mainId(project));
    const bar = this.#bar(project);
    if (bar !== null || actor === undefined) throw new Bad(ASIDE_BAR[bar ?? 'asleep']);
    const at = from === undefined ? '' : this.#from(project).get(from);
    must(at !== undefined, 'この返事の会話は、もう新しくなったため、ここからは分けられません。');
    const session = await actors.forkMain(actor, cwd, () => this.#core.touch(), at);
    const view: Aside = { id: random(), state: 'ready', talk: [], why: '' };
    const going: Going = { actor, session, tuner: new Tuner(session), view };
    this.#all.set(project, going);
    return going;
  }

  async #answer(project: string, going: Going, text: string): Promise<void> {
    going.actor.aside = true;
    try {
      const picked = this.#parts.models.pickAt(this.#core.projectOf(project), going.actor.tool);
      await going.tuner.apply(picked);
      const r = await going.session.prompt(text);
      const said = withoutBlocks(r.text).slice(0, MAX_ANSWER);
      const answer = said === '' ? '（本文なし）' : said;
      const talk = [...going.view.talk, { who: 'kiro' as const, text: answer }];
      this.#put(going, { state: 'ready', talk });
    } catch (e) {
      const why = `返事を受け取れませんでした（${reasonOf(e)}）。`;
      this.#put(going, { state: 'failed', why });
    } finally {
      going.actor.aside = false;
      going.actor.used = Date.now();
    }
  }

  closeAside({ project }: Ops['closeAside']): void {
    const going = this.#all.get(project);
    this.#all.delete(project);
    if (going !== undefined && !going.actor.agent.dead) going.session.cancel();
    this.#core.touch();
  }
}
