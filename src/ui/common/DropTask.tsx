// 作業を中止するボタン。変更がどうなるかを先に見せる。
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Area, Task } from '../../shared/types.ts';
import { useAction } from './client.ts';
import { Alert, Button, ConfirmDialog } from './parts.tsx';

export function DropTask({
  task,
  area,
  tone = 'plain',
  onDone,
}: {
  task: Pick<Task, 'id' | 'title'>;
  area: Area | null;
  tone?: 'plain' | 'danger';
  onDone?: () => void;
}): ReactNode {
  const action = useAction();
  const [asking, setAsking] = useState(false);
  const drop = async (): Promise<void> => {
    if ((await action.run('dropTask', { id: task.id })) === null) return;
    setAsking(false);
    onDone?.();
  };
  return (
    <>
      <Button tone={tone} onClick={() => setAsking(true)}>
        この作業を中止
      </Button>
      {asking ? (
        <ConfirmDialog
          title={`「${task.title}」を中止しますか？`}
          action="作業を中止"
          danger
          busy={action.busy}
          onClose={() => setAsking(false)}
          onYes={() => void drop()}
        >
          <p>
            中止した作業は再開できません。
            {area === null
              ? 'まだ何も変更していません。'
              : `変更は削除されず、${
                  area.mode === 'plain'
                    ? '元のフォルダに残ります。元に戻す時は、中止する前に、詳細の「変更を元に戻す」を使ってください。'
                    : '作業用コピーとブランチに残ります。'
                }`}
          </p>
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
