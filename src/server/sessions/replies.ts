// 返信先を、記録から引く。画面からは番号だけを受け取り、元の文と、何への答えかは、ここで決める。
import { askedNow, REQUEST_LABEL, requestState } from '../../shared/requests.ts';
import { canReply, messageTarget, turnTarget } from '../../shared/reply-to.ts';
import type { Target } from '../../shared/reply-to.ts';
import type { Plan, Project, Question, Turn } from '../../shared/types.ts';
import { quoted } from '../agents/lead-prompts.ts';
import type { Parts } from '../parts.ts';

export interface Replied extends Target {
  /** 計画のカードへの返信。短い承諾を、この計画への答えにする */
  plan?: string;
  /** 質問のカードへの返信。この質問への回答にする */
  question?: Question;
  /** 元の文の全体 */
  text: string;
}

export class Replies {
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#parts = parts;
  }

  /** 発言か、今出ているカードか、入れ替わる前の計画。このプロジェクトのメインセッションとの会話だけを探す */
  find(p: Project, id: string): Replied | null {
    const { core, overview, plans } = this.#parts;
    const m = core.store.get('msg', id);
    if (m !== undefined) {
      if (m.project !== p.id || (m.who !== 'main' && m.to !== 'main')) return null;
      return { ...messageTarget(m, core.tasksOf(p.id)), text: m.text };
    }
    const turn = overview.turnsOf(p).find((t) => t.id === id);
    if (turn !== undefined) return canReply(turn) ? this.#card(p, turn) : null;
    const old = plans.all(p.id).find((x) => x.id === id);
    if (old === undefined) return null;
    const gone = { id, label: '計画の承認', title: old.goal, since: old.since };
    return { ...turnTarget(gone), job: old.job, text: this.#planText(old) };
  }

  #card(p: Project, turn: Turn): Replied {
    const target = turnTarget(turn);
    const { core, plans } = this.#parts;
    const head = `${turn.label}: ${turn.title}`;
    if (turn.kind === 'plan') {
      const plan = plans.of(turn.id);
      return { ...target, plan: plan.id, text: `${turn.label}\n${this.#planText(plan)}` };
    }
    const question =
      turn.kind === 'question'
        ? askedNow(p).find((q) => turn.id === `${p.id}-question-${q.id ?? ''}`)
        : undefined;
    if (question !== undefined) {
      const { options } = question;
      const more = options.length === 0 ? '' : `\n選択肢: ${options.join('、')}`;
      return { ...target, question, text: `${head}${more}` };
    }
    const task = turn.task === null ? undefined : core.taskOf(turn.task);
    if (task === undefined) return { ...target, text: head };
    const said = [task.why, task.report?.question, task.report?.summary].find(
      (x) => x !== undefined && x !== '',
    );
    return { ...target, text: said === undefined ? head : `${head}\n${said}` };
  }

  #planText(plan: Plan): string {
    const name = (id: string | null, look: string | undefined): string =>
      this.#parts.core.findPlace(id)?.name ?? look ?? '';
    const steps = plan.steps.map(
      (s) => `- ${name(s.place, s.look?.name)}「${s.title}」: ${s.what}`,
    );
    return `計画「${plan.goal}」\n${steps.join('\n')}`;
  }

  /** Kiroに渡す引用。長い文は初めだけにする */
  quote(p: Project, { to, job, text }: Replied, numbered: boolean): string {
    const { jobs, overview } = this.#parts;
    const of = jobs.find(p, job);
    const state = of && REQUEST_LABEL[requestState(of, jobs.around(p), overview.turnsOf(p))];
    const about =
      of === undefined ? '' : `依頼${numbered ? ` ${of.id}` : ''}「${of.title}」（${state}）の、`;
    return quoted(to, about, text);
  }
}
