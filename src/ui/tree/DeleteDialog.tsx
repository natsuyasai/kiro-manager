// プロジェクトを削除する窓。消えるもの、失われる結果、残るものを、押す前にすべて見せる。
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { DeletePreview, ShelfProject } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useToolName } from '../common/tool.tsx';
import {
  Alert,
  Care,
  Checkbox,
  ConfirmDialog,
  Fold,
  megabytes,
  PathText,
} from '../common/parts.tsx';

const SHOWN = 5;
/** プロジェクトのフォルダに、メインセッションが作った分のバックアップの名前 */
const OWN = 'メインセッションの成果物';

const some = (names: readonly string[]): string =>
  names.length <= SHOWN
    ? names.join('、')
    : `${names.slice(0, SHOWN).join('、')}、ほか${names.length - SHOWN}件`;

/** 削除すると失われる、作業の結果 */
function Losses({ preview }: { preview: DeletePreview }): ReactNode {
  const copies = preview.copies.filter((c) => c.dirty.length + c.loose > 0 || c.why !== '');
  const backups = preview.backups.filter((b) => b.files.length > 0);
  if (copies.length + backups.length === 0) return null;
  return (
    <section className="stack" aria-label="失われる結果">
      <Care>まだ残っている結果が、次のとおり失われます。</Care>
      <ul className="notes">
        {copies.map((c) => (
          <li key={c.dir}>
            <b>{c.place}</b>の作業用コピー:{' '}
            {[
              c.dirty.length === 0
                ? ''
                : `コミットしていない変更が${c.dirty.length}件（${some(c.dirty)}）`,
              c.loose === 0 ? '' : `ブランチに入っていないコミットが${c.loose}件`,
              c.why,
            ]
              .filter((x) => x !== '')
              .join('。')}
          </li>
        ))}
        {backups.map((b) => (
          <li key={b.dir}>
            <b>{b.place}</b>: 変更した{b.files.length}件（{some(b.files)}
            ）を、元に戻せなくなります。現在のファイルは残ります。
          </li>
        ))}
      </ul>
    </section>
  );
}

function Goes({ preview: p }: { preview: DeletePreview }): ReactNode {
  const ignored = p.copies.flatMap((c) => c.ignored);
  const bytes = p.backups.reduce((n, b) => n + b.bytes, 0);
  const lines = [
    p.msgs + p.jobs + p.tasks + p.perms === 0
      ? ''
      : `会話${p.msgs}件（渡したファイルのコピーを含む）、依頼${p.jobs}件、計画${p.plans}件、作業${p.tasks}件、許可の履歴${p.perms}件`,
    p.places.length === 0 ? '' : `ワークスペースの登録${p.places.length}件`,
    p.copies.length === 0 ? '' : `作業用コピー${p.copies.length}件`,
    p.backups.length === 0
      ? ''
      : `変更前のバックアップ${p.backups.length}件（${megabytes(bytes)}）`,
  ].filter((x) => x !== '');
  return (
    <section className="stack" aria-label="削除するもの">
      <h3>削除するもの</h3>
      <ul className="notes">
        {lines.length === 0 ? <li>プロジェクトの設定</li> : null}
        {lines.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      {ignored.length === 0 ? null : (
        <Fold title={`作業用コピーの中の、Gitで管理していないファイル（${ignored.length}件）`}>
          <pre>{ignored.join('\n')}</pre>
        </Fold>
      )}
    </section>
  );
}

function Stays({ preview: p, folder }: { preview: DeletePreview; folder: boolean }): ReactNode {
  const branches = p.copies.filter((c) => c.branch !== '');
  const tool = useToolName();
  return (
    <section className="stack" aria-label="残るもの">
      <h3>残るもの</h3>
      <ul className="notes">
        {p.places.map((x) => (
          <li key={x.dir}>
            ワークスペース「{x.name}」のフォルダ: <PathText>{x.dir}</PathText>
          </li>
        ))}
        {branches.map((c) => (
          <li key={c.branch}>
            {c.place}のブランチ: <code>{c.branch}</code>
            {c.merged ? '' : '（まだマージしていません）'}
          </li>
        ))}
        {p.folder === null || folder ? null : (
          <li>
            プロジェクトのフォルダ: <PathText>{p.folder.dir}</PathText>
            {p.backups.some((b) => b.place === OWN)
              ? '。メインセッションの成果物も残ります。'
              : null}
            {p.folder.why === '' ? null : <span className="mut"> {p.folder.why}</span>}
          </li>
        )}
        <li>{tool}が自分で保存している履歴（このアプリは触りません）</li>
      </ul>
    </section>
  );
}

export function DeleteDialog({
  project,
  onDone,
  onClose,
}: {
  project: Pick<ShelfProject, 'id' | 'name'>;
  onDone: () => void;
  onClose: () => void;
}): ReactNode {
  const { id, name } = project;
  const { run: ask, error: unseen } = useAction();
  const action = useAction();
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [changed, setChanged] = useState(false);
  const [folder, setFolder] = useState(false);
  const look = useCallback(
    async () => await ask('deleteProject', { id, sure: false, stamp: '', folder: false }),
    [ask, id],
  );
  useEffect(() => {
    let left = false;
    const first = async (): Promise<void> => {
      const r = await look();
      if (!left && r !== null) setPreview(r.preview);
    };
    void first();
    return () => {
      left = true;
    };
  }, [look]);
  const remove = async (): Promise<void> => {
    const args = { id, sure: true, stamp: preview?.stamp ?? '', folder };
    const r = await action.run('deleteProject', args);
    if (r === null) return;
    if (r.preview === null) {
      onDone();
      return;
    }
    setPreview(r.preview);
    setChanged(true);
    if (r.preview.folder?.why !== '') setFolder(false);
  };
  const own = preview?.folder ?? null;
  return (
    <ConfirmDialog
      title={`「${name}」を削除しますか？`}
      action={folder ? 'プロジェクトとフォルダを削除' : 'プロジェクトを削除'}
      danger
      busy={preview === null || action.busy}
      onClose={onClose}
      onYes={() => void remove()}
    >
      <Alert>{unseen}</Alert>
      {preview === null ? (
        unseen === null ? (
          <p className="mut">消えるものを調べています…</p>
        ) : null
      ) : (
        <>
          {changed ? (
            <Alert>
              表示した後に内容が変わったため、まだ削除していません。もう一度確認してください。
            </Alert>
          ) : null}
          <p>
            このアプリの記録を、完全に削除します。<b>元に戻せません。</b>
            {preview.running === 0
              ? ''
              : `実行中のセッションが${preview.running}つあります。停止してから削除します。`}
            {preview.terms === 0
              ? ''
              : `開いているターミナル${preview.terms}つも閉じ、中で動いているコマンドも終わります。`}
          </p>
          <Losses preview={preview} />
          <Goes preview={preview} />
          <Stays preview={preview} folder={folder} />
          {own === null || own.why !== '' ? null : (
            <div className="box stack">
              <Checkbox checked={folder} onChange={setFolder} disabled={action.busy}>
                プロジェクトのフォルダも削除する
              </Checkbox>
              <p>
                <PathText>{own.dir}</PathText>
              </p>
              <p className="mut">
                {own.names.length === 0
                  ? '中は空です。'
                  : `中のファイル${own.files}件も消えます: ${some(own.names)}。ごみ箱には入りません。`}
              </p>
            </div>
          )}
        </>
      )}
      <Alert>{action.error}</Alert>
    </ConfirmDialog>
  );
}
