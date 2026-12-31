// 利用者が書いた、セッションへの指示。書き換えていない分は、このアプリの今の版の内容に従う。
import { compose, GUIDE_MAX, tidy } from '../../shared/guides.ts';
import type { GuideText } from '../../shared/guides.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { GuideKind, GuidePart, GuideView, OpResults, Ops } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { must } from '../common/errors.ts';
import type { Parts } from '../parts.ts';
import { managerRule, reportRule } from './blocks.ts';
import { flowIntro } from './flow-prompts.ts';
import { FIRST, mainParts, taskParts } from './prompts.ts';

/** 設定で見せる例で、毎回変わる所に入れる文 */
const KEY = '（毎回変わる合言葉）';
const LATER = '（ここに、依頼や報告が入ります）';

const TASK_SAMPLES = [
  ['worktree', 'ファイルを変更する作業（Gitあり）'],
  ['plain', 'ファイルを変更する作業（Gitなし）'],
  ['read', '調査だけの作業'],
  ['flow', 'ワークフローを使う作業（Gitあり）'],
] as const;

export class Guides {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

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
    return { ...this.textOf(kind), first, own, before, samples };
  }

  guides({ project }: Ops['guides']): OpResults['guides'] {
    const p = this.#core.store.get('project', project);
    const name = p?.name ?? '（プロジェクトの名前）';
    const main =
      p === undefined
        ? mainParts({ name }, [], this.#core.settings().max, true)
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
            { text: managerRule(KEY, p === undefined || this.#parts.lead.leads(p)).trim() },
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
          };
          return {
            name: label,
            parts: [
              ...taskParts(o),
              ...(flow ? [{ text: flowIntro().trim() }] : []),
              { text: reportRule(KEY, flow).trim() },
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
}
