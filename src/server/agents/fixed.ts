// アプリが入れる指示の、初めの内容と、書き換えた内容での組み立て。
// 初めの内容は、これまでの文を作る関数に、入れ替える言葉を渡して作る。書き換えていなければ、渡す文は前の版と同じになる。
import { HOLES, hole, render } from '../../shared/fixed.ts';
import type { Fixed, FixedId } from '../../shared/fixed.ts';
import { managerRule, reportRule } from './blocks.ts';
import { flowIntro, goalIntro } from './flow-prompts.ts';
import { MAIN_ROLE, mainRules, TASK_ROLE, taskRules } from './prompts.ts';

const KEY = hole(HOLES.key);
const MAX = hole(HOLES.max);

export const FIXED_FIRST: Readonly<Record<FixedId, string>> = {
  'main-role': MAIN_ROLE,
  'main-rules-lead': mainRules(true, MAX),
  'main-rules-each': mainRules(false, MAX),
  'main-reply-lead': managerRule(KEY, true).trim(),
  'main-reply-each': managerRule(KEY, false).trim(),
  'task-role': TASK_ROLE,
  'task-rules-worktree': taskRules('worktree'),
  'task-rules-plain': taskRules('plain'),
  'task-rules-read': taskRules('read'),
  'task-flow': flowIntro().trim(),
  'task-goal': goalIntro().trim(),
  'task-report': reportRule(KEY, false).trim(),
  'task-report-flow': reportRule(KEY, true).trim(),
};

export const first: Fixed = (id) => FIXED_FIRST[id];

/** 依頼の後ろに付ける。空にした項目は、何も付けない */
const after = (text: string): string => (text === '' ? '' : `\n\n${text}`);

const replyId = (lead: boolean): FixedId => (lead ? 'main-reply-lead' : 'main-reply-each');
const reportId = (flows: boolean): FixedId => (flows ? 'task-report-flow' : 'task-report');

/** メインセッションの返答の書き方 */
export const managerRuleOf = (fixed: Fixed, key: string, lead: boolean): string =>
  after(render(fixed(replyId(lead)), { [HOLES.key]: key }));

/** 書き方が変わったら、全文を渡し直す。その目印 */
export const managerKind = (fixed: Fixed, lead: boolean): string =>
  `${lead ? 'lead' : 'each'}\n${fixed(replyId(lead))}`;

/** 作業の報告の書き方 */
export const reportRuleOf = (fixed: Fixed, key: string, flows = false): string =>
  after(render(fixed(reportId(flows)), { [HOLES.key]: key }));

/** ワークフローか、できるまで繰り返す進め方の説明 */
export const wayOf = (fixed: Fixed, goal: boolean): string =>
  fixed(goal ? 'task-goal' : 'task-flow');
