// アプリ全体で使うツールの選び方。初めて使う時の窓と、アプリ設定の欄。
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { lostWith, TOOL_IDS, TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Care, ConfirmDialog, Modal } from '../common/parts.tsx';
import { APP_PARTS } from './Groups.tsx';

const versionOf = (view: View, id: ToolId): string | undefined =>
  view.tools.find((t) => t.id === id)?.version;

/** 選んだツールでは使えないこと */
function Lost({ tool }: { tool: ToolId }): ReactNode {
  const lost = lostWith(tool);
  return lost.length === 0 ? null : (
    <p className="hint">
      {TOOLS[tool].name}では、次のことは使えません: {lost.join('、')}
      。使えないものは、画面に出しません。
    </p>
  );
}

/** ツールを1つ選ぶ欄。このPCにないツールは、選べない */
function Choices({
  view,
  now,
  legend,
  disabled,
  onPick,
}: {
  view: View;
  now: ToolId | undefined;
  legend: string;
  disabled: boolean;
  onPick: (tool: ToolId) => void;
}): ReactNode {
  const name = useId();
  return (
    <fieldset className="choices">
      <legend>{legend}</legend>
      {TOOL_IDS.map((id) => {
        const version = versionOf(view, id);
        const note = `${id}-${name}`;
        return (
          <label key={id}>
            <input
              type="radio"
              name={name}
              checked={now === id}
              disabled={disabled || (version === undefined && now !== id)}
              aria-label={TOOLS[id].name}
              aria-describedby={note}
              onChange={() => onPick(id)}
            />
            <span>
              {TOOLS[id].name}{' '}
              <small id={note} className="mut">
                {version === undefined
                  ? '（このPCに見つかりません）'
                  : /^\d/.test(version)
                    ? `（バージョン ${version}）`
                    : version === ''
                      ? '（このPCにあります）'
                      : `（${version}）`}
              </small>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** 初めて使う時と、前の版から更新した後に、一度だけ出す窓。選ぶまで閉じられない */
export function FirstTool({ view }: { view: View }): ReactNode {
  const action = useAction();
  const only = view.tools.length === 1 ? view.tools[0]?.id : undefined;
  const [picked, setPicked] = useState<ToolId | undefined>(only);
  const start = async (): Promise<void> => {
    if (picked !== undefined) await action.run('setTool', { tool: picked });
  };
  return (
    <Modal title="使うツールを選ぶ" onClose={() => undefined}>
      <p>
        このアプリで会話を進めるツールを、1つ選びます。画面の文言と項目は、選んだツール向けになります。
      </p>
      <Choices
        view={view}
        now={picked}
        legend="使うツール"
        disabled={action.busy}
        onPick={setPicked}
      />
      {view.tools.length < TOOL_IDS.length ? (
        <p className="hint">
          見つからないツールは、インストールしてから、このアプリを起動し直すと選べます。
        </p>
      ) : null}
      {picked === undefined ? null : <Lost tool={picked} />}
      {/* 前の版で、会話をしたか、ツールを選んだことがある時だけ */}
      {view.projects.every((p) => p.tool === undefined && p.chat === undefined) ? null : (
        <p className="hint">
          前の版で、メインセッションやワークスペースごとに選んだツールは使わなくなり、ここで選んだツールにそろいます。進行中の会話は、次の応答から、記録を引き継いだ新しいセッションで続けます。
        </p>
      )}
      <p className="hint">後から、アプリ設定の「{APP_PARTS.tool}」で変えられます。</p>
      <Alert>{action.error}</Alert>
      <div className="actions end">
        <Button
          tone="primary"
          disabled={picked === undefined || action.busy}
          onClick={() => void start()}
        >
          {picked === undefined ? 'ツールを選んでください' : `${TOOLS[picked].name}で始める`}
        </Button>
      </div>
    </Modal>
  );
}

/** 今のツールを変えると、いつから、何が変わるか */
const toolHint = (now: ToolId | undefined): string =>
  `変更は、次の応答から効きます。これまでの記録を引き継いだ、新しいセッションで続けます。動いている応答は、今のツールのまま終わります。${
    now !== undefined && TOOLS[now].can.backs ? '裏で動いているコマンドは止まります。' : ''
  }モデルとエージェントは、ツールごとに覚えています。`;

/** アプリ設定の欄。変える前に、確かめる */
export function AppToolSection({ view }: { view: View }): ReactNode {
  const action = useAction();
  const [next, setNext] = useState<ToolId | null>(null);
  const now = view.settings.tool;
  const change = async (tool: ToolId): Promise<void> => {
    await action.run('setTool', { tool });
    setNext(null);
  };
  return (
    <section className="stack" aria-label="使うツール">
      <h2>使うツール</h2>
      <Choices
        view={view}
        now={now}
        legend="会話を進めるツール"
        disabled={action.busy}
        onPick={(tool) => (now === undefined ? void change(tool) : setNext(tool))}
      />
      {now === undefined || versionOf(view, now) !== undefined ? null : (
        <Care>
          {TOOLS[now].name}
          が、このPCに見つかりません。このままでは、次の応答を始めずに停止します。インストールしてこのアプリを起動し直すか、ほかのツールを選んでください。
        </Care>
      )}
      {now === undefined ? null : <Lost tool={now} />}
      <p className="hint">
        メインセッションも、どのワークスペースの作業も、ここで選んだツールで進めます。
        {toolHint(now)}
      </p>
      <Alert>{action.error}</Alert>
      {next === null ? null : (
        <ConfirmDialog
          title={`使うツールを${TOOLS[next].name}に変更しますか？`}
          action={`${TOOLS[next].name}に変更`}
          busy={action.busy}
          onYes={() => void change(next)}
          onClose={() => setNext(null)}
        >
          <p>{toolHint(now)}</p>
          <Lost tool={next} />
        </ConfirmDialog>
      )}
    </section>
  );
}
