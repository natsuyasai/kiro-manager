// 実行中のセッションに送られた指示。作業を止めずに渡し、Kiroが読むまでは、渡したことにしない。
import type { Order, OrderWay, Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import type { Actor } from '../agents/actors.ts';
import type { Session } from '../agents/talk.ts';
import { spoken } from '../agents/spoken.ts';
import type { Parts } from '../parts.ts';

const FROM: Record<Order['who'], string> = { user: '利用者', lead: 'メインセッション' };

/** 応答の途中に渡す文。番号で見分けるので、同じ内容の指示が続いても、読まれた分だけを済みにできる */
export const midway = ({ id, who, text, step }: Order): string =>
  `${FROM[who]}からの追加の指示（${id}）です。今の作業を続けながら取り入れてください。${step === undefined ? '返答の最後に付ける枠の決まりは、変わりません。' : ''}\n${text}`;

/** 応答の後に、次の文としてまとめて渡す */
const listed = (orders: readonly Order[]): string =>
  orders
    .map(({ who, text, step }) =>
      who === 'user' && step === undefined
        ? text
        : `（${FROM[who]}から${step === undefined ? '' : `、段「${step}」へ`}）\n${text}`,
    )
    .join('\n\n');

export const afterward = (orders: readonly Order[]): string =>
  `利用者からの追加の指示です。これまでの内容に加えて進め、もう一度報告してください。\n${listed(orders)}`;

export const interrupted = (orders: readonly Order[]): string =>
  `次の指示をすぐに伝えるため、利用者が今の応答を途中で止めました。途中までの変更は、そのまま残っています。今の様子を確かめてから、これまでの内容に次の指示を加えて進め、報告してください。\n${listed(orders)}`;

/** 止めた応答の中で、指示はもう読まれていた。渡す指示は残っていないが、報告もないので、続きを頼む */
export const READ_BEFORE_CUT =
  '次の指示をすぐに伝えるため、利用者が今の応答を途中で止めました。追加の指示は、止める前にもう届いています。途中までの変更は、そのまま残っています。今の様子を確かめてから、その指示を取り入れて続きを進め、報告してください。';

export class Orders {
  readonly #core: Core;
  readonly #parts: Parts;
  /** Kiroに渡して、答えを待っている指示 */
  readonly #passing = new Set<string>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  give(t: Task, who: Order['who'], text: string, step?: string): void {
    const to = step === undefined ? {} : { step };
    const id = this.#core.log(t.project, who, t.id, text, { way: 'wait', ...to });
    this.#sessionOf(t, step)?.note(id);
    const order: Order = { id, text, who, ...to };
    this.#core.setTask(t, { orders: [...(t.orders ?? []), order] });
    void this.#pass(t, order);
  }

  /** 応答が始まった。それまでに書かれた分も、終わるのを待たせずに渡す */
  started(t: Task): void {
    for (const o of t.orders ?? []) if (o.step === undefined) void this.#pass(t, o);
  }

  waiting(t: Task): boolean {
    return (t.orders ?? []).length + (t.queued ?? []).length > 0;
  }

  /** まだ読まれていない分をすべて取り出し、渡したことにする */
  take(t: Task, way: OrderWay): Order[] {
    const orders = t.orders ?? [];
    for (const o of orders) this.#core.delivered(o.id, way);
    // 2.19までの版が残した分には、会話の記録がない
    const old = (t.queued ?? []).map((text): Order => ({ id: '', who: 'user', text }));
    this.#core.setTask(t, { orders: [], queued: [] });
    return [...old, ...orders];
  }

  #actorOf(t: Task): Actor | undefined {
    const actor = this.#parts.actors.running.get(t.id);
    return actor?.agent.dead === true ? undefined : actor;
  }

  /** 今話しているセッション。話していなければ、途中で渡す相手はいない */
  #sessionOf(t: Task, step: string | undefined): Session | undefined {
    const actor = this.#actorOf(t);
    if (step === undefined) return actor?.session?.turn === true ? actor.session : undefined;
    const running = actor?.flows.run?.steps.find((s) => s.id === step)?.state === 'running';
    return running ? actor.agent.steps.findLast((x) => actor.flows.idOf(x.id) === step) : undefined;
  }

  async #pass(t: Task, order: Order): Promise<void> {
    const { id, step } = order;
    const actor = this.#actorOf(t);
    const session = this.#sessionOf(t, step);
    if (actor === undefined || session === undefined || this.#passing.has(id)) return;
    // 「すぐに渡す」で止めている間に書かれた指示は、止まった後の文に、まとめて入れる
    if (actor.cut) return;
    this.#passing.add(id);
    const took = await session.steer(midway(order), () => this.#read(t, id));
    this.#passing.delete(id);
    // 段は、渡す間に終わることがある。受け取れるかどうかは、作業の会話で決める
    if (took || step === undefined) actor.steers = took;
    if (took && this.#has(t, id)) this.#core.delivered(id, 'sent');
    this.#core.touch();
  }

  #has(t: Task, id: string): boolean {
    return (t.orders ?? []).some((o) => o.id === id);
  }

  #read(t: Task, id: string): void {
    // 応答の後にもう渡した分は、変えない
    if (!this.#has(t, id)) return;
    this.#core.setTask(t, { orders: (t.orders ?? []).filter((o) => o.id !== id) });
    this.#core.delivered(id, 'steer');
  }

  /** 段の会話を、記録に残す */
  keepSteps(t: Task, actor: Actor): void {
    for (const s of actor.agent.steps) {
      const step = actor.flows.idOf(s.id);
      const { raw, marks, thought } = spoken(s);
      if (step === '' || (raw.trim() === '' && marks.length === 0)) continue;
      this.#core.log(t.project, `${t.id}:${step}`, 'manager', raw, {
        task: t.id,
        step,
        marks,
        thought,
      });
      s.clear();
    }
  }
}
