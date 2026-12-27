// 終わったと報告した作業の、変更とテストの結果。差分のすぐ下で決められるようにする。
import { useState } from 'react';
import type { ReactNode, Ref } from 'react';
import type { Area, ChangedFile, Check, Place, Task, UndoResult } from '../shared/types.ts';
import { useAction } from './client.ts';
import { FileDiff } from './DiffView.tsx';
import {
  Alert,
  Button,
  Card,
  Care,
  Checkbox,
  ConfirmDialog,
  Field,
  Fold,
  StatusChip,
} from './parts.tsx';

function TestResult({ check }: { check: Check }): ReactNode {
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

/** Gitのない場所の変更。選んだファイルを始める前に戻せる */
function UndoList({ task, check }: { task: Task; check: Check }): ReactNode {
  const action = useAction();
  const live = check.files.filter((f) => !f.undone);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(
    () => new Set(live.filter((f) => f.origin === 'unknown').map((f) => f.file)),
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
          <StatusChip tone="end">戻しました</StatusChip>
          <span>{f.file}</span>
          <Button small disabled={action.busy} onClick={() => void redo(f.file)}>
            もう一度入れる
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
  return (
    <Fold className="box" title="変更を元に戻す">
      <div className="stack">
        {own.length === 0 ? null : <ul className="plain">{own.map(row)}</ul>}
        {other.length === 0 ? null : (
          <>
            <h3>誰が変えたか分からないもの</h3>
            <p className="mut">
              コマンドのほかに、あなたやほかのプログラムが変えたものかもしれません。差分を見てから選んでください。
            </p>
            <ul className="plain">{other.map(row)}</ul>
          </>
        )}
        <Alert>{action.error}</Alert>
        {result !== null && result.failed.length > 0 ? (
          <Alert>
            戻せませんでした: {result.failed.map((f) => `${f.file}（${f.why}）`).join('、')}
          </Alert>
        ) : null}
        <div className="actions">
          <Button
            disabled={action.busy || picked.length === 0}
            onClick={() => void undo(picked, false)}
          >
            選んだ{picked.length}件を元に戻す
          </Button>
        </div>
      </div>
      {result !== null && result.changed.length > 0 ? (
        <ConfirmDialog
          title="調べた後に、変わったファイルがあります"
          action="今の中身を上書きして戻す"
          danger
          busy={action.busy}
          onClose={() => setResult(null)}
          onYes={() => void undo(result.changed, true)}
        >
          <p>次のファイルは、確認した後に別の変更が入っています。まだ戻していません。</p>
          <ul>
            {result.changed.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p>戻しても、今の中身は保管します。「もう一度入れる」で取り出せます。</p>
        </ConfirmDialog>
      ) : null}
    </Fold>
  );
}

/** 変更の一覧と差分。止まっている作業でも使う */
export function Changes({ task, area }: { task: Task; area: Area | null }): ReactNode {
  const { check } = task;
  if (check === null) return null;
  return (
    <div className="stack">
      <TestResult check={check} />
      {check.notes.map((n) => (
        <Care key={n}>{n}</Care>
      ))}
      <p className="mut">
        変更 {check.files.length}ファイル
        {check.log.length === 0 ? '' : `、コミット ${check.log.length}件: `}
        {check.log.map((c) => c.subject).join('、')}
      </p>
      {check.files.length === 0 ? null : (
        <div className="files">
          {check.files.map((f, i) => (
            <FileDiff key={f.file} task={task.id} file={f} stamp={check.at} open={i === 0} />
          ))}
        </div>
      )}
      {area?.mode === 'plain' && !area.gone && check.files.length > 0 ? (
        <UndoList key={check.at} task={task} check={check} />
      ) : null}
    </div>
  );
}

interface Props {
  task: Task;
  place: Place | null;
  area: Area | null;
  onDone: () => void;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}

type Way = 'agree' | 'ready' | 'plain' | 'check';

const wayOf = (task: Task, area: Area | null): Way => {
  if (task.state === 'agree' || task.state === 'ready') return task.state;
  return area?.mode === 'plain' ? 'plain' : 'check';
};

export function ResultCard({ task, place, area, onDone, headingRef }: Props): ReactNode {
  const action = useAction();
  const [back, setBack] = useState(false);
  const [words, setWords] = useState('');
  const [copied, setCopied] = useState('');
  const name = place?.name ?? '';
  const way = wayOf(task, area);
  const base = place?.git?.base ?? '';
  const TITLE: Record<Way, string> = {
    agree: `${name}の、この取り決めで進めてよいですか？`,
    ready: `${name}の変更を、${base} に統合してください`,
    plain: `${name}の変更は、これでよいですか？`,
    check: `${name}の変更に、気になる点があります。進めてよいですか？`,
  };
  const YES: Record<Way, [string, 'approveAgreement' | 'merged' | 'accept']> = {
    agree: ['この取り決めを承認する', 'approveAgreement'],
    ready: ['統合した。完了にする', 'merged'],
    plain: ['この変更でよい。完了にする', 'accept'],
    check: ['このまま統合に進む', 'accept'],
  };
  const [yes, op] = YES[way];
  const go = async (): Promise<void> => {
    if ((await action.run(op, { id: task.id })) !== null) onDone();
  };
  const again = async (): Promise<void> => {
    await action.run('recheck', { id: task.id });
  };
  const sendBack = async (): Promise<void> => {
    if ((await action.run('answer', { id: task.id, text: words })) !== null) onDone();
  };
  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('コピーしました');
    } catch {
      setCopied('コピーできませんでした。文字を選んでコピーしてください');
    }
  };
  return (
    <Card title={TITLE[way]} since={task.since} headingRef={headingRef}>
      <p className="lines">{task.report?.summary}</p>
      <Changes task={task} area={area} />
      {way === 'ready' && area !== null ? (
        <div className="box stack">
          <p>この道具は、統合もプッシュもしません。次のブランチを {base} に統合してください。</p>
          <p className="row">
            <code>{area.branch}</code>
            <Button small onClick={() => void copy(area.branch)}>
              ブランチの名前をコピー
            </Button>
            <output>{copied}</output>
          </p>
        </div>
      ) : null}
      {back ? (
        <form
          className="box stack"
          onSubmit={(e) => {
            e.preventDefault();
            void sendBack();
          }}
        >
          <Field
            label="直してほしいこと"
            rows={3}
            value={words}
            onChange={setWords}
            error={action.errorOf('text')}
          />
          <div className="actions">
            <Button type="submit" tone="primary" disabled={action.busy || words.trim() === ''}>
              直しを頼む
            </Button>
            <Button onClick={() => setBack(false)}>やめる</Button>
          </div>
        </form>
      ) : null}
      <Alert>{action.general(['text'])}</Alert>
      {back ? null : (
        <div className="actions">
          <Button tone="primary" disabled={action.busy} onClick={() => void go()}>
            {yes}
          </Button>
          <Button disabled={action.busy} onClick={() => void again()}>
            調べ直す
          </Button>
          <span className="far" />
          <Button disabled={action.busy} onClick={() => setBack(true)}>
            差し戻す
          </Button>
        </div>
      )}
    </Card>
  );
}
