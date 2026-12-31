// ワークフローについて、Kiroに渡す文。ほかの指示文とは分けて、使う作業だけに足す。
import { FLOW_LABEL, flowSteps } from '../../shared/states.ts';
import type { Flow, FlowRun, PlanStep } from '../../shared/types.ts';

/** 作業の初めの指示に足す */
export const flowIntro = (): string => `
ワークフロー:
この作業では、利用者がKiroのワークフロー（run_workflow）を使うことを選びました。次の順に進めてください。
1. まず必要なファイルを読み、段に分けた計画を立てます。まだワークフローは始めず、ファイルも変えずに、"status": "plan" で計画を報告して返答を終えます。承認の前に始めたワークフローは、管理アプリが止めます。
2. 承認されたら、承認された計画のとおりのワークフローを、run_workflow で1つだけ始めます。段の番号（nodeId）には、計画の "id" をそのまま使います。段を増やす時や変える時は、始める前に計画を報告し直します。
3. 始めたら、報告の枠を書かずに返答を終えます。終わった知らせを受けてから、結果を確かめて報告します。
計画の決まり:
- 段の指示を受けるKiroは、この会話を見られません。段の prompt には、することのほかに、「進め方」「利用者からの追加の指示」「このアプリの決まり」のうち、関係するものをすべて書き写します。
- 使うのは、今のフォルダの中だけです。段からも、プッシュ、マージ、ほかのフォルダの変更はしません。
- 同時に進める段では、同じファイルを変えないようにします。
- 繰り返しには、必ず上限（maxIterations）を5以下で付けます。
- 段の中から、別のワークフローを始めないでください。
- 保存済みのワークフローを使う時は、その名前と、中の段を計画に書きます。`;

/** できるまで繰り返す作業の、初めの指示に足す */
export const goalIntro = (): string => `
できるまで繰り返す進め方:
この作業では、利用者が、Kiroのゴール（完了の条件を満たすまで繰り返す進め方）を選びました。
- 使うのは、今のフォルダの中だけです。繰り返しの中からも、プッシュ、マージ、ほかのフォルダの変更はしません。
- 自分で run_workflow を使って、別のワークフローを始めないでください。
- 繰り返しが動いている間は、報告の枠を書きません。終わった知らせを受けてから、結果を確かめて報告します。`;

/** 文の初めに書いた時だけ、Kiroがゴールとして始める */
export const goalOrder = (rounds: number, text: string): string => `/goal --max ${rounds} ${text}`;

/** 報告の書き方に足す */
export const planRule = (key: string): string => `
ワークフローの計画の承認を求める時（書いたら、そこで返答を終える）:
\`\`\`report
{ "v": 1, "key": "${key}", "status": "plan", "summary": "進め方を1文", "steps": [{ "id": "read", "title": "段の短い名前", "what": "この段ですることを1文か2文", "changes": true }] }
\`\`\`
idは、段ごとに違う、英小文字と数字とハイフンの短い名前です。changesは、ファイルを変える段なら true、読むだけの段なら false です。`;

const listOf = (plan: readonly PlanStep[]): string =>
  plan
    .map(
      (p, i) =>
        `${i + 1}. ${p.id}: ${p.title}（${p.changes ? '変更する' : '読むだけ'}）: ${p.what}`,
    )
    .join('\n');

export const planApproved = (plan: readonly PlanStep[]): string =>
  `利用者が、次の計画を承認しました。このとおりのワークフローを、run_workflow で1つだけ始めてください。始めたら、報告の枠を書かずに返答を終えてください。\n${listOf(plan)}`;

export const NO_FLOW =
  '利用者が、ワークフローを使わずに進めることを選びました。run_workflow は使わず、この会話の中で作業を進め、終わったら報告してください。';

export const NOT_APPROVED =
  '承認していないワークフローが始まったため、管理アプリが止めました。同じものを始め直さず、まず計画を "status": "plan" で報告し、利用者の承認を待ってください。';

const names = (all: string[]): string => (all.length === 0 ? 'なし' : all.join('、'));

const stepsLine = (run: FlowRun): string => {
  // 段を並べる初めの段は、計画の段ではないので、書かない
  const steps = flowSteps(run);
  const done = steps.filter((s) => s.state === 'completed').map((s) => s.title);
  const left = steps
    .filter((s) => s.state !== 'completed' && s.state !== 'skipped')
    .map((s) => s.title);
  return `済んだ段: ${names(done)}。済んでいない段: ${names(left)}`;
};

const ENDED =
  'フォルダの中の変更と段の結果を確かめ、完了の条件を満たしているかを報告してください。別のワークフローは始めないでください。';

export const flowEndedNote = (run: FlowRun): string =>
  `ワークフローが終わりました（${FLOW_LABEL[run.state]}）。${stepsLine(run)}。\n${ENDED}`;

export const flowCutNote = (run: FlowRun): string =>
  `利用者が、ワークフローを終わらせました。${stepsLine(run)}。\n${ENDED}`;

/** 会話を始め直した時の、前のワークフローの記録 */
export function flowHandover(flow: Flow): string {
  if (flow.run === null) return '';
  const { run } = flow;
  return `前のワークフロー「${run.name}」は、${FLOW_LABEL[run.state]}で終わっています。続きからは動きません。${stepsLine(run)}。残りにワークフローを使う時は、残りの分の計画を報告し、もう一度承認を待ってください。\n`;
}
