// サブエージェントの見せ方。
import type { Mark, SubTalk, ToolView } from './types.ts';

export type SubLook = 'pending' | 'running' | 'asking' | 'completed' | 'failed' | 'left';
export const SUB_LABEL: Record<SubLook, string> = {
  pending: '開始前',
  running: '実行中',
  asking: '許可待ち',
  completed: '完了',
  failed: '失敗または停止',
  left: '途中で終了',
};

export type SubTool = ToolView & { sub: SubTalk };
export const isSub = (t: ToolView): t is SubTool => t.sub !== undefined;

/** 記録に残した後は、終わりの知らせがなくても、もう動いていない */
export function subLook({ status, sub }: SubTool): SubLook {
  if (status === 'completed' || status === 'failed' || status === 'left') return status;
  if (sub.asking === true) return 'asking';
  const begun = status === 'in_progress' || sub.marks.length > 0 || sub.text !== '';
  return begun ? 'running' : 'pending';
}

export const subsIn = (marks: readonly Mark[] = []): SubTool[] =>
  marks.flatMap((m) => ('tool' in m && isSub(m.tool) ? [m.tool] : []));

/** 今していること。終わったか、まだ何も届いていなければ空 */
export function subDoing(tool: SubTool): { text: string; tool?: string } | null {
  const look = subLook(tool);
  if (look !== 'running' && look !== 'asking') return null;
  const tools = tool.sub.marks.map((m) => m.tool);
  const now = tools.findLast((t) => t.status === 'in_progress' || t.status === 'pending');
  if (now !== undefined) return { text: '今の操作', tool: now.title };
  const last = tools.at(-1);
  if (last !== undefined) return { text: '最後の操作', tool: last.title };
  return tool.sub.text === '' ? null : { text: '返答を書いています' };
}

/** 作業の一覧に添える1行。動いているものがなければ空 */
export function subsNote(marks: readonly Mark[] = []): string {
  const going = subsIn(marks).filter((t) => ['running', 'asking'].includes(subLook(t)));
  if (going.length === 0) return '';
  const asks = going.some((t) => subLook(t) === 'asking');
  return `サブエージェント ${going.length}つが${asks ? '許可待ち' : '実行中'}`;
}
