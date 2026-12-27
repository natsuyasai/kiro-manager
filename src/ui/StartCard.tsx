import { useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { KIND_LABEL } from '../shared/states.ts';
import type { AreaMode, Look, Place, PlaceInput, Task } from '../shared/types.ts';
import { useAction } from './client.ts';
import type { Action } from './client.ts';
import { Alert, Button, Card, Care, Field, megabytes } from './parts.tsx';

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
  const commands = '確認なしで、管理役が動かします。空なら動かしません。';
  return (
    <div className="stack">
      <div className="pair">
        <Field
          label="場所の名前"
          value={value.name}
          onChange={(name) => set({ name })}
          error={action.errorOf('name')}
        />
        {place.git === null ? null : (
          <Field
            label="写しの元にするブランチ"
            value={value.base}
            onChange={(base) => set({ base })}
            error={action.errorOf('base')}
          />
        )}
      </div>
      <Field
        label="ここにあるもの（メインに伝える説明。なくてもよい）"
        value={value.about}
        onChange={(about) => set({ about })}
      />
      <div className="pair">
        {place.git === null ? null : (
          <Field
            label="準備のコマンド"
            value={value.prepare}
            onChange={(prepare) => set({ prepare })}
            hint={`写しを作った後に1回。${commands}`}
          />
        )}
        <Field
          label="テストのコマンド"
          value={value.test}
          onChange={(test) => set({ test })}
          hint={`「終わった」という報告の後に、${commands}`}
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
  if (mode === 'read') return <p>読むだけです。ファイルを変えようとしたら断ります。</p>;
  if (mode === 'worktree') {
    return <p>作業用の写しを作り、そこで変えます。元のフォルダは変わりません。</p>;
  }
  const { size } = place;
  return (
    <>
      <Care>
        Gitがないため、このフォルダのファイルを直接変えます。
        {size === null || size.tooLarge
          ? '大きいフォルダのため、Kiroの編集機能で変えるファイルだけを、直前に保管します。コマンドが変えたものは戻せません。'
          : `始める前に、元の中身（${size.files}ファイル、${megabytes(size.bytes)}）を保管するので、差分を見て戻せます。`}
      </Care>
      {size !== null && size.big.length > 0 ? (
        <Care>大きすぎて保管しないため、変わると戻せないファイル: {size.big.join('、')}</Care>
      ) : null}
    </>
  );
}

const TITLE: Record<Task['kind'], string> = {
  agree: '先に決める作業を始めてよいですか？',
  work: '作業を始めてよいですか？',
  research: '調べる作業を始めてよいですか？',
};

interface Props {
  task: Task;
  place: Place | null;
  onDone: () => void;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}

export function StartCard({ task, place, onDone, headingRef }: Props): ReactNode {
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
    <Card title={`${name}で、${TITLE[task.kind]}`} since={task.since} headingRef={headingRef}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        {open ? (
          <div className="stack">
            <Field label="題名" value={title} onChange={setTitle} error={action.errorOf('title')} />
            <Field
              label="すること"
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
            <dt>題名</dt>
            <dd>{title}</dd>
            <dt>すること</dt>
            <dd className="lines">{goal}</dd>
            <dt>完了の条件</dt>
            <dd className="lines">{done}</dd>
            <dt>種類</dt>
            <dd>{KIND_LABEL[task.kind]}</dd>
          </dl>
        )}
        {where === null ? null : (
          <section className={isNew ? 'box' : undefined} aria-label="始める場所">
            {isNew ? <h3>このプロジェクトで初めて使う場所です</h3> : null}
            <dl>
              <dt>始める場所</dt>
              <dd>
                <code>{where.dir}</code>
              </dd>
            </dl>
            <WhatChanges mode={modeOf(task.kind, where)} place={where} />
            {isNew ? (
              <ul className="notes">
                {where.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : null}
            {input === null ? null : (
              <PlaceFields place={where} value={input} onChange={setInput} action={action} />
            )}
          </section>
        )}
        <Alert>{action.general(['title', 'goal', 'done', 'name', 'base'])}</Alert>
        <div className="actions">
          <Button type="submit" tone="primary" disabled={action.busy}>
            {isNew ? 'この場所を許可して始める' : 'この内容で始める'}
          </Button>
          {open ? null : <Button onClick={() => setEditing(true)}>内容を直す</Button>}
          <span className="far" />
          <Button disabled={action.busy} onClick={() => void drop()}>
            見送る
          </Button>
        </div>
      </form>
    </Card>
  );
}
