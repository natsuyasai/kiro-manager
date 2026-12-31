// 会話を進めるツールの、名前と選び方。選ぶと、すぐに保存する。
import { createContext, use, useId } from 'react';
import type { ReactNode } from 'react';
import { homeId } from '../../shared/places.ts';
import { FIRST_TOOL, TOOL_IDS, toolFor, TOOLS } from '../../shared/tools.ts';
import type { Abilities, ToolId, ToolInfo } from '../../shared/tools.ts';
import type { Place, Project, Task, TaskView, View } from '../../shared/types.ts';
import { useAction } from './client.ts';
import { Alert, Care } from './parts.tsx';

const ToolContext = createContext<ToolId>(FIRST_TOOL);

/** この中の文では、このツールの名前を使う */
export const ToolScope = ({ tool, children }: { tool: ToolId; children: ReactNode }): ReactNode => (
  <ToolContext value={tool}>{children}</ToolContext>
);
export const useTool = (): ToolInfo => TOOLS[use(ToolContext)];
export const useToolName = (): string => useTool().name;

export const toolOf = (view: View, x: Pick<Project | Place, 'tool'> | undefined): ToolId =>
  toolFor(
    x?.tool,
    view.tools.map((t) => t.id),
  );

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

/** ツールを変えると、使えなくなること */
const LOST: readonly [keyof Abilities, string][] = [
  ['flows', 'ワークフローと、できるまで繰り返す進め方'],
  ['aside', '会話から分けた相談'],
  ['backs', '裏で動くコマンド'],
  ['code', 'コードの索引'],
  ['memory', 'ツールが自分で覚えたことの一覧'],
  ['agents', 'エージェントの切り替え'],
  ['hooks', 'hooks'],
];

export interface ToolTarget {
  /** 「メインセッション」か、ワークスペースの名前 */
  name: string;
  project: string;
  /** メインセッションならnull */
  place: string | null;
  tool: ToolId;
}

export function ToolPicker({
  target: { name, project, place, tool },
  view,
}: {
  target: ToolTarget;
  view: View;
}): ReactNode {
  const id = useId();
  const action = useAction();
  const here = view.tools.map((t) => t.id);
  const lost = LOST.filter(([key]) => !TOOLS[tool].can[key]).map(([, text]) => text);
  // 選べるものが1つだけなら、選ぶ欄を出さない
  if (here.length < 2 && (here[0] ?? tool) === tool) return null;
  return (
    <div className="stack">
      <div className="model-pick">
        <div>
          <label htmlFor={id}>ツール</label>
          <select
            id={id}
            aria-label={`${name}のツール`}
            value={tool}
            disabled={action.busy}
            onChange={(e) => {
              const next = TOOL_IDS.find((t) => t === e.target.value);
              if (next !== undefined) void action.run('setTool', { project, place, tool: next });
            }}
          >
            {TOOL_IDS.filter((t) => here.includes(t) || t === tool).map((t) => (
              <option key={t} value={t}>
                {TOOLS[t].name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {here.includes(tool) ? null : (
        <Care>
          {TOOLS[tool].name}
          が、このPCに見つかりません。このままでは、次の応答を始めずに停止します。
        </Care>
      )}
      {lost.length === 0 ? null : (
        <p className="hint">
          {TOOLS[tool].name}では、次のことは使えません: {lost.join('、')}。
        </p>
      )}
      <Alert>{action.error}</Alert>
    </div>
  );
}

export const TOOL_HINT =
  '変更は、次の応答から効きます。これまでの記録を引き継いだ、新しいセッションで続けます。';

/** 詳細に出す欄 */
export function ToolSection({ target, view }: { target: ToolTarget; view: View }): ReactNode {
  if (view.tools.length < 2 && (view.tools[0]?.id ?? target.tool) === target.tool) return null;
  return (
    <section className="stack" aria-label="ツール">
      <h3>ツール</h3>
      <ToolPicker target={target} view={view} />
      <p className="hint">{TOOL_HINT}</p>
    </section>
  );
}
