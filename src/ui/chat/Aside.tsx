// メインセッションの会話を写して、元の会話に混ぜずに相談する窓。
import { GitBranch } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProjectView } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { Alert, Button, Care, Field, IconButton, Modal } from '../common/parts.tsx';
import { Reply } from '../common/Reply.tsx';
import { useTool } from '../common/tool.tsx';

/** 会話から分けた相談の窓。閉じても、終わらせるまでは続きから話せる */
export function AsideDialog({
  project,
  at,
  onInsert,
  onClose,
}: {
  project: ProjectView;
  /** ここまでの会話から分ける返事。空なら最後まで */
  at: string;
  onInsert: (text: string) => void;
  onClose: () => void;
}): ReactNode {
  const action = useAction();
  const { name, unit } = useTool();
  const [text, setText, sent] = useDraft(`aside:${project.id}`);
  const { id, aside = null } = project;
  const talk = aside?.talk ?? [];
  const thinking = aside?.state === 'thinking';
  const over = aside?.state === 'over';
  const last = talk.at(-1);
  const from = at === '' || aside !== null ? {} : { from: at };
  const ask = async (): Promise<void> => {
    if (action.busy || thinking || text.trim() === '') return;
    if ((await action.run('askAside', { project: id, text, ...from })) !== null) sent(text);
  };
  const drop = async (): Promise<void> => {
    if ((await action.run('closeAside', { project: id })) !== null) onClose();
  };
  return (
    <Modal title="今の会話から分けて相談" onClose={onClose}>
      <p className="mut">
        {at === '' ? '今までの会話' : '選んだ返事までの会話'}
        をコピーして、別に相談します。元の会話には伝わりません。ファイルの変更やコマンドの実行は、すべて拒否します。返事のたびに
        {unit}を使います。
      </p>
      {at === '' || aside === null || talk.length === 0 ? null : (
        <Care>
          前に始めた相談の続きです。選んだ返事から始める時は、先に「相談を終わらせる」を押してください。
        </Care>
      )}
      {talk.length === 0 ? null : (
        <ol className="plain aside-talk" aria-label="分けた相談">
          {talk.map((t, i) => (
            <li key={i} className={t.who}>
              <span className="sub-label">{t.who === 'me' ? '自分' : name}</span>
              {t.who === 'me' ? <p className="lines">{t.text}</p> : <Reply top={3}>{t.text}</Reply>}
            </li>
          ))}
        </ol>
      )}
      {last?.who === 'kiro' ? (
        <div>
          <Button
            small
            onClick={() => {
              onInsert(`別に相談した結果です。\n${last.text}`);
              onClose();
            }}
          >
            最後の返事を入力欄に入れる
          </Button>
        </div>
      ) : null}
      <output className="mut">{thinking ? `${name}が考えています…` : ''}</output>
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

/** 入力欄の横のボタン。窓は、入力欄の見た目を引き継がないように、入力欄の外に出す */
export const AsideButton = ({ onOpen }: { onOpen: () => void }): ReactNode => (
  <IconButton label="今の会話から分けて相談" onClick={onOpen}>
    <GitBranch size={16} aria-hidden="true" />
  </IconButton>
);
