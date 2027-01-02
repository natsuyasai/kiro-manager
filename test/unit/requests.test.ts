import { test as prop } from '@fast-check/vitest';
import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { inTurn } from '../../src/server/sessions/queue.ts';
import { fromUser, isFromUser } from '../../src/server/agents/lead-prompts.ts';
import {
  agreementFor,
  askedNow,
  byState,
  isBlank,
  isOpenJob,
  isRunning,
  outcomes,
  pressing,
  questionLabel,
  questionsOf,
  REQUEST_LABEL,
  requestState,
  withNewQuestion,
  withQuestions,
} from '../../src/shared/requests.ts';
import type { Around } from '../../src/shared/requests.ts';
import type { Agreement, Job, Question, RequestState, Task, Turn } from '../../src/shared/types.ts';
import { text } from './arbitraries.ts';

const STATES = Object.keys(REQUEST_LABEL) as RequestState[];
const job: Job = { id: 'k1', title: '配送日' };
const work = (o: Partial<Task> = {}): Around['tasks'][number] => ({
  state: 'running',
  job: 'k1',
  checking: false,
  ...o,
});
const around = (o: Partial<Around> = {}): Around => ({
  project: { jobs: [job], question: null },
  tasks: [],
  plans: [],
  ...o,
});
const question = fc.record({
  text,
  options: fc.constant<string[]>([]),
  id: fc.string(),
  job: fc.constantFrom('k1', 'k2', 'k3'),
});

type Mine = Pick<Turn, 'job' | 'kind' | 'calm'>;
const state = (o: Partial<Around>, turns: Mine[] = []): RequestState =>
  requestState(job, around(o), turns);
const made = (id: string, of?: string): Agreement => ({
  id,
  task: '',
  place: '',
  placeName: '',
  version: '',
  files: [],
  at: '',
  ...(of === undefined ? {} : { job: of }),
});

describe('質問', () => {
  prop.prop([fc.array(question)])('記録に入れて読み直しても、順番も数も変わらない', (all) => {
    expect(questionsOf(withQuestions(all))).toEqual(all);
  });
  prop.prop([fc.array(question)])(
    '今答えてほしいのは、1つの依頼につき、いちばん古い1つだけ',
    (all) => {
      const now = askedNow(withQuestions(all));
      expect(new Set(now.map((q) => q.job)).size).toBe(now.length);
      const oldest = (q: Question): Question | undefined => all.find((x) => x.job === q.job);
      expect(now.every((q) => q === oldest(q))).toBe(true);
      expect(new Set(all.map((q) => q.job)).size).toBe(now.length);
    },
  );
});

describe('質問を足す', () => {
  const q = (id: string, by?: 'app'): Question => ({
    text: id,
    options: [],
    id,
    ...(by === undefined ? {} : { by }),
  });
  const ids = (all: readonly Question[]): string[] => all.map((x) => x.id ?? '');
  test('上限までは、そのまま後ろに足す', () => {
    expect(ids(withNewQuestion([q('a'), q('b')], q('c'), 3))).toEqual(['a', 'b', 'c']);
  });
  test('上限を超えたら、新しい質問を残して、いちばん古いものを捨てる', () => {
    expect(ids(withNewQuestion([q('a'), q('b'), q('c')], q('d'), 3))).toEqual(['b', 'c', 'd']);
  });
  test('アプリが出した確認は、古くても捨てない', () => {
    expect(ids(withNewQuestion([q('a', 'app'), q('b'), q('c')], q('d'), 3))).toEqual([
      'a',
      'c',
      'd',
    ]);
  });
  test('アプリが出した確認は、いっぱいの時に足しても残る', () => {
    expect(ids(withNewQuestion([q('a'), q('b'), q('c')], q('d', 'app'), 3))).toEqual([
      'b',
      'c',
      'd',
    ]);
  });
  prop.prop([fc.array(question), question, fc.integer({ min: 1, max: 12 })])(
    '足した後の数は上限を超えず、足した質問は残る',
    (all, added, max) => {
      const out = withNewQuestion(all.slice(0, max), added, max);
      expect(out.length).toBeLessThanOrEqual(max);
      expect(out.at(-1)).toBe(added);
    },
  );
  test('見出しは、アプリが出した確認と、メインセッションの質問で分ける', () => {
    expect(questionLabel(q('a', 'app'))).toBe('アプリからの確認');
    expect(questionLabel(q('a'))).toBe('メインセッションからの質問');
  });
});

describe('依頼の状態', () => {
  const mine: Mine[] = [{ job: 'k1', kind: 'task' }];
  test('止めた依頼は、確認が残っていても一時停止と出す', () => {
    expect(state({ plans: [{ job: 'k1', state: 'paused' }] }, mine)).toBe('paused');
  });
  test('自分の番のものがあれば、動いている作業があっても要確認', () => {
    expect(state({ tasks: [work()] }, mine)).toBe('you');
    expect(state({ tasks: [work()] }, [{ job: 'k2', kind: 'task' }])).toBe('run');
  });
  test('読むだけの報告とマージ待ちは、利用者の番に数えない', () => {
    const told: Mine[] = [{ job: 'k1', kind: 'finish', calm: true }];
    expect(state({ tasks: [work({ state: 'ready' })] }, told)).toBe('merge');
    expect(requestState({ ...job, over: 'x' }, around(), told)).toBe('done');
    expect(state({ tasks: [work()] }, [...told, ...mine])).toBe('you');
    expect(pressing([...told, ...mine])).toEqual(mine);
  });
  test('動いている作業がなく、順番を待つ作業だけなら、順番待ち', () => {
    expect(state({ tasks: [work({ state: 'queued' })] })).toBe('wait');
    expect(state({ tasks: [work({ state: 'queued' }), work()] })).toBe('run');
  });
  test('計画が進行中なら、作業の合間も進行中', () => {
    expect(state({ plans: [{ job: 'k1', state: 'active' }] })).toBe('run');
  });
  test('マージ待ちだけが残れば、マージ待ち。何もなければ完了', () => {
    const ready = work({ state: 'ready' });
    expect(state({ tasks: [ready, work({ state: 'done' })] })).toBe('merge');
    expect(state({ tasks: [work({ state: 'done' })] })).toBe('done');
    expect(state({})).toBe('talk');
    expect(requestState({ ...job, over: 'x' }, around(), [])).toBe('done');
  });
  prop.prop([fc.array(fc.constantFrom(...STATES))])(
    '並べると、終わっていない依頼が、必ず終わった依頼より上になる',
    (states) => {
      const sorted = byState(states.map((s) => ({ state: s }))).map((x) => isRunning(x.state));
      expect(sorted.lastIndexOf(true)).toBeLessThanOrEqual(sorted.filter(Boolean).length - 1);
    },
  );
});

describe('依頼で変わったもの', () => {
  const file = { file: 'a.js', add: 1, del: 0, origin: 'kiro' as const, undone: false };
  const made = (area: string, o: Partial<Task> = {}): Parameters<typeof outcomes>[1][number] => ({
    state: 'ready',
    job: 'k1',
    area,
    check: { test: null, files: [file], log: [], head: '', dirty: [], notes: [], at: '' },
    ...o,
  });
  test('同じ作業用コピーの続きがあれば、最後の作業の分だけを数える', () => {
    const [first, next, other] = [made('f1', { state: 'done' }), made('f1'), made('f2')];
    expect(outcomes('k1', [first, next, other])).toEqual([next, other]);
  });
  test('変更のない作業、中止した作業、ほかの依頼の作業は数えない', () => {
    const none = made('f1', { check: null });
    const off = made('f2', { state: 'dropped' });
    expect(outcomes('k1', [none, off, made('f3', { job: 'k2' })])).toEqual([]);
  });
});

describe('依頼が終わっているか', () => {
  test('作業、計画、質問、完了の報告のどれかが残っていれば、終わっていない', () => {
    const left: Partial<Around>[] = [
      { tasks: [work({ state: 'proposed' })] },
      { plans: [{ job: 'k1', state: 'proposed' }] },
      { project: { jobs: [job], question: { text: 'x', options: [], job: 'k1' } } },
      {
        project: { jobs: [job], question: null, finishes: [{ job: 'k1', text: 'x', at: '' }] },
      },
    ];
    for (const o of left) {
      expect(isOpenJob('k1', around(o))).toBe(true);
      expect(isOpenJob('k2', around(o))).toBe(false);
      expect(isBlank(job, around(o))).toBe(false);
    }
  });
  test('終わった作業だけの依頼は、もう続きではなく、空でもない', () => {
    const o = around({ tasks: [work({ state: 'done' })] });
    expect([isOpenJob('k1', o), isBlank(job, o)]).toEqual([false, false]);
    expect(isBlank(job, around())).toBe(true);
    expect(isBlank({ ...job, over: 'x' }, around())).toBe(false);
  });
});

describe('共通仕様', () => {
  const [a, b] = [made('a', 'k1'), made('b', 'k2')];
  test('自分の依頼で決めたものを使い、進行中のほかの依頼のものは使わない', () => {
    const p = { agreement: b, agreements: [a] };
    expect(agreementFor(p, 'k1', () => true)).toBe(a);
    expect(agreementFor(p, 'k3', () => true)).toBeNull();
  });
  test('終わった依頼のものと、前の版で決めたものは、続きの依頼でも使う', () => {
    expect(agreementFor({ agreement: b }, 'k3', () => false)).toBe(b);
    const old = made('c');
    expect(agreementFor({ agreement: old }, 'k3', () => true)).toBe(old);
  });
});

describe('順番待ち', () => {
  const task = fc.record({
    project: fc.constant('j1'),
    job: fc.constantFrom('k1', 'k2', 'k3'),
    since: fc.integer({ min: 100, max: 999 }).map(String),
  });
  prop.prop([fc.array(task, { minLength: 1 }), fc.array(task)])(
    '次に始めるのは、動いている作業がいちばん少ない依頼の、いちばん古い作業',
    (waiting, live) => {
      const [first] = inTurn(waiting, live);
      const busy = (t: { job: string }): number => live.filter((x) => x.job === t.job).length;
      const least = Math.min(...waiting.map(busy));
      const same = waiting.filter((t) => busy(t) === least);
      expect(first && busy(first)).toBe(least);
      expect(same.every((t) => (first?.since ?? '') <= t.since)).toBe(true);
    },
  );
});

describe('メインセッションに渡す利用者の文', () => {
  prop.prop([text, fc.constantFrom('new', 'given', 'loose'), fc.boolean()])(
    '番号があってもなくても、利用者の文と分かる',
    (said, how, known) => {
      const all = fromUser(said, how, known ? job : null);
      expect(isFromUser(all)).toBe(true);
      expect(all.endsWith(said)).toBe(true);
      expect(all.includes('k1')).toBe(known || said.includes('k1'));
    },
  );
  test('ほかの知らせを、利用者の文と取り違えない', () => {
    expect(isFromUser('作業 t1 の報告:\n利用者から:\nやめて')).toBe(false);
    expect(isFromUser('［依頼 k1］利用者から:\nやめて')).toBe(false);
  });
});
