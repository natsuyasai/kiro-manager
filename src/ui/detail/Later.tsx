// 後でやること。書き留めて、始めたい時に依頼にする。
import { Play, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectView } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { Alert, Button, ConfirmDialog, Field, Fold, IconButton } from '../common/parts.tsx';

export function LaterSection({ project }: { project: ProjectView }): ReactNode {
  const action = useAction();
  const [text, setText, sent] = useDraft(`later:${project.id}`);
  const all = project.later ?? [];
  /** 消す前に確かめているもの */
  const [dropping, setDropping] = useState<{ id: string; text: string } | null>(null);
  const add = async (): Promise<void> => {
    if (action.busy || text.trim() === '') return;
    if ((await action.run('addLater', { project: project.id, text })) !== null) sent(text);
  };
  const of = (id: string): { project: string; id: string } => ({ project: project.id, id });
  return (
    <Fold
      className="later-group"
      open={all.length > 0}
      title={all.length === 0 ? '後でやること' : `後でやること ${all.length}件`}
    >
      <section className="stack" aria-label="後でやること">
        {all.length === 0 ? null : (
          <ul className="plain later">
            {all.map((x) => (
              <li key={x.id}>
                <span className="lines">{x.text}</span>
                <Button
                  small
                  label={`今から始める: ${x.text}`}
                  disabled={action.busy}
                  onClick={() => void action.run('startLater', of(x.id))}
                >
                  <Play size={12} aria-hidden="true" />
                  始める
                </Button>
                <IconButton label={`削除: ${x.text}`} onClick={() => setDropping(x)}>
                  <Trash2 size={16} aria-hidden="true" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <Field
          label="後でやることを書き留める"
          placeholder="思いついたこと"
          hint="始めるまで、セッションには渡しません。"
          value={text}
          onChange={setText}
          onEnter={() => void add()}
          error={action.errorOf('later')}
          beside={
            <Button disabled={action.busy || text.trim() === ''} onClick={() => void add()}>
              書き留める
            </Button>
          }
        />
        <Alert>{action.general(['later'])}</Alert>
        {dropping === null ? null : (
          <ConfirmDialog
            title="後でやることから削除しますか？"
            action="後でやることを削除"
            danger
            onYes={() => {
              setDropping(null);
              void action.run('dropLater', of(dropping.id));
            }}
            onClose={() => setDropping(null)}
          >
            <p className="lines">{dropping.text}</p>
          </ConfirmDialog>
        )}
      </section>
    </Fold>
  );
}
