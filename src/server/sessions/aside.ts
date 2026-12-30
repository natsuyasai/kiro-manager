// メインセッションの会話の写しでする、別の相談。元の会話には混ざらず、ファイルも変えない。
import type { Aside, AsideSaid, Ops } from '../../shared/types.ts';
import { withoutBlocks } from '../../shared/replies.ts';
import type { Core } from '../common/core.ts';
import { must, reasonOf } from '../common/errors.ts';
import { mainId, random } from '../common/values.ts';
import type { Session } from '../kiro/acp.ts';
import type { Actor } from '../kiro/actors.ts';
import { Tuner } from '../kiro/offer.ts';
import type { Parts } from '../parts.ts';

const MAX_TEXT = 4000;
const MAX_ANSWER = 20_000;
const MAX_TALK = 40;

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

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  of(project: string): { aside?: Aside } {
    const going = this.#all.get(project);
    if (going === undefined) return {};
    // 写しは、元の会話と同じKiroの中にある
    return { aside: going.actor.agent.dead ? { ...going.view, state: 'over' } : going.view };
  }

  #put(going: Going, change: Partial<Aside>): void {
    going.view = { ...going.view, ...change };
    this.#core.touch();
  }

  async askAside({ project, text }: Ops['askAside']): Promise<void> {
    const p = this.#core.projectOf(project);
    const said = text.trim();
    must(said !== '', '相談の内容を入力してください。', 'text');
    must(said.length <= MAX_TEXT, `${MAX_TEXT}文字までにしてください。`, 'text');
    const old = this.#all.get(project);
    must(old?.view.state !== 'thinking', 'Kiroの返事を待っています。');
    must(
      old === undefined || !old.actor.agent.dead,
      '元の会話が新しくなったため、この相談は続けられません。閉じてから、始め直してください。',
    );
    const first = old === undefined;
    const going = old ?? (await this.#begin(project, p.dir));
    const talk: AsideSaid[] = [...going.view.talk, { who: 'me' as const, text: said }];
    this.#put(going, { state: 'thinking', talk: talk.slice(-MAX_TALK), why: '' });
    void this.#answer(project, going, first ? FIRST + said : said);
  }

  /** 今の会話の、最後までを写す */
  async #begin(project: string, cwd: string): Promise<Going> {
    const { actors } = this.#parts;
    const actor = actors.running.get(mainId(project));
    must(
      actor !== undefined && !actor.agent.dead && actor.session !== null,
      'メインセッションとの会話が、まだ始まっていません。先に、何か送信してください。',
    );
    must(
      !actor.busy && actor.packing === null,
      'メインセッションの応答が終わってから、始めてください。',
    );
    const session = await actors.forkMain(actor, cwd, () => this.#core.touch());
    const view: Aside = { id: random(), state: 'ready', talk: [], why: '' };
    const going: Going = { actor, session, tuner: new Tuner(session), view };
    this.#all.set(project, going);
    return going;
  }

  async #answer(project: string, going: Going, text: string): Promise<void> {
    going.actor.aside = true;
    try {
      const { pick } = this.#core.projectOf(project);
      await going.tuner.apply(this.#parts.models.choice(pick));
      const r = await going.session.prompt(text);
      const said = withoutBlocks(r.text).slice(0, MAX_ANSWER);
      const answer = said === '' ? '（本文なし）' : said;
      const talk = [...going.view.talk, { who: 'kiro' as const, text: answer }];
      this.#put(going, { state: 'ready', talk });
    } catch (e) {
      const why = `Kiroの返事を受け取れませんでした（${reasonOf(e)}）。`;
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
