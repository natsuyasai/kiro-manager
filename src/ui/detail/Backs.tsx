// 応答を待たせずに、裏で動くコマンド。出力を見て、止められる。
import { useContext, useState } from 'react';
import type { ReactNode } from 'react';
import type { ActorView, BackState, BackView, ToolView } from '../../shared/types.ts';
import { ClientContext, messageOf, useAction } from '../common/client.ts';
import { Alert, Button, duration, useNow } from '../common/parts.tsx';

const STATE: Record<BackState, string> = {
  running: '実行中',
  completed: '完了',
  failed: '失敗',
  cancelled: '停止した',
  unknown: '終わり方が不明',
};

export interface BackTarget {
  project: string;
  /** メインセッションならnull */
  task: string | null;
}

function Took({ back }: { back: BackView }): ReactNode {
  const now = useNow();
  const end = back.ended === undefined ? now : Date.parse(back.ended);
  return `${back.ended === undefined ? '開始から' : ''}${duration(end - Date.parse(back.at))}`;
}

function Back({ target, back }: { target: BackTarget; back: BackView }): ReactNode {
  const client = useContext(ClientContext);
  const action = useAction();
  const [out, setOut] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { id, title, state } = back;
  const look = async (): Promise<void> => {
    setBusy(true);
    try {
      setOut((await client.do('backOut', { ...target, id })).text);
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="stack">
      <p>
        <code>{title}</code>{' '}
        <span className="mut">
          {STATE[state]}（<Took back={back} />）
        </span>
      </p>
      <div className="actions">
        <Button
          small
          label={`${title}の${out === null ? '出力を見る' : '出力を更新'}`}
          disabled={busy}
          onClick={() => void look()}
        >
          {out === null ? '出力を見る' : '出力を更新'}
        </Button>
        {out === null ? null : (
          <Button small tone="quiet" label={`${title}の出力を閉じる`} onClick={() => setOut(null)}>
            閉じる
          </Button>
        )}
        {state === 'running' ? (
          <Button
            small
            label={`${title}を停止`}
            disabled={action.busy}
            onClick={() => void action.run('stopBack', { ...target, id })}
          >
            停止
          </Button>
        ) : null}
      </div>
      {out === null ? null : (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 長い出力を、キーボードでもスクロールできるようにする
        <pre tabIndex={0} aria-label={`${title}の出力`}>
          {out === '' ? '（出力はまだありません）' : out}
        </pre>
      )}
      <Alert>{error ?? action.error}</Alert>
    </li>
  );
}

/** 応答を待たせているコマンド。裏に回すと、Kiroは終わるのを待たずに続ける */
function Front({ target, tool }: { target: BackTarget; tool: ToolView }): ReactNode {
  const action = useAction();
  return (
    <li className="stack">
      <p>
        <code>{tool.title}</code> <span className="mut">応答の中で実行中</span>
      </p>
      <div className="actions">
        <Button
          small
          label={`${tool.title}を裏で続ける`}
          disabled={action.busy}
          onClick={() => void action.run('moveBack', { ...target, id: tool.id })}
        >
          裏で続ける
        </Button>
      </div>
      <Alert>{action.error}</Alert>
    </li>
  );
}

export function Backs({
  target,
  act,
  name,
}: {
  target: BackTarget;
  act: ActorView | null;
  /** 「メインセッション」か、作業の名前 */
  name: string;
}): ReactNode {
  const { backs = [], front = [] } = act ?? {};
  if (backs.length === 0 && front.length === 0) return null;
  return (
    <section className="stack" aria-label={`${name}の時間のかかるコマンド`}>
      <p className="sub-label">時間のかかるコマンド</p>
      <ul className="plain backs">
        {front.map((tool) => (
          <Front key={tool.id} target={target} tool={tool} />
        ))}
        {backs.toReversed().map((back) => (
          <Back key={back.id} target={target} back={back} />
        ))}
      </ul>
    </section>
  );
}
