// 応答を待たせずに、裏で動き続けるコマンド。Kiroの知らせから、今の様子を覚える。
import type { BackState, BackView } from '../../shared/types.ts';
import { commandOf } from '../approvals/policy.ts';
import { asList, asText, dig } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { now } from '../common/values.ts';

/** 覚えておく数。終わったものから捨てる */
const MAX = 20;
const MAX_TITLE = 300;
/** 見せる出力。Kiroに頼む行の数と、文字の数 */
export const OUT_LINES = 200;
const OUT_CHARS = 20_000;

const STATES: Record<string, BackState> = {
  running: 'running',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
  timed_out: 'failed',
};

/** 知らせの、裏の作業の番号。操作の知らせではなければ空 */
export const jobIn = (u: Json): string => asText(dig(u, '_meta', 'kiro', 'job', 'id'));

export class Backs {
  readonly #all = new Map<string, BackView>();

  get views(): BackView[] {
    return [...this.#all.values()];
  }
  get going(): boolean {
    return this.views.some((b) => b.state === 'running');
  }
  get(id: string): BackView | undefined {
    return this.#all.get(id);
  }

  /** `_kiro/job/update` の知らせ。toolsは、この会話の操作 */
  take(params: Json, tools: ReadonlyMap<string, Json>): void {
    const id = asText(params['id']);
    if (id === '') return;
    const old = this.#all.get(id);
    // 操作の番号は、裏の作業の番号の前に、道具の名前が付いたもの
    const tool = [...tools].find(
      ([key, t]) => key === id || key.endsWith(`_${id}`) || jobIn(t) === id,
    );
    const command = tool === undefined ? null : commandOf(tool[1]);
    const title = command ?? old?.title ?? asText(params['description']);
    // 知らない終わり方は、失敗かもしれないので、完了と書かない
    const state = STATES[asText(params['status'])] ?? 'unknown';
    const ended = state === 'running' ? undefined : asText(params['endedAt']) || now();
    this.#all.set(id, {
      id,
      title: title.slice(0, MAX_TITLE),
      state,
      at: old?.at ?? (asText(params['startedAt']) || now()),
      ...(ended === undefined ? {} : { ended }),
    });
    const over = this.views.filter((b) => b.state !== 'running');
    for (const b of over.slice(0, Math.max(0, this.#all.size - MAX))) this.#all.delete(b.id);
  }
}

const quoted = (titles: readonly string[]): string =>
  titles.map((t) => `「${t.replaceAll(/\s+/g, ' ').slice(0, 100)}」`).join('、');

/** 会話を始め直して、裏のコマンドも止まったことを、利用者に伝える文 */
export const stoppedBacks = (titles: readonly string[]): string =>
  `新しいセッションに移るため、裏で動いていたコマンドも止まりました: ${quoted(titles)}。まだ要る時は、もう一度動かすよう伝えてください。`;
/** 同じことを、新しい会話のツールに伝える文 */
export const stoppedBacksNote = (titles: readonly string[]): string =>
  titles.length === 0
    ? ''
    : `前の会話の裏で動いていた次のコマンドは、止まっています: ${quoted(titles)}。動いているものとして扱わず、要る時だけ、もう一度始めてください。`;

/** 出力の答えを、見せる文にする。長ければ、終わりのほうを残す */
export function outputIn(answer: unknown): string {
  const lines = asList(dig(answer, 'lines')).filter((l) => typeof l === 'string');
  // oxlint-disable-next-line no-control-regex -- 色や位置を変える印は、文字として見せない
  const text = lines.join('\n').replaceAll(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, '');
  return text.length > OUT_CHARS ? `…${text.slice(-OUT_CHARS)}` : text;
}
