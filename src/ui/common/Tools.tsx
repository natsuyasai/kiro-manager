// Kiroの操作の並び。会話と、サブエージェントの中で使う。
import { Check, CircleSlash, Hourglass, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { useToolName } from './tool.tsx';
import type { ToolView } from '../../shared/types.ts';

const TOOL = {
  completed: { text: '完了', icon: Check },
  failed: { text: '拒否または失敗', icon: CircleSlash },
  left: { text: '途中で終了', icon: CircleSlash },
  in_progress: { text: '実行中', icon: LoaderCircle },
  pending: { text: '開始前', icon: Hourglass },
} as const;
const toolState = (s: string): (typeof TOOL)[keyof typeof TOOL] =>
  s === 'completed' || s === 'failed' || s === 'left' || s === 'in_progress'
    ? TOOL[s]
    : TOOL.pending;

export function Tools({ tools, label }: { tools: readonly ToolView[]; label?: string }): ReactNode {
  const name = useToolName();
  return (
    <ul className="plain tools" aria-label={label ?? `${name}の操作`}>
      {tools.map((t) => {
        const { text, icon: Icon } = toolState(t.status);
        return (
          <li key={t.id} className={t.status}>
            <Icon size={16} aria-hidden="true" />
            <code>{t.title}</code>
            <span className={t.status === 'completed' ? 'sr' : 'mut'}>{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
