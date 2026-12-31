// アプリが入れる指示の書き換えを、ツールに相談する時に渡す文と、返ってきた案の読み取り。
// 案の中には、枠（```）も波かっこも入る。JSONの枠には入れられないので、合言葉の付いた2つの行ではさんで書いてもらう。
import { APP_NAME } from '../../shared/app.ts';
import { FIXED, FIXED_MAX, holeAbout } from '../../shared/fixed.ts';
import type { FixedId } from '../../shared/fixed.ts';
import { tidy } from '../../shared/guides.ts';
import type { AdviceTalk } from '../../shared/types.ts';
import type { Rule } from './actors.ts';
import { unread } from './blocks.ts';
import type { Unread } from './blocks.ts';

export interface ReadFixedAdvice {
  ok: true;
  body: string;
  /** 案を出さずに、聞き返したか、変えないことを勧めた時はnull */
  plan: string | null;
}

const OPEN = '<<<案';
const CLOSE = '案>>>';
const NONE = '案なし';

const escaped = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

export function readFixedAdvice(text: string, key: string): Unread | ReadFixedAdvice {
  if (text.includes('\uFFFD')) return unread('文字化けしている');
  const k = escaped(key);
  const found = [
    ...text.matchAll(
      new RegExp(String.raw`^${OPEN} ${k}[ \t]*\r?\n([\s\S]*?)\r?\n${CLOSE} ${k}[ \t]*$`, 'gm'),
    ),
  ].at(-1);
  if (found !== undefined) {
    const plan = tidy(found[1] ?? '');
    if (plan === '') return unread('案が空');
    if (plan.length > FIXED_MAX) return unread('案が長すぎる');
    const body = text.slice(0, found.index) + text.slice(found.index + found[0].length);
    return { ok: true, body: body.trim(), plan };
  }
  const none = new RegExp(String.raw`^${NONE} ${k}[ \t]*$`, 'm').exec(text);
  if (none === null) return unread('枠がない');
  const body = text.slice(0, none.index) + text.slice(none.index + none[0].length);
  return { ok: true, body: body.trim(), plan: null };
}

export const fixedAdviceRule: Rule = {
  full: (key) => `

---
返答の初めに、案の考え方と、変えることで動かなくなるかもしれないことを、利用者に向けて日本語で4文までで書いてください。
返答のいちばん最後に、書き換えた後の全文を、次の2つの行ではさんで書いてください。2つ目の行の後には何も書かないでください。
${OPEN} ${key}
（ここに、書き換えた後の全文）
${CLOSE} ${key}
- 2つの行の間には、送信する文そのものだけを書きます。説明は入れません。変えない所も省かずに、全文を書きます。
- 波かっこで囲んだ言葉は、アプリが送信する時に入れ替えます。残す時は、そのまま写します。
- 大事なことが分からず案を作れない時と、変えないほうがよいと考える時は、質問か理由を書き、最後を次の1行だけにします。
${NONE} ${key}
2つの行に付いている値は、上のものをそのまま写してください。`,
};

const KIND = { main: 'メインセッション', task: '作業のセッション' } as const;
const fenced = (text: string): string =>
  `----\n${text === '' ? '（空。この部分は送信しません）' : text}\n----`;

/** 相談に渡す文。firstは初めの内容、nowは利用者が編集している内容 */
export function fixedAdvicePrompt(
  id: FixedId,
  tool: string,
  first: string,
  now: string,
  talk: readonly AdviceTalk[],
  /** 前に出して、まだ使われていない案 */
  last: string | null,
): string {
  const { kind, name, when, risk, holes, needs } = FIXED[id];
  const said = talk.map((t) => `${t.who === 'me' ? '利用者' : 'あなた'}: ${t.text}`);
  return `あなたは、アプリ「${APP_NAME}」の利用者の相談に答えます。このアプリは、${tool}に、依頼と一緒に指示を送信し、返答の最後の枠を読み取って動きます。
利用者は、アプリが入れる指示（変更は非推奨）の1つを書き換えようとしています。利用者の望みに合う、書き換えた後の文の案を作ってください。ファイルを読むことも、コマンドを実行することも要りません。

書き換える部分: ${name}（${KIND[kind]}に送信）
送信する場面: ${when}
変えた時に起こりうること: ${risk}
アプリが返答の読み取りに頼る言葉: ${needs.length === 0 ? 'なし' : needs.map((n) => `「${n}」`).join('、')}
アプリが入れ替える言葉:
${holes.length === 0 ? '- なし' : holes.map((h) => `- {${h}}: ${holeAbout(h)}`).join('\n')}

初めの内容:
${fenced(first)}
${
  now === first
    ? '今の内容は、初めの内容と同じです。'
    : `今の内容（利用者が書き換えたもの）:\n${fenced(now)}`
}${last === null ? '' : `\n前に出した案（利用者は、まだ使っていません。続きの相談では、これを直します）:\n${fenced(last)}`}

案を作る時の決まり:
- 利用者の望みをかなえる、いちばん小さい変更にします。関係のない所は、今の内容のまま残します。
- アプリが読み取りに頼る言葉、枠の形、操作の名前は、利用者がはっきり望まない限り変えません。望んでいる時は、何が動かなくなるかを書きます。
- コマンドの確認やプッシュの拒否などの制限は、アプリが守るので、文を変えてもゆるみません。ゆるめたいという望みには、そのことを伝えます。
- 望みが、この部分ではなく、基本の指示か追加の指示に1行足せば済むことなら、そう伝えて、案は出しません。

これまでの相談:
${said.join('\n\n')}`;
}
