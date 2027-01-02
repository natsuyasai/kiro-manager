// ワークフローを使うかの選択と、始める前の計画の承認。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { FIRST_ROUNDS, KIND_SHORT, ROUNDS } from '../../shared/states.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { Task } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { Alert, Button, Card, Checkbox, Field } from '../common/parts.tsx';

/** 作業の進め方。どちらもなければ、1つの会話で進める */
export interface Way {
  flow?: boolean;
  rounds?: number;
}

/** 作業を始める時に、ワークフローを使うか、できるまで繰り返すかを選ぶ。両方は選べない */
export function FlowChoice({
  tool,
  way,
  onChange,
}: {
  /** 作業を進めるツール。ワークフローも、繰り返す進め方もできなければ、何も出さない */
  tool: ToolId;
  way: Way;
  onChange: (way: Way) => void;
}): ReactNode {
  const { flow = false, rounds } = way;
  const looped = rounds !== undefined;
  const { name, unit, can } = TOOLS[tool];
  if (!can.flows && !can.goals) return null;
  return (
    <div>
      <div className="ways">
        <Checkbox checked={flow} onChange={(on) => onChange(on ? { flow: true } : {})}>
          ワークフローを使う
        </Checkbox>
        <Checkbox checked={looped} onChange={(on) => onChange(on ? { rounds: FIRST_ROUNDS } : {})}>
          できるまで繰り返す（{name}のゴール）
        </Checkbox>
        {looped ? (
          <label className="send-to">
            繰り返しの上限
            <select value={rounds} onChange={(e) => onChange({ rounds: Number(e.target.value) })}>
              {ROUNDS.map((r) => (
                <option key={r} value={r}>
                  {r}回
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <p className="hint">
        {flow
          ? `作業をいくつかの段に分け、段ごとに別のセッションが進めます。始まる前に計画を確認できます。通常より多く${unit}を使います。`
          : looped
            ? `完了の条件を満たすまで、${name}が確かめてはやり直します。計画の確認はなく、すぐに始まります。繰り返すほど${unit}を使います。`
            : `どちらも、通常より多く${unit}を使います。選ぶと、進め方の説明が出ます。`}
      </p>
    </div>
  );
}

interface Props {
  task: Task;
  place: string;
  onDone: () => void;
}

export function PlanCard({ task, place, onDone }: Props): ReactNode {
  const action = useAction();
  const [changing, setChanging] = useState(false);
  const [words, setWords] = useDraft(`plan:${task.id}`);
  const plan = task.report?.plan ?? [];
  const answer = async (yes: boolean): Promise<void> => {
    if ((await action.run('answerPlan', { id: task.id, yes })) !== null) onDone();
  };
  const send = async (): Promise<void> => {
    if (action.busy || words.trim() === '') return;
    if ((await action.run('answer', { id: task.id, text: words })) === null) return;
    setWords('');
    onDone();
  };
  return (
    <Card title={`${place}: この計画でワークフローを開始しますか？`} since={task.since}>
      <p className="lines">{task.report?.summary}</p>
      <ol className="plain steps" aria-label="ワークフローの計画">
        {plan.map((p) => (
          <li key={p.id}>
            <span className="row">
              <b>{p.title}</b>
              <span className="tag">{p.changes ? KIND_SHORT.work : KIND_SHORT.research}</span>
            </span>
            <span className="mut lines">{p.what}</span>
          </li>
        ))}
      </ol>
      <p className="mut">
        開始した後も、段の中のコマンドは、これまでと同じように確認します。進み具合は「詳細」に表示します。
      </p>
      {changing ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <Field
            label="変更してほしい内容"
            rows={3}
            value={words}
            onChange={setWords}
            onSend={() => void send()}
          />
          <div className="actions">
            <Button type="submit" tone="primary" disabled={action.busy || words.trim() === ''}>
              変更の依頼を送信
            </Button>
            <Button onClick={() => setChanging(false)}>キャンセル</Button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <Button tone="primary" disabled={action.busy} onClick={() => void answer(true)}>
            計画を承認して開始
          </Button>
          <Button onClick={() => setChanging(true)}>計画の変更を依頼</Button>
          <span className="far" />
          <Button disabled={action.busy} onClick={() => void answer(false)}>
            ワークフローを使わずに進める
          </Button>
        </div>
      )}
      <Alert>{action.error}</Alert>
    </Card>
  );
}
