// 自動承認の範囲をKiroに相談する。案は画面に出すだけで、使うのは利用者が押した時（permits.setRange）。
import fs from 'node:fs';
import path from 'node:path';
import { KIND_LIST, KINDS, loosened, rangeOf } from '../../shared/range.ts';
import type {
  Advice,
  AdviceTalk,
  AutoRange,
  OpResults,
  Ops,
  RuleBody,
  RuleEffect,
} from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { must, reasonOf } from '../common/errors.ts';
import { random } from '../common/values.ts';
import { ADVISER } from '../agents/actors.ts';
import { advicePrompt, adviceRule, readAdvice } from '../agents/advice-prompts.ts';
import type { Parts } from '../parts.ts';
import { judge } from './policy.ts';

const MAX_TEXT = 4000;
const MAX_TALK = 40;
const MAX_ASKED = 4;

/** ルールに合うコマンドの例。「git tag *」なら「git tag …」 */
const exampleOf = (pattern: string): string => pattern.replaceAll('*', 'x');

export class Advisor {
  readonly #core: Core;
  readonly #parts: Parts;
  /** 相談の内容。起動している間だけ覚える */
  readonly #all = new Map<string, Advice>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  of(project: string): Advice | undefined {
    return this.#all.get(project);
  }

  askAdvice({ project, text, plan }: Ops['askAdvice']): void {
    const p = this.#core.projectOf(project);
    const said = text.trim();
    must(said !== '', '相談の内容を入力してください。', 'text');
    must(said.length <= MAX_TEXT, `${MAX_TEXT}文字までにしてください。`, 'text');
    const old = this.#all.get(project);
    must(old?.state !== 'thinking', '返事を待っています。');
    const talk: AdviceTalk[] = [...(old?.talk ?? []), { who: 'me' as const, text: said }].slice(
      -MAX_TALK,
    );
    const next: Advice = {
      id: random(),
      state: 'thinking',
      talk,
      why: '',
      // 画面で直した分も、続きの相談に渡す
      plan: old === undefined ? null : plan,
    };
    this.#put(project, next);
    const rules = this.#parts.book.rulesFor(project);
    void this.#ask(project, next, advicePrompt(rangeOf(p), rules, next.plan, talk));
  }

  async closeAdvice({ project }: Ops['closeAdvice']): Promise<void> {
    const old = this.#all.get(project);
    if (old === undefined) return;
    this.#all.delete(project);
    this.#core.touch();
    await this.#parts.actors.stopActor(ADVISER + old.id);
  }

  #put(project: string, advice: Advice): void {
    this.#all.set(project, advice);
    this.#core.touch();
  }

  async #ask(project: string, asked: Advice, text: string): Promise<void> {
    const { actors, models } = this.#parts;
    // 利用者のフォルダの設定やhooksに触れない、空のフォルダで動かす
    const dir = path.join(this.#core.options.data, 'advice', asked.id);
    // 相談ごとに別の名前にする。やめた相談の片付けが、すぐ後に始めた次の相談のツールを止めない
    const id = ADVISER + asked.id;
    const tool = this.#core.toolOf(this.#core.projectOf(project));
    let next: Advice;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const actor = await actors.startActor(id, dir, {
        // 相談だけなので、どの操作も許可しない
        onAsk: async () => await Promise.resolve(false),
        tool,
        pick: () => models.pickAt(this.#core.projectOf(project), tool),
        hooks: false,
      });
      const { read } = await actors.converse(actor, text, adviceRule, readAdvice);
      if (read.ok) {
        const said = read.body === '' ? '案を作りました。' : read.body;
        const talk = [...asked.talk, { who: 'kiro' as const, text: said.slice(0, MAX_TEXT) }];
        next = { ...asked, state: 'ready', talk, plan: read.plan ?? asked.plan };
      } else {
        const why = `案を読み取れませんでした（${read.why}）。何も変えていません。`;
        next = { ...asked, state: 'failed', why };
      }
    } catch (e) {
      const why = `返事を受け取れませんでした（${reasonOf(e)}）。`;
      next = { ...asked, state: 'failed', why };
    }
    // やめた相談か、別の相談が始まっていれば、もう残さない
    if (this.#all.get(project)?.id === asked.id) this.#put(project, next);
    await actors.stopActor(id);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  /** この範囲とルールにした時に、何が動き、何を確認し、何を拒否するか */
  lookRange({ project, range, rules }: Ops['lookRange']): OpResults['lookRange'] {
    const p = this.#core.projectOf(project);
    const before = rangeOf(p);
    const own = this.#parts.book.rulesFor(project);
    const added = rules.map((r: RuleBody) => ({ id: '', ...r, of: 'project' as const }));
    const run = (command: string, r: AutoRange, with_: typeof own): RuleEffect => {
      const { auto } = judge(
        { kind: 'execute', rawInput: { command } },
        // プロジェクトのフォルダで求められた時と、同じに判断する
        { root: p.dir, cwd: p.dir, copy: false, auto: true, range: r, rules: with_ },
      );
      return auto === 'allow' ? 'allow' : auto === 'reject' ? 'deny' : 'ask';
    };
    const asked = this.#core.store
      .all('perm', (x) => x.project === project && x.files.length === 0)
      .map((x) => x.what)
      .toReversed();
    const commands = [
      ...KIND_LIST.filter((k) => KINDS[k].flow !== true).map((k) => KINDS[k].sample),
      ...rules.flatMap((r) => r.match.map(exampleOf)),
      ...[...new Set(asked)].slice(0, MAX_ASKED),
    ];
    return {
      loose: loosened(before, range),
      wide: this.#parts.book.widensBy(project, rules),
      samples: [...new Set(commands)].map((command) => ({
        command,
        before: run(command, before, own),
        after: run(command, range, [...added, ...own]),
      })),
    };
  }
}
