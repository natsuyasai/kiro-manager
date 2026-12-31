// 利用者が書いた、セッションへの指示。書き換えていない分は、このアプリの今の版の内容に従う。
import fs from 'node:fs';
import path from 'node:path';
import { FIXED, FIXED_MAX, fixedFor } from '../../shared/fixed.ts';
import type { Fixed } from '../../shared/fixed.ts';
import { compose, GUIDE_MAX, tidy } from '../../shared/guides.ts';
import type { GuideText } from '../../shared/guides.ts';
import { TOOLS } from '../../shared/tools.ts';
import type {
  AdviceTalk,
  FixedTalk,
  FixedView,
  GuideKind,
  GuidePart,
  GuideView,
  OpResults,
  Ops,
} from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { must, reasonOf } from '../common/errors.ts';
import { random } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import { ADVISER } from './actors.ts';
import { first as firstFixed, managerRuleOf, reportRuleOf, wayOf } from './fixed.ts';
import { fixedAdvicePrompt, fixedAdviceRule, readFixedAdvice } from './fixed-prompts.ts';
import { FIRST, mainParts, taskParts } from './prompts.ts';

const MAX_ASK = 4000;
const MAX_TALK = 40;
/** 相談するツールの名前の初め。自動承認の相談と同じく、作業にもメインセッションにも数えない */
const FIXED_ADVISER = `${ADVISER}fixed-`;
const many = (n: number): string => n.toLocaleString('en-US');

/** 設定で見せる例で、毎回変わる所に入れる文 */
const KEY = '（毎回変わる合言葉）';
const LATER = '（ここに、依頼や報告が入ります）';

/** 空にした項目は、全文の例にも出さない */
const shown = (text: string): { text: string }[] =>
  text.trim() === '' ? [] : [{ text: text.trim() }];

const TASK_SAMPLES = [
  ['worktree', 'ファイルを変更する作業（Gitあり）'],
  ['plain', 'ファイルを変更する作業（Gitなし）'],
  ['read', '調査だけの作業'],
  ['flow', 'ワークフローを使う作業（Gitあり）'],
] as const;

export class Guides {
  readonly #core: Core;
  readonly #parts: Parts;

  /** 書き換えの相談。起動している間だけ覚える */
  readonly #talks = new Map<string, FixedTalk>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  /** アプリが入れる部分の、今の文。書き換えていなければ、今の版の初めの内容 */
  readonly fixed: Fixed = (id) => this.#core.store.get('fixed', id)?.text ?? firstFixed(id);

  /** 今の指示 */
  textOf(kind: GuideKind): GuideText {
    const saved = this.#core.store.get('guide', kind);
    return { base: saved?.base ?? FIRST[kind], extra: saved?.extra ?? '' };
  }

  /** 今の指示を入れて、渡す文にする */
  fill(kind: GuideKind, parts: readonly GuidePart[]): string {
    return compose(parts, this.textOf(kind));
  }

  #view(kind: GuideKind, samples: GuideView['samples']): GuideView {
    const saved = this.#core.store.get('guide', kind);
    const first = FIRST[kind];
    const own = saved !== undefined && saved.base !== null;
    const before = own && saved.from !== first ? saved.from : null;
    const tool = TOOLS[this.#core.toolOf({})];
    const fixed = fixedFor(kind, tool.can).map((id): FixedView => {
      const rec = this.#core.store.get('fixed', id);
      const now = firstFixed(id);
      return {
        id,
        text: rec?.text ?? now,
        first: now,
        own: rec !== undefined,
        before: rec !== undefined && rec.from !== now ? rec.from : null,
      };
    });
    return { ...this.textOf(kind), first, own, before, samples, fixed };
  }

  guides({ project }: Ops['guides']): OpResults['guides'] {
    const p = this.#core.store.get('project', project);
    const name = p?.name ?? '（プロジェクトの名前）';
    const main =
      p === undefined
        ? mainParts({ name }, [], this.#core.settings().max, true, this.fixed)
        : this.#parts.main.parts(p);
    const place = { name: '（ワークスペースの名前）', test: '（テストのコマンド）' };
    const work = { title: '（作業名）', goal: '（すること）', done: '（完了の条件）' };
    return {
      main: this.#view('main', [
        {
          name: 'メインセッション',
          parts: [
            ...main,
            { text: LATER },
            ...shown(managerRuleOf(this.fixed, KEY, p === undefined || this.#parts.lead.leads(p))),
          ],
        },
      ]),
      task: this.#view(
        'task',
        TASK_SAMPLES.map(([type, label]) => {
          const flow = type === 'flow';
          const mode = flow ? 'worktree' : type;
          const task = { ...work, kind: mode === 'read' ? 'research' : 'work' } as const;
          const o = {
            task,
            project: { name },
            place,
            mode,
            agreement: '',
            handed: null,
            windows: true,
            fixed: this.fixed,
          };
          return {
            name: label,
            parts: [
              ...taskParts(o),
              ...(flow ? shown(wayOf(this.fixed, false)) : []),
              ...shown(reportRuleOf(this.fixed, KEY, flow)),
            ],
          };
        }),
      ),
    };
  }

  setGuide({ kind, base, extra }: Ops['setGuide']): void {
    const next = { base: tidy(base), extra: tidy(extra) };
    const tool = TOOLS[this.#core.toolOf({})];
    for (const field of ['base', 'extra'] as const) {
      must(
        next[field].length <= GUIDE_MAX,
        `${GUIDE_MAX.toLocaleString('en-US')}文字までにしてください（今は${next[field].length.toLocaleString('en-US')}文字）。長い決まりは、ワークスペースの、${tool.name}が読む決まりのファイルに書けます（${tool.rules}）。`,
        field,
      );
    }
    const first = FIRST[kind];
    this.#core.store.put('guide', {
      id: kind,
      base: next.base === first ? null : next.base,
      from: first,
      extra: next.extra,
    });
    this.#core.touch();
  }

  setFixed({ id, text }: Ops['setFixed']): void {
    const now = firstFixed(id);
    const next = text === null ? now : tidy(text);
    must(
      next.length <= FIXED_MAX,
      `${many(FIXED_MAX)}文字までにしてください（今は${many(next.length)}文字）。`,
      'text',
    );
    if (next === now) this.#core.store.del('fixed', id);
    else this.#core.store.put('fixed', { id, text: next, from: now });
    this.#core.touch();
  }

  // ── 書き換えの相談 ──

  talkOf(project: string): FixedTalk | undefined {
    return this.#talks.get(project);
  }

  askFixed({ project, id, now, text }: Ops['askFixed']): void {
    const p = this.#core.projectOf(project);
    const tool = this.#core.toolOf(p);
    must(
      fixedFor(FIXED[id].kind, TOOLS[tool].can).includes(id),
      'この項目は、今のツールでは使いません。',
    );
    const said = text.trim();
    must(said !== '', '相談の内容を入力してください。', 'ask');
    must(said.length <= MAX_ASK, `${many(MAX_ASK)}文字までにしてください。`, 'ask');
    const current = tidy(now);
    must(current.length <= FIXED_MAX, `${many(FIXED_MAX)}文字までにしてください。`, 'text');
    const old = this.#talks.get(project);
    must(old?.state !== 'thinking', '返事を待っています。');
    // 別の項目の相談に移ったら、前の話は引き継がない
    const before = old?.item === id ? old.talk : [];
    const talk: AdviceTalk[] = [...before, { who: 'me' as const, text: said }].slice(-MAX_TALK);
    const next: FixedTalk = {
      id: random(),
      item: id,
      state: 'thinking',
      talk,
      why: '',
      plan: old?.item === id ? old.plan : null,
    };
    this.#put(project, next);
    const ask = fixedAdvicePrompt(id, TOOLS[tool].name, firstFixed(id), current, talk, next.plan);
    void this.#ask(project, next, ask);
  }

  async closeFixed({ project }: Ops['closeFixed']): Promise<void> {
    const old = this.#talks.get(project);
    if (old === undefined) return;
    this.#talks.delete(project);
    this.#core.touch();
    await this.#parts.actors.stopActor(FIXED_ADVISER + old.id);
  }

  #put(project: string, talk: FixedTalk): void {
    this.#talks.set(project, talk);
    this.#core.touch();
  }

  async #ask(project: string, asked: FixedTalk, text: string): Promise<void> {
    const { actors, models } = this.#parts;
    // 利用者のフォルダの設定やhooksに触れない、空のフォルダで動かす
    const dir = path.join(this.#core.options.data, 'advice', asked.id);
    // 相談ごとに別の名前にする。やめた相談の片付けが、すぐ後に始めた次の相談のツールを止めない
    const id = FIXED_ADVISER + asked.id;
    const tool = this.#core.toolOf(this.#core.projectOf(project));
    let next: FixedTalk;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const actor = await actors.startActor(id, dir, {
        // 相談だけなので、どの操作も許可しない
        onAsk: async () => await Promise.resolve(false),
        tool,
        pick: () => models.pickAt(this.#core.projectOf(project), tool),
        hooks: false,
      });
      const { read } = await actors.converse(actor, text, fixedAdviceRule, readFixedAdvice);
      if (read.ok) {
        const said =
          read.body === ''
            ? read.plan === null
              ? '案は作りませんでした。'
              : '案を作りました。'
            : read.body;
        const talk = [...asked.talk, { who: 'kiro' as const, text: said.slice(0, MAX_ASK) }];
        next = { ...asked, state: 'ready', talk, plan: read.plan ?? asked.plan };
      } else {
        const why = `案を読み取れませんでした（${read.why}）。何も変えていません。`;
        next = { ...asked, state: 'failed', plan: null, why };
      }
    } catch (e) {
      const why = `返事を受け取れませんでした（${reasonOf(e)}）。`;
      next = { ...asked, state: 'failed', plan: null, why };
    }
    // やめた相談か、別の相談が始まっていれば、もう残さない
    if (this.#talks.get(project)?.id === asked.id) this.#put(project, next);
    await actors.stopActor(id);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
