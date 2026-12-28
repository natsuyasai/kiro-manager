// メインセッション。依頼と出来事を渡し、提案を受け取る。
import fs from 'node:fs';
import path from 'node:path';
import { jobTitle } from '../../shared/names.ts';
import { currentJob, isOpen, lastJob } from '../../shared/states.ts';
import type { GuidePart, Job, Ops, Project, Task } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Fail, must, reasonOf } from '../common/errors.ts';
import { mainId, now } from '../common/values.ts';
import type { Actor } from '../kiro/actors.ts';
import { managerRule, readManager } from '../kiro/blocks.ts';
import type { Action } from '../kiro/blocks.ts';
import { planNow } from '../kiro/lead-prompts.ts';
import { mainChange, mainHandover, mainParts, OWN_PARTS } from '../kiro/prompts.ts';
import type { Parts } from '../parts.ts';

const FROM_USER = '利用者から:\n';
const isFromUser = (text: string): boolean => text.startsWith(FROM_USER);

/** メインセッションの提案のうち、作業の記録にそのまま入れる分 */
const pick = (
  { kind, title, goal, done, flow }: Action & { type: 'start' },
  job: Job | undefined,
): Pick<Task, 'kind' | 'title' | 'goal' | 'done'> & Pick<Partial<Task>, 'job' | 'flow'> => ({
  kind,
  title,
  goal,
  done,
  ...(flow ? { flow: { approved: false, run: null } } : {}),
  ...(job === undefined ? {} : { job: job.id }),
});

/** .kiroのsteeringとspecsにある文書を、見出しつきで並べる */
function listDocs(root: string, max = 60): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return;
      const at = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(at);
      else if (e.isFile() && e.name.endsWith('.md')) {
        const text = fs.readFileSync(path.join(root, at), 'utf8').slice(0, 4000);
        const title = /^#+\s*(.+)$/m.exec(text)?.[1] ?? '';
        out.push(`  - ${at}${title === '' ? '' : `（${title.slice(0, 60)}）`}`);
      }
    }
  };
  walk('.kiro/steering');
  walk('.kiro/specs');
  return out;
}

export class MainSession {
  readonly #core: Core;
  readonly #parts: Parts;
  /** 応答が終わったら、続けて文を渡すプロジェクト */
  readonly #awake = new Set<string>();

  /** それぞれの会話に、最後に渡した利用者の指示 */
  readonly #told = new WeakMap<Actor, string>();

  /** 今の応答が、どの依頼のものか */
  readonly #turns = new Map<string, Job | undefined>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** 会話の初めに渡す文の部分 */
  parts(p: Project): GuidePart[] {
    const places = this.#core.placesOf(p.id).map((place) => ({ place, docs: listDocs(place.dir) }));
    return mainParts(p, places, this.#core.settings().max, this.#parts.lead.leads(p));
  }

  #intro(p: Project): string {
    return this.#parts.guides.fill('main', this.parts(p));
  }

  #handover(p: Project): string {
    const tasks = this.#core
      .tasksOf(p.id)
      .filter((t) => t.state !== 'dropped' && t.own !== true)
      .slice(-30)
      .map((task) => ({ task, place: this.#core.placeName(task) }));
    const talk = this.#core.messages(
      (m) => m.project === p.id && (m.who === 'main' || (m.who === 'user' && m.to === 'main')),
      20,
    );
    const plan = this.#parts.plans.going(p.id);
    const name = (id: string | null): string => this.#core.store.get('place', id ?? '')?.name ?? '';
    const planned = plan === undefined ? '' : planNow(plan, this.#parts.plans.tasks(plan), name);
    const past = [planned, this.#parts.own.outline(p)].filter((x) => x !== '').join('\n\n');
    return mainHandover(this.#intro(p), p.agreement, tasks, talk, past);
  }

  /**
   * 出来事はためておき、メインセッションの手が空いた時にまとめて渡す。
   * Kiroには番号の入ったtextを、画面には利用者が見て分かるshownを残す
   */
  inform(
    project: string,
    text: string,
    shown: string,
    hold = false,
    about: { task?: string; asked?: string; quiet?: boolean } = {},
  ): void {
    const p = this.#core.projectOf(project);
    this.#core.setProject(p, { inbox: [...p.inbox, text] });
    if (shown !== '') this.#core.log(project, 'manager', 'main', shown, about);
    if (about.asked !== undefined) this.#parts.lead.heard(p);
    // 計画を止めている間は、利用者の文だけで起こす。出来事は、再開した時にまとめて渡す
    if (!hold && this.#parts.plans.going(project)?.state !== 'paused') this.#wake(project);
  }

  /** 作業の出来事を伝える。利用者が直接始めた作業では、メインセッションを起こさず、次に動く時にまとめて渡す */
  report(
    t: Task,
    text: string,
    shown: string,
    { hold = false, asked }: { hold?: boolean; asked?: string } = {},
  ): void {
    this.inform(t.project, text, shown, hold || t.direct === true, {
      task: t.id,
      ...(asked === undefined ? {} : { asked }),
      ...(t.led === true && asked === undefined ? { quiet: true } : {}),
    });
  }

  /**
   * 利用者の文を受けた後の依頼。前の依頼の作業が残っている間、メインセッションが考えている間、質問への答えは、
   * 同じ依頼の続きとみなす。まだ作業のない依頼は、新しい文で題名を付け直す
   */
  #jobsAfter(p: Project, text: string, fresh: boolean): Job[] {
    const jobs = p.jobs ?? [];
    const tasks = this.#core.tasksOf(p.id);
    const title = jobTitle(text);
    const started: Job[] = [...jobs, { id: `k${this.#core.store.next('job')}`, title }];
    if (currentJob(p, tasks, this.#parts.plans.all(p.id)) !== null) return fresh ? started : jobs;
    const last = lastJob(p);
    const mine = tasks.filter((t) => t.job !== undefined && t.job === last?.id);
    if (last !== undefined && mine.length === 0) {
      return jobs.map((j) => (j === last ? { ...j, title } : j));
    }
    return started;
  }

  say({ project, text, fresh = false, plan }: Ops['say']): void {
    const p = this.#core.projectOf(project);
    must(text.trim() !== '', '内容を入力してください。', 'text');
    this.#parts.lead.heard(p);
    this.#core.log(project, 'user', 'main', text.trim());
    const did = plan === undefined ? null : this.#parts.plans.replied(p, plan, text);
    if (did === 'did') return;
    if (did === 'folder') {
      const why = '初めて使うフォルダがあるため、カードのボタンで承認してください。';
      this.#core.log(project, 'manager', 'main', why);
      return;
    }
    const [question = null, ...more] = p.question === null ? [] : (p.more ?? []);
    this.#parts.lead.settle(project);
    this.#core.setProject(p, {
      jobs: this.#jobsAfter(p, text, fresh),
      question,
      more,
      finish: null,
      hidden: false,
      main: p.main === 'stopped' ? 'idle' : p.main,
      inbox: [...p.inbox, `${FROM_USER}${text.trim()}`],
    });
    this.#wake(project);
  }

  /** 届いた文をすぐに渡す。応答中なら、終わった後に続けて渡す */
  #wake(id: string): void {
    this.#awake.add(id);
    void this.#pump(id);
  }

  async #pump(id: string): Promise<void> {
    const p = this.#core.projectOf(id);
    if (this.#core.closing || this.#core.ending.has(id)) return;
    if (p.hidden || p.main !== 'idle' || p.inbox.length === 0) return;
    if (!this.#parts.lead.mayThink(p, p.inbox.some(isFromUser))) return;
    this.#awake.delete(id);
    const batch = [...p.inbox];
    // 応答の間に新しい依頼が届いても、この応答の提案は、今の依頼のものにする
    const job = lastJob(p);
    this.#turns.set(id, job);
    this.#core.setProject(p, { main: 'running', mainWhy: '' });
    try {
      const { actor, text } = await this.#mainActor(p, batch.join('\n\n'));
      const tasks = this.#core.tasksOf(id);
      const known = {
        places: this.#core.placesOf(id).map((x) => x.name),
        open: tasks.filter((t) => isOpen(t.state)).map((t) => t.id),
        closed: tasks
          .filter(
            (t) =>
              t.own !== true && (t.state === 'done' || (t.led === true && t.state === 'ready')),
          )
          .map((t) => t.id),
        lead: this.#parts.lead.leads(p),
      };
      const rule = (key: string): string => managerRule(key, known.lead);
      const { read, raw } = await this.#parts.actors.converse(actor, text, rule, (t, key) =>
        readManager(t, key, known),
      );
      this.#core.setProject(p, { inbox: p.inbox.slice(batch.length) });
      this.#parts.own.settle(p);
      if (read.ok) {
        const { body, actions } = read;
        // することだけを書いた返答は、その記録が会話に残る
        if (body !== '' || actions.length === 0) {
          const quiet = body === '' && known.lead;
          this.#core.log(id, 'main', 'user', body === '' ? '（本文なし）' : body, { quiet });
        }
        for (const a of actions) await this.#parts.lead.act(p, a, job);
      } else {
        const bad =
          'メインセッションの返信を正しく読み取れませんでした。受け取った全文を表示しています。続ける時は、もう一度依頼を送信してください。';
        this.#core.log(id, 'main', 'user', raw, { bad });
      }
      this.#core.setProject(p, { main: 'idle' });
      // 後で伝えればよいものだけが残っている時は、起こさない。起こすと、同じ失敗を繰り返して止まらなくなる
      if (this.#awake.has(id)) void this.#pump(id);
    } catch (e) {
      await this.#parts.actors.stopActor(mainId(id));
      this.#parts.own.settle(p);
      this.#core.setProject(p, { main: 'stopped', mainWhy: reasonOf(e) });
    }
  }

  /** メインセッションの会話。なければ始めて、これまでの経過を文に足す */
  async #mainActor(p: Project, text: string): Promise<{ actor: Actor; text: string }> {
    const id = mainId(p.id);
    const old = this.#parts.actors.running.get(id);
    const own = this.#parts.guides.fill('main', OWN_PARTS);
    if (old !== undefined && !old.agent.dead) {
      if (this.#told.get(old) === own) return { actor: old, text };
      this.#told.set(old, own);
      const shown = '変更した指示を、メインセッションに渡しました。';
      this.#core.log(p.id, 'manager', 'main', shown);
      return { actor: old, text: `${mainChange(own)}\n\n${text}` };
    }
    await this.#parts.actors.stopActor(id);
    if (!fs.existsSync(p.dir)) throw new Fail('プロジェクトのフォルダが見つからない', p.dir);
    const who = { actor: id, project: p.id, label: 'メインセッション' };
    const actor = await this.#parts.actors.startActor(id, p.dir, {
      pick: () => this.#parts.models.choice(this.#core.projectOf(p.id).pick),
      onUse: (used) => this.#core.setProject(p, { used }),
      onAsk: async (tool) => {
        const { own } = this.#parts;
        const { keep, safe } = own.keepFor(p, this.#turns.get(p.id), tool);
        const fences = own.fences(p);
        // ワークスペースと重なる所では、作業の変更まで元に戻しかねない
        const scope = {
          root: p.dir,
          edits: safe ? 'free' : 'ask',
          fences,
          noBackup: !safe || fences.length > 0,
          reads: this.#readable(p),
        } as const;
        return await this.#parts.permits.decide(who, scope, p.dir, tool, keep);
      },
      onDone: (tool) => this.#parts.own.wrote(p, tool),
    });
    const head = p.started
      ? `${this.#handover(p)}\n\n続けて、次の連絡に対応してください。`
      : this.#intro(p);
    this.#told.set(actor, own);
    this.#core.setProject(p, { started: true });
    return { actor, text: `${head}\n\n${text}` };
  }

  /** メインセッションが、聞かずに読んでよいフォルダ。利用者が使用を許可した所と、その作業用コピー */
  #readable(p: Project): string[] {
    const areas = this.#core.store.all('area', (a) => a.project === p.id && !a.gone);
    return [...this.#core.placesOf(p.id), ...areas].map((x) => x.dir);
  }

  /** メインセッションの頼みを、利用者が確かめる案にする。使えない場所なら、案にせず理由を返す */
  async propose(p: Project, a: Action & { type: 'start' }, job: Job | undefined): Promise<boolean> {
    const at = await this.#parts.places.whereIs(p, a.place);
    if (typeof at === 'string') {
      const text = `「${a.title}」は開始できません。フォルダ ${a.place}: ${at}`;
      this.#parts.lead.refuse(p, text, `作業${text}`);
      return false;
    }
    this.#parts.starts.newTask(p, { ...pick(a, job), ...at, after: a.after });
    return true;
  }

  resumeMain({ project }: Ops['resumeMain']): void {
    const p = this.#core.projectOf(project);
    must(p.main === 'stopped', 'メインセッションは停止していません。');
    const ask = '会話を引き継ぎました。今の状況を短くまとめ、次に要ることがあれば頼んでください。';
    this.#core.log(project, 'manager', 'main', 'メインセッションを再開しました。', {
      asked: p.mainAt ?? now(),
    });
    this.#parts.lead.heard(p);
    this.#core.setProject(p, {
      main: 'idle',
      mainWhy: '',
      inbox: p.inbox.length > 0 ? p.inbox : [ask],
    });
    this.#wake(project);
  }

  async stopMain({ project }: Ops['stopMain']): Promise<void> {
    await this.#parts.actors.stopActor(mainId(project));
  }

  keepGoing({ project }: Ops['keepGoing']): void {
    const p = this.#core.projectOf(project);
    if (p.finish === null) return;
    this.#core.log(project, 'manager', 'main', `依頼の完了を確認済みにしました: ${p.finish}`, {
      asked: p.mainAt ?? now(),
    });
    this.#core.setProject(p, { finish: null });
    this.#parts.lead.settle(project);
  }
}
