import { useState } from 'react';
import type { ReactNode } from 'react';
import { KIND_LABEL } from '../../shared/states.ts';
import { FIRST_TOOL } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { AreaMode, Look, Place, PlaceInput, Task } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useFormDraft } from '../common/drafts.ts';
import {
  Alert,
  Button,
  Card,
  Care,
  Field,
  Fold,
  QuietEnterContext,
  useSwap,
} from '../common/parts.tsx';
import { FlowChoice } from './FlowCard.tsx';
import type { Way } from './FlowCard.tsx';
import { inputOf, PlaceFields, WhatChanges } from '../settings/PlaceFields.tsx';

const modeOf = (kind: Task['kind'], place: Look | Place): AreaMode => {
  if (kind === 'research') return 'read';
  return place.git === null ? 'plain' : 'worktree';
};

const TITLE: Record<Task['kind'], string> = {
  agree: '共通仕様を決める作業を開始しますか？',
  work: '作業を開始しますか？',
  research: '調査を開始しますか？',
};

interface Props {
  /** 作業を進めるツール */
  tool?: ToolId;
  task: Task;
  place: Place | null;
  /** 自動承認がオン */
  auto?: boolean;
  onDone: () => void;
}

export function StartCard({
  task,
  place,
  tool = FIRST_TOOL,
  auto = false,
  onDone,
}: Props): ReactNode {
  const action = useAction();
  const where = place ?? task.look;
  const isNew = place === null && task.look !== null;
  const words = { title: task.title, goal: task.goal, done: task.done };
  const written = useFormDraft<typeof words & { way: Way; input: PlaceInput | null }>(
    `start:${task.id}`,
    {
      ...words,
      way: task.flow === undefined ? {} : { flow: true },
      input: isNew && where !== null ? inputOf(where) : null,
    },
  );
  const { title, goal, done, way, input } = written.now;
  const reworded = title !== task.title || goal !== task.goal || done !== task.done;
  const [editing, setEditing] = useState(reworded);
  const card = useSwap(editing);
  const over = (): void => {
    written.reset();
    onDone();
  };
  const { field } = action;
  const open = editing || field === 'title' || field === 'goal' || field === 'done';
  const start = async (): Promise<void> => {
    const args = { id: task.id, title, goal, done, place: input, ...way };
    if ((await action.run('approveStart', args)) !== null) over();
  };
  const drop = async (): Promise<void> => {
    if ((await action.run('dropTask', { id: task.id })) !== null) over();
  };
  const name = place?.name ?? task.look?.name ?? '';
  return (
    <Card ref={card} title={`${name}: ${TITLE[task.kind]}`} since={task.since}>
      <QuietEnterContext value>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          {open ? (
            <div className="stack" data-swap>
              <Field
                label="作業名"
                value={title}
                onChange={(next) => written.change({ title: next })}
                error={action.errorOf('title')}
              />
              <Field
                label="内容"
                rows={4}
                value={goal}
                onChange={(next) => written.change({ goal: next })}
                error={action.errorOf('goal')}
              />
              <Field
                label="完了の条件"
                rows={2}
                value={done}
                onChange={(next) => written.change({ done: next })}
                error={action.errorOf('done')}
              />
            </div>
          ) : (
            <dl>
              <dt>作業名</dt>
              <dd>{title}</dd>
              <dt>内容</dt>
              <dd className="lines">{goal}</dd>
              <dt>完了の条件</dt>
              <dd className="lines">{done}</dd>
              <dt>種類</dt>
              <dd>{KIND_LABEL[task.kind]}</dd>
            </dl>
          )}
          {where === null ? null : (
            <div className={isNew ? 'box' : undefined}>
              {isNew ? <h3>このプロジェクトで初めて使うフォルダです</h3> : null}
              <dl>
                <dt>ワークスペース</dt>
                <dd>
                  <code>{where.dir}</code>
                </dd>
              </dl>
              <WhatChanges mode={modeOf(task.kind, where)} place={where} />
              {auto && where.git === null && task.kind !== 'research' ? (
                <Care>
                  自動承認がオンです。このフォルダはGitがないため、自動で許可したコマンドによる変更は、元に戻せないことがあります。
                </Care>
              ) : null}
              {isNew ? (
                <ul className="notes">
                  {where.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}
              {input === null ? null : (
                <>
                  <dl>
                    {where.git === null ? null : (
                      <>
                        <dt>元にするブランチ</dt>
                        <dd>
                          <code>{input.base}</code>
                        </dd>
                        <dt>準備コマンド</dt>
                        <dd>{input.prepare === '' ? 'なし' : <code>{input.prepare}</code>}</dd>
                      </>
                    )}
                    <dt>テストコマンド</dt>
                    <dd>{input.test === '' ? 'なし' : <code>{input.test}</code>}</dd>
                  </dl>
                  <Fold
                    open={field === 'name' || field === 'base'}
                    title="ワークスペースの名前と、実行するコマンドを変更"
                  >
                    <PlaceFields
                      place={where}
                      value={input}
                      onChange={(next) => written.change({ input: next })}
                      action={action}
                    />
                  </Fold>
                </>
              )}
            </div>
          )}
          {task.kind === 'agree' ? null : (
            <FlowChoice tool={tool} way={way} onChange={(next) => written.change({ way: next })} />
          )}
          <Alert>{action.general(['title', 'goal', 'done', 'name', 'base'])}</Alert>
          <div className="actions">
            <Button type="submit" tone="primary" disabled={action.busy}>
              {isNew ? 'このフォルダの使用を許可して開始' : '作業を開始'}
            </Button>
            {/* 同じ場所で入れ替わる。続けて押したEnterが、次のボタンに届かないよう、別のボタンとして作り直す */}
            {open ? (
              <Button
                key="revert"
                disabled={action.busy}
                onClick={() => {
                  written.change(words);
                  setEditing(false);
                }}
              >
                元の内容に戻す
              </Button>
            ) : (
              <Button key="edit" opener onClick={() => setEditing(true)}>
                内容を編集
              </Button>
            )}
            <span className="far" />
            <Button disabled={action.busy} onClick={() => void drop()}>
              開始せずに中止
            </Button>
          </div>
        </form>
      </QuietEnterContext>
    </Card>
  );
}
