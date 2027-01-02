// 変更の一覧と差分。Gitのないフォルダでは、選んだファイルを元に戻せる。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { whyNoUndo } from '../../shared/states.ts';
import type { Area, ChangedFile, Check, MainState, Task, UndoResult } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import {
  Alert,
  Button,
  Care,
  Checkbox,
  ConfirmDialog,
  Fold,
  StatusChip,
} from '../common/parts.tsx';
import { FileDiff } from './DiffView.tsx';

export function TestResult({ check }: { check: Check }): ReactNode {
  const { test } = check;
  if (test === null) return null;
  return (
    <Fold
      open={!test.ok}
      title={
        <>
          <StatusChip tone={test.ok ? 'ok' : 'ng'}>テスト{test.ok ? '合格' : '不合格'}</StatusChip>{' '}
          <code>{test.cmd}</code>
        </>
      }
    >
      <pre>{test.out === '' ? '（出力なし）' : test.out}</pre>
    </Fold>
  );
}

/**
 * Gitのない場所の変更。選んだファイルを始める前に戻せる。
 * heldは、今は元に戻せない理由。押してから断られないように、ボタンを押せなくして理由を出す
 */
function UndoList({
  task,
  check,
  held,
}: {
  task: Task;
  check: Check;
  held: string | null;
}): ReactNode {
  const action = useAction();
  const live = check.files.filter((f) => !f.undone);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(
    () => new Set(live.filter((f) => f.origin !== 'kiro').map((f) => f.file)),
  );
  const [result, setResult] = useState<UndoResult | null>(null);
  const picked = live.filter((f) => !skipped.has(f.file)).map((f) => f.file);
  const toggle = (file: string, on: boolean): void => {
    const next = new Set(skipped);
    if (on) next.delete(file);
    else next.add(file);
    setSkipped(next);
  };
  const undo = async (files: string[], force: boolean): Promise<void> => {
    setResult(await action.run('undo', { id: task.id, files, force }));
  };
  const redo = async (file: string): Promise<void> => {
    setResult(await action.run('redo', { id: task.id, files: [file] }));
  };
  const row = (f: ChangedFile): ReactNode => (
    <li key={f.file}>
      {f.undone ? (
        <span className="undone">
          <StatusChip tone="end">元に戻しました</StatusChip>
          <span>{f.file}</span>
          <Button
            small
            label={`再適用: ${f.file}`}
            disabled={action.busy || held !== null}
            onClick={() => void redo(f.file)}
          >
            再適用
          </Button>
        </span>
      ) : (
        <Checkbox checked={!skipped.has(f.file)} onChange={(on) => toggle(f.file, on)}>
          {f.file}
        </Checkbox>
      )}
    </li>
  );
  const own = check.files.filter((f) => f.origin === 'kiro');
  const other = check.files.filter((f) => f.origin === 'unknown');
  const outside = check.files.filter((f) => f.origin === 'outside');
  return (
    <Fold className="box" title="変更を元に戻す">
      <div className="stack">
        {own.length === 0 ? null : <ul className="plain">{own.map(row)}</ul>}
        {other.length === 0 ? null : (
          <>
            <h4>コマンドなどで変わったファイル</h4>
            <p className="mut">
              コマンド、あなた、またはほかのプログラムが変更した可能性があります。差分を確認してから選んでください。
            </p>
            <ul className="plain">{other.map(row)}</ul>
          </>
        )}
        {outside.length === 0 ? null : (
          <>
            <h4>作業とは別に変わった可能性があるファイル</h4>
            <p className="mut">
              あなた、またはほかのプログラムが変更した可能性があります。選んで元に戻す時は、上書きの前に確認します。
            </p>
            <ul className="plain">{outside.map(row)}</ul>
          </>
        )}
        {held === null ? null : <Care>{held}</Care>}
        <Alert>{action.error}</Alert>
        {result !== null && result.failed.length > 0 ? (
          <Alert>
            元に戻せませんでした: {result.failed.map((f) => `${f.file}（${f.why}）`).join('、')}
          </Alert>
        ) : null}
        {live.length === 0 ? null : (
          <div className="actions">
            <Button
              disabled={action.busy || held !== null || picked.length === 0}
              onClick={() => void undo(picked, false)}
            >
              選んだ{picked.length}ファイルを元に戻す
            </Button>
            {picked.length === 0 && held === null ? (
              <span className="mut">元に戻すファイルを選んでください。</span>
            ) : null}
          </div>
        )}
      </div>
      {result !== null && result.changed.length > 0 ? (
        <ConfirmDialog
          title="上書きの前に、確認が必要なファイルがあります"
          action="現在の内容を上書きして元に戻す"
          danger
          busy={action.busy}
          onClose={() => setResult(null)}
          onYes={() => void undo(result.changed, true)}
        >
          <p>
            次のファイルには、コマンドが動いていない間の変更か、差分を表示した後の変更が入っています。まだ元に戻していません。
          </p>
          <ul>
            {result.changed.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p>現在の内容はバックアップします。「再適用」で復元できます。</p>
        </ConfirmDialog>
      ) : null}
    </Fold>
  );
}

/** 変わったファイルの数。元に戻したものは、数えずに添える */
function countOf({ files }: Check): string {
  const back = files.filter((f) => f.undone).length;
  return `変更 ${files.length - back}ファイル${back === 0 ? '' : `（ほかに${back}ファイルは元に戻しました）`}`;
}

/** 変更がどこにあるか。Gitの有無で、変更の見え方と戻し方が違う理由を、1行で伝える */
function whereText(task: Task, area: Area | null, canUndo: boolean): string | null {
  if (area === null) return null;
  const over = task.state === 'done';
  if (area.mode === 'worktree') {
    if (area.gone) return `コミットした変更は、ブランチ「${area.branch}」に残っています。`;
    return `変更は、作業用コピー（ブランチ「${area.branch}」）にあります。${
      over ? '' : '元のフォルダには、マージするまで入りません。'
    }`;
  }
  if (area.mode !== 'plain') return null;
  const own = task.own === true;
  const undo = canUndo
    ? `下の「変更を元に戻す」で、選んだファイルを${own ? '依頼の前' : '始める前'}の内容に戻せます。`
    : '';
  // メインセッションの成果物では、どこを変えたかを、上に書いてある
  if (own) return undo === '' ? null : undo;
  return `ワークスペースのフォルダを直接${over ? '変更しました' : '変更しています'}。${undo}`;
}

/** 変更の一覧と差分。止まっている作業でも使う。作業用コピーかバックアップを削除した後は、名前だけを出す。mainは、プロジェクトのメインセッションの今の状態 */
export function Changes({
  task,
  area,
  main,
}: {
  task: Task;
  area: Area | null;
  main: MainState;
}): ReactNode {
  const { check } = task;
  if (check === null) return null;
  /** 選んだファイルを、始める前の内容に戻せる */
  const canUndo = area?.mode === 'plain' && !area.gone && check.files.length > 0;
  const where = whereText(task, area, canUndo);
  /** 初めに開いておく差分。元に戻したものは、開かない */
  const first = check.files.find((f) => !f.undone)?.file;
  return (
    <div className="stack">
      <TestResult check={check} />
      {check.notes.map((n) => (
        <Care key={n}>{n}</Care>
      ))}
      <p className="mut">
        {countOf(check)}
        {check.log.length === 0 ? '' : `、コミット ${check.log.length}件: `}
        {check.log.map((c) => c.subject).join('、')}
      </p>
      {where === null ? null : <p className="mut">{where}</p>}
      {area?.gone === true && check.files.length > 0 ? (
        <>
          <p className="mut">
            {area.mode === 'plain' ? '変更前のバックアップ' : '作業用コピー'}
            を削除したため、差分は表示できません。
            {area.mode === 'plain' ? '元に戻すこともできません。' : ''}
          </p>
          <ul className="notes" aria-label="変更したファイル">
            {check.files.map((f) => (
              <li key={f.file}>{f.file}</li>
            ))}
          </ul>
        </>
      ) : check.files.length === 0 ? null : (
        <div className="files">
          {check.files.map((f) => (
            <FileDiff
              key={f.file}
              task={task.id}
              file={f}
              // 元に戻した後と、再適用した後にも、読み直す
              stamp={`${check.at}:${f.undone ? 'undone' : ''}`}
              open={f.file === first}
            />
          ))}
        </div>
      )}
      {canUndo ? (
        <UndoList key={check.at} task={task} check={check} held={whyNoUndo(task, main)} />
      ) : null}
    </div>
  );
}
