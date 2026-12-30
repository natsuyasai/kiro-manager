// メインセッションの会話を写して、元の会話に混ぜずに相談する窓。
import { GitBranch } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectView } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { Alert, Button, Care, Field, IconButton, Modal } from '../common/parts.tsx';
import { Reply } from '../common/Reply.tsx';

function AsideDialog({
  project,
  onInsert,
  onClose,
}: {
  project: ProjectView;
  onInsert: (text: string) => void;
  onClose: () => void;
}): ReactNode {
  const action = useAction();
  const [text, setText, sent] = useDraft(`aside:${project.id}`);
  const { id, aside = null } = project;
  const talk = aside?.talk ?? [];
  const thinking = aside?.state === 'thinking';
  const over = aside?.state === 'over';
  const last = talk.at(-1);
  const ask = async (): Promise<void> => {
    if (action.busy || thinking || text.trim() === '') return;
    if ((await action.run('askAside', { project: id, text })) !== null) sent(text);
  };
  const drop = async (): Promise<void> => {
    if ((await action.run('closeAside', { project: id })) !== null) onClose();
  };
  return (
    <Modal title="今の会話から分けて相談" onClose={onClose}>
      <p className="mut">
        ここまでの会話をコピーして、別に相談します。元の会話には伝わりません。ファイルの変更やコマンドの実行は、すべて拒否します。返事のたびにクレジットを使います。
      </p>
      {talk.length === 0 ? null : (
        <ol className="plain aside-talk" aria-label="分けた相談">
          {talk.map((t, i) => (
            <li key={i} className={t.who}>
              <span className="sub-label">{t.who === 'me' ? '自分' : 'Kiro'}</span>
              {t.who === 'me' ? <p className="lines">{t.text}</p> : <Reply top={3}>{t.text}</Reply>}
            </li>
          ))}
        </ol>
      )}
      <output className="mut">{thinking ? 'Kiroが考えています…' : ''}</output>
      {aside?.state === 'failed' ? <Alert>{aside.why}</Alert> : null}
      {over ? (
        <Care>
          元の会話が新しくなったため、この相談は続けられません。続ける時は、終わらせてから始め直してください。
        </Care>
      ) : (
        <Field
          label="相談の内容"
          rows={3}
          value={text}
          onChange={setText}
          onSend={() => void ask()}
          hint="例: 別の作り方をした場合の、良い点と悪い点は？"
          error={action.errorOf('text')}
        />
      )}
      <Alert>{action.general(['text'])}</Alert>
      <div className="actions">
        {over ? null : (
          <Button
            tone="primary"
            disabled={action.busy || thinking || text.trim() === ''}
            onClick={() => void ask()}
          >
            相談する
          </Button>
        )}
        {last?.who === 'kiro' ? (
          <Button
            onClick={() => {
              onInsert(`別に相談した結果です。\n${last.text}`);
              onClose();
            }}
          >
            最後の返事を入力欄に入れる
          </Button>
        ) : null}
        <span className="far" />
        {aside === null ? null : (
          <Button disabled={action.busy} onClick={() => void drop()}>
            相談を終わらせる
          </Button>
        )}
        <Button onClick={onClose}>閉じる</Button>
      </div>
    </Modal>
  );
}

/** 入力欄の横のボタン。閉じても、終わらせるまでは続きから話せる */
export function AsideButton({
  project,
  onInsert,
}: {
  project: ProjectView;
  onInsert: (text: string) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton label="今の会話から分けて相談" onClick={() => setOpen(true)}>
        <GitBranch size={16} aria-hidden="true" />
      </IconButton>
      {open ? (
        <AsideDialog project={project} onInsert={onInsert} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
