// ワークフローを使う作業の、1回分のやり取り。応答が先に終わっても、ワークフローが終わるまで報告を受け取らない。
import { setTimeout as sleep } from 'node:timers/promises';
import { END_FLOW, flowEnded } from '../../shared/states.ts';
import type { FlowRun, Task } from '../../shared/types.ts';
import { Fail, found } from '../common/errors.ts';
import { random } from '../common/values.ts';
import { enter, noteUse } from '../agents/actors.ts';
import type { Actor } from '../agents/actors.ts';
import type { Session } from '../agents/talk.ts';
import { again, readReport } from '../agents/blocks.ts';
import type { ReadReport, Unread } from '../agents/blocks.ts';
import { joined, spoken } from '../agents/spoken.ts';
import type { Spoken } from '../agents/spoken.ts';
import { flowCutNote, flowEndedNote, NOT_APPROVED } from '../agents/flow-prompts.ts';
import type { Flows } from '../agents/kiro/flows.ts';

const LATE_MS = Number(process.env['KM_LATE_MS'] ?? 4000);
/** 知らせがこれだけ届かなければ、様子をKiroに聞く。終わりの合図を取りこぼした時のため */
const FLOW_MS = Number(process.env['KM_FLOW_MS'] ?? 30_000);
/** 話し終わりの合図が来なくても、これだけ静かなら終わったとみなす */
const SILENT_MS = Number(process.env['KM_SILENT_MS'] ?? 60_000);
/** 承認を待たずに始めることを、続けて許す回数 */
const MAX_REFUSALS = 2;
const TICK_MS = 50;

export interface Talked extends Spoken {
  read: ReadReport | Unread;
  open: number;
}

/** 条件に合うか、時間が過ぎるまで待つ。Kiroが終わったら、その理由で失敗にする */
async function until(actor: Actor, ms: number, ok: () => boolean): Promise<void> {
  for (const start = Date.now(); !ok() && Date.now() - start < ms;) {
    await sleep(TICK_MS);
    if (actor.agent.reason !== null) throw actor.agent.reason;
  }
}

/** まだ終わっていないコマンドの数。段のセッションも渡せば、段の分も数える */
const openCommands = (sessions: readonly Session[]): number =>
  sessions
    .flatMap((s) => s.allTools())
    .filter((t) => t['kind'] === 'execute')
    .filter((t) => t['status'] === 'in_progress' || t['status'] === 'pending').length;

/** コマンドが動いている間は、知らせが届かないのが普通なので、長く待つ。終わりの知らせを取りこぼした時のために、上限は付ける */
const WORK_TIMES = 10;
const silentFor = (session: Session): number =>
  openCommands([session]) > 0 ? SILENT_MS * WORK_TIMES : SILENT_MS;

/**
 * 黙っている長さを測る。Kiroが話している途中で、許可のカードが利用者の答えを待っている間は、数えずにnullを返す。
 * 話し終わった後に残ったカードは、答える相手がもういないので、待たない
 */
function silence(session: Session): () => number | null {
  let from = Date.now();
  return () => {
    if (session.asking && session.talking) {
      from = Date.now();
      return null;
    }
    return Date.now() - Math.max(session.last, from);
  };
}

/**
 * 応答の外で話し始めるのを少し待ち、話し終わるまで待つ。
 * 本物のKiroは、ワークフローが終わるとすぐに、自分から結果を確かめ始める。その途中で許可を求めることもある。
 * 答えを待っている間は、静かでも終わったとみなさない
 */
async function quiet(actor: Actor, session: Session): Promise<void> {
  const still = silence(session);
  await until(actor, Infinity, () => {
    const ms = still();
    if (ms === null) return false;
    return ms >= silentFor(session) || (!session.talking && ms >= LATE_MS);
  });
}

/**
 * 文を渡してよくなるまで待つ。
 * Kiroが自分から話している途中や、許可の答えを待っている途中に文を渡すと、Kiroはしていたことをやめてしまい、答える相手のいないカードが残る
 */
async function free(actor: Actor, session: Session): Promise<void> {
  const still = silence(session);
  await until(actor, Infinity, () => {
    const ms = still();
    if (ms === null) return false;
    return !session.talking || ms >= silentFor(session);
  });
}

/** 終わるか、返事を待って止まるまで待つ */
async function settled(actor: Actor, flows: Flows): Promise<void> {
  const running = (): boolean => flows.run?.state === 'running';
  while (running()) {
    await until(actor, FLOW_MS, () => !running());
    if (!running() || Date.now() - flows.last < FLOW_MS) continue;
    try {
      flows.sync(await actor.agent.inspectFlow(flows.run?.id ?? ''));
    } catch {
      // 聞けなければ、知らせを待ち続ける。長く静かなら、画面に注意が出る
      if (actor.agent.reason !== null) throw actor.agent.reason;
      flows.sync(null);
    }
  }
}

const isPaused = (flows: Flows): boolean => flows.run?.state === 'paused';

/** 止まっている段の質問を、作業からの質問として見せる */
function questionOf(run: FlowRun, note = ''): ReadReport {
  const step = run.steps.find((s) => s.state === 'paused')?.title ?? run.name;
  const report = {
    status: 'question',
    summary: `${note}ワークフローの段「${step}」が、回答を待っています。`,
    question: run.question === '' ? 'ワークフローが止まりました。どう進めますか？' : run.question,
    options: [END_FLOW],
  } as const;
  return { ok: true, body: '', report: { ...report, options: [...report.options] } };
}

/** 止まっているワークフローに回答する。進み始めたらnull、終わらせたら次にKiroへ渡す文を返す */
async function reply(actor: Actor, run: FlowRun, text: string): Promise<string | null> {
  const { agent, flows } = actor;
  if (text.trim() === END_FLOW) {
    await agent.cancelFlow(run.id);
    await until(actor, LATE_MS, () => !flows.active);
    flows.close();
    return flowCutNote(flows.run ?? run);
  }
  if (run.asker !== '') {
    // 応答は段が終わるまで返らないことがある。進み始めたかどうかは、知らせで見る
    agent.replyStep(run.asker, text).catch(() => undefined);
    await until(actor, LATE_MS, () => !isPaused(flows));
  }
  if (isPaused(flows)) {
    await agent.resumeFlow(run.id).catch(() => undefined);
    await until(actor, LATE_MS, () => !isPaused(flows));
  }
  return null;
}

/** ruleは、合言葉を入れた、報告の書き方 */
export async function talkWithFlow(
  actor: Actor,
  task: Task,
  order: string,
  rule: (key: string) => string,
): Promise<Talked> {
  const { agent, flows } = actor;
  const session = found(actor.session, '会話が始まっていません。');
  const said: Spoken[] = [];
  const end = (read: ReadReport | Unread): Talked => ({
    read,
    ...joined(said, '\n\n――――――\n\n'),
    open: openCommands([session, ...agent.steps]),
  });
  let ask: string | null = order;
  let refused = flows.refusals;
  let tries = 0;
  let retried = false;
  actor.busy = true;
  actor.fresh = false;
  try {
    // ワークフローを使わない作業と同じに、選んだモデルとエフォートに合わせてから、文を渡す
    enter(actor, 'model');
    await actor.tune();
    noteUse(actor);
    enter(actor, 'reply');
    const { run } = flows;
    if (run !== null && run.state === 'paused') {
      ask = await reply(actor, run, order);
      if (ask === null && isPaused(flows)) return end(questionOf(run, '再開できませんでした。'));
    }
    for (;;) {
      let last = '';
      if (ask !== null) {
        await free(actor, session);
        actor.key = random();
        actor.live = '';
        const going = session.prompt(ask + rule(actor.key));
        actor.onTurn?.();
        const r = await going;
        if (r.cancelled && !actor.cut) throw new Fail('応答が取り消された');
        last = r.text;
        said.push(spoken(session));
        ask = null;
        // 始まりの知らせが、応答の終わりより少し遅れることがある
        await until(actor, LATE_MS, () => task.flow?.approved !== true || flows.refusals > refused);
        if (flows.refusals > refused) {
          refused = flows.refusals;
          if (++tries > MAX_REFUSALS) {
            throw new Fail('承認していないワークフローを、続けて始めようとした');
          }
          ask = NOT_APPROVED;
          continue;
        }
      }
      if (flows.run !== null && flows.active) {
        await settled(actor, flows);
        const from = session.text.length;
        await quiet(actor, session);
        // Kiroが自分で段に答えて、また進み始めることがある
        if (flows.run.state === 'running') continue;
        if (!flowEnded(flows.run.state)) return end(questionOf(flows.run));
        const late = session.text.slice(from);
        said.push(spoken(session, from));
        const read = readReport(late, actor.key);
        if (read.ok) return end(read);
        ask = flowEndedNote(flows.run);
        continue;
      }
      const read = readReport(last, actor.key, true);
      if (read.ok || retried || actor.cut) return end(read);
      retried = true;
      ask = again(read, '');
    }
  } finally {
    actor.busy = false;
    enter(actor, null);
    actor.used = Date.now();
    actor.live = '';
    noteUse(actor);
  }
}
