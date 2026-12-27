import { useState } from 'react';
import type { ReactNode } from 'react';
import { KIND_LABEL } from '../../shared/states.ts';
import type { AreaMode, Look, Place, PlaceInput, Task } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import type { Action } from '../common/client.ts';
import { Alert, Button, Card, Care, Field, Fold, megabytes } from '../common/parts.tsx';

export const inputOf = (p: Look | Place): PlaceInput => ({
  name: p.name,
  base: p.git?.base ?? '',
  about: 'about' in p ? p.about : '',
  prepare: p.prepare,
  test: p.test,
});

/** 場所の設定の欄。初めて使う時と、後で直す時に使う */
export function PlaceFields({
  place,
  value,
  onChange,
  action,
}: {
  place: Look | Place;
  value: PlaceInput;
  onChange: (value: PlaceInput) => void;
  action: Action;
}): ReactNode {
  const set = (change: Partial<PlaceInput>): void => onChange({ ...value, ...change });
  const commands = 'このアプリが、確認を表示せずに実行します。空欄なら実行しません。';
  return (
    <div className="stack">
      <div className="pair">
        <Field
          label="ワークスペース名"
          value={value.name}
          onChange={(name) => set({ name })}
          error={action.errorOf('name')}
        />
        {place.git === null ? null : (
          <Field
            label="作業用コピーの元にするブランチ"
            value={value.base}
            onChange={(base) => set({ base })}
            error={action.errorOf('base')}
          />
        )}
      </div>
      <Field
        label="説明（任意。メインセッションがワークスペースを選ぶ時に使います）"
        value={value.about}
        onChange={(about) => set({ about })}
      />
      <div className="pair">
        {place.git === null ? null : (
          <Field
            label="準備コマンド（任意）"
            value={value.prepare}
            onChange={(prepare) => set({ prepare })}
            hint={`作業用コピーを作成した後に1回だけ、${commands}`}
          />
        )}
        <Field
          label="テストコマンド（任意）"
          value={value.test}
          onChange={(test) => set({ test })}
          hint={`作業が終わるたびに、${commands}`}
        />
      </div>
    </div>
  );
}

const modeOf = (kind: Task['kind'], place: Look | Place): AreaMode => {
  if (kind === 'research') return 'read';
  return place.git === null ? 'plain' : 'worktree';
};

/** 始める前に、どこが変わるかを伝える */
export function WhatChanges({ mode, place }: { mode: AreaMode; place: Look | Place }): ReactNode {
  if (mode === 'read')
    return <p>ファイルを読むだけです。変更しようとした時は、自動で拒否します。</p>;
  if (mode === 'worktree') {
    return (
      <p>作業用コピー（Gitのworktree）を作成し、その中で変更します。元のフォルダは変わりません。</p>
    );
  }
  const { size } = place;
  return (
    <>
      <Care>
        Gitがないため、このフォルダのファイルを直接変更します。
        {size === null || size.tooLarge
          ? '大きいフォルダのため、バックアップするのは、Kiroの編集機能で変更するファイルだけです。コマンドによる変更は元に戻せません。'
          : `開始前に全体（${size.files}ファイル、${megabytes(size.bytes)}）をバックアップするため、後で差分を確認して元に戻せます。`}
      </Care>
      {size !== null && size.big.length > 0 ? (
        <Care>
          大きすぎてバックアップできず、変更されると元に戻せないファイル: {size.big.join('、')}
        </Care>
      ) : null}
    </>
  );
}

const TITLE: Record<Task['kind'], string> = {
  agree: '共通仕様を決める作業を開始しますか？',
  work: '作業を開始しますか？',
  research: '調査を開始しますか？',
};

interface Props {
  task: Task;
  place: Place | null;
  /** 自動承認がオン */
  auto?: boolean;
  onDone: () => void;
}

export function StartCard({ task, place, auto = false, onDone }: Props): ReactNode {
  const action = useAction();
  const [title, setTitle] = useState(task.title);
  const [goal, setGoal] = useState(task.goal);
  const [done, setDone] = useState(task.done);
  const [editing, setEditing] = useState(false);
  const where = place ?? task.look;
  const isNew = place === null && task.look !== null;
  const [input, setInput] = useState<PlaceInput | null>(
    isNew && where !== null ? inputOf(where) : null,
  );
  const { field } = action;
  const open = editing || field === 'title' || field === 'goal' || field === 'done';
  const start = async (): Promise<void> => {
    const args = { id: task.id, title, goal, done, place: input };
    if ((await action.run('approveStart', args)) !== null) onDone();
  };
  const drop = async (): Promise<void> => {
    if ((await action.run('dropTask', { id: task.id })) !== null) onDone();
  };
  const name = place?.name ?? task.look?.name ?? '';
  return (
    <Card title={`${name}: ${TITLE[task.kind]}`} since={task.since}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        {open ? (
          <div className="stack">
            <Field
              label="作業名"
              value={title}
              onChange={setTitle}
              error={action.errorOf('title')}
            />
            <Field
              label="内容"
              rows={4}
              value={goal}
              onChange={setGoal}
              error={action.errorOf('goal')}
            />
            <Field
              label="完了の条件"
              rows={2}
              value={done}
              onChange={setDone}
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
          <section className={isNew ? 'box' : undefined} aria-label="ワークスペース">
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
                  <PlaceFields place={where} value={input} onChange={setInput} action={action} />
                </Fold>
              </>
            )}
          </section>
        )}
        <Alert>{action.general(['title', 'goal', 'done', 'name', 'base'])}</Alert>
        <div className="actions">
          <Button type="submit" tone="primary" disabled={action.busy}>
            {isNew ? 'このフォルダの使用を許可して開始' : '作業を開始'}
          </Button>
          {open ? null : <Button onClick={() => setEditing(true)}>内容を編集</Button>}
          <span className="far" />
          <Button disabled={action.busy} onClick={() => void drop()}>
            開始せずに中止
          </Button>
        </div>
      </form>
    </Card>
  );
}
