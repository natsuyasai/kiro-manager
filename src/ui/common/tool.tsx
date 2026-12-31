// 会話を進めるツールの名前。ツールは、アプリ全体で1つ（選ぶ所は settings/AppTool.tsx）。
import { createContext, use } from 'react';
import type { ReactNode } from 'react';
import { homeId } from '../../shared/places.ts';
import { FIRST_TOOL, toolNow, TOOLS } from '../../shared/tools.ts';
import type { Abilities, ToolId, ToolInfo } from '../../shared/tools.ts';
import type { Place, Project, Task, TaskView, View } from '../../shared/types.ts';

export const ToolContext = createContext<ToolId>(FIRST_TOOL);

/** この中の文では、このツールの名前を使う */
export const ToolScope = ({ tool, children }: { tool: ToolId; children: ReactNode }): ReactNode => (
  <ToolContext value={tool}>{children}</ToolContext>
);
export const useTool = (): ToolInfo => TOOLS[use(ToolContext)];
export const useToolName = (): string => useTool().name;

/** その所の会話を進めるツール。アプリ設定で選んであれば、どこでも同じ */
export const toolOf = (view: View, x: Pick<Project | Place, 'tool'> | undefined): ToolId =>
  toolNow(
    view.settings.tool,
    x?.tool,
    view.tools.map((t) => t.id),
  );

/** 画面の文に使うツール。会話が動いていない所では、これを使う */
export const appTool = (view: View): ToolId => toolOf(view, undefined);

/** 作業のツール。動いていればそのツール、終わっていれば使ったツール、まだなら選んであるツール */
export function toolOfTask(view: View, task: TaskView): ToolId {
  if (task.act?.tool !== undefined) return task.act.tool;
  if (task.chat !== undefined) return task.chat.tool ?? FIRST_TOOL;
  return toolAt(view, task);
}

/** 作業の場所で選んであるツール */
export function toolAt(view: View, { place, project }: Pick<Task, 'place' | 'project'>): ToolId {
  const home = place === homeId(project);
  return toolOf(
    view,
    home ? view.projects.find((p) => p.id === project) : view.places.find((p) => p.id === place),
  );
}

export const canAt = (view: View, task: Pick<Task, 'place' | 'project'>): Abilities =>
  TOOLS[toolAt(view, task)].can;
