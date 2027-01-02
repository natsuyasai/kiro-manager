// 終わったと報告した作業の、変更とテストの結果。差分のすぐ下で決められるようにする。
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Area, OpResults, Place, Task } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { DropTask } from '../common/DropTask.tsx';
import { Counts } from '../detail/DiffView.tsx';
import { TestResult } from '../detail/Changes.tsx';
import {
  Alert,
  Button,
  Card,
  Care,
  Field,
  StatusChip,
  useCopy,
  useSwap,
} from '../common/parts.tsx';
import { MergedButtons, NotMerged } from './Merged.tsx';

const SHOWN = 6;

/** 会話のカードに出す要約。差分は長いので、詳細に任せる */
export function Brief({ task, onOpen }: { task: Task; onOpen: () => void }): ReactNode {
  const { check } = task;
  if (check === null) return null;
  const { files } = check;
  return (
    <div className="stack">
      <TestResult check={check} />
      {check.notes.map((n) => (
        <Care key={n}>{n}</Care>
      ))}
      <div className="box stack">
        <div className="with-button">
          <p>
            変更 {files.length}ファイル
            {check.log.length === 0 ? '' : `、コミット ${check.log.length}件`}
          </p>
          <Button small onClick={onOpen}>
            差分を詳細で確認
          </Button>
        </div>
        {files.length === 0 ? null : (
          <ul className="plain brief">
            {files.slice(0, SHOWN).map((f) => (
              <li key={f.file}>
                <span className="name">{f.file}</span>
                <Counts file={f} />
              </li>
            ))}
            {files.length > SHOWN ? (
              <li className="mut">ほか {files.length - SHOWN}ファイル</li>
            ) : null}
          </ul>
        )}
      </div>
    </div>
  );
}

interface Props {
  task: Task;
  place: Place | null;
  area: Area | null;
  onDone: () => void;
  /** 差分とやり取りを、詳細パネルに出す */
  onOpen: () => void;
}

type Way = 'agree' | 'ready' | 'plain' | 'check';

const wayOf = (task: Task, area: Area | null): Way => {
  if (task.state === 'agree' || task.state === 'ready') return task.state;
  return area?.mode === 'plain' ? 'plain' : 'check';
};

export function ResultCard({ task, place, area, onDone, onOpen }: Props): ReactNode {
  const action = useAction();
  const [back, setBack] = useState(false);
  const card = useSwap(back);
  const [words, setWords] = useDraft(`fix:${task.id}`);
  const { told, copy } = useCopy();
  /** マージが見つからなかった所。確かめるまで、完了にしない */
  const [missing, setMissing] = useState<OpResults['merged']['missing']>([]);
  const name = place?.name ?? '';
  const way = wayOf(task, area);
  const base = place?.git?.base ?? '';
  const TITLE: Record<Way, string> = {
    agree: `${name}: この内容を共通仕様として承認しますか？`,
    ready: `${name}: 変更を ${base} にマージしてください`,
    plain: `${name}: この変更を承認しますか？`,
    check: `${name}: 注意点があります。この変更を承認しますか？`,
  };
  const YES: Record<Exclude<Way, 'ready'>, [string, 'approveAgreement' | 'accept']> = {
    agree: ['共通仕様として承認', 'approveAgreement'],
    plain: ['承認して完了にする', 'accept'],
    check: ['承認してマージ待ちにする', 'accept'],
  };
  const go = async (op: 'approveAgreement' | 'accept'): Promise<void> => {
    if ((await action.run(op, { id: task.id })) !== null) onDone();
  };
  const merged = async (sure: boolean): Promise<void> => {
    const result = await action.run('merged', { id: task.id, sure });
    if (result === null) return;
    setMissing(result.missing);
    if (result.missing.length === 0) onDone();
  };
  const again = async (): Promise<void> => {
    await action.run('recheck', { id: task.id });
  };
  const sendBack = async (): Promise<void> => {
    if ((await action.run('answer', { id: task.id, text: words })) === null) return;
    setWords('');
    onDone();
  };
  return (
    <Card
      ref={card}
      title={TITLE[way]}
      since={task.since}
      // マージ待ちは、上の「確認が必要です」の数に入れていない
      {...(way === 'ready' ? { chip: <StatusChip tone="ok">マージ待ち</StatusChip> } : {})}
    >
      <p className="lines">{task.report?.summary}</p>
      <Brief task={task} onOpen={onOpen} />
      {way === 'ready' && area !== null ? (
        <div className="box stack">
          <p>
            このアプリは、マージとプッシュをしません。お使いのGitのツールで、次のブランチを {base}{' '}
            にマージしてから、「自分でマージしたので、完了にする」を押してください。
          </p>
          <p className="row">
            <code>{area.branch}</code>
            <Button small onClick={() => void copy(area.branch)}>
              ブランチ名をコピー
            </Button>
            <output>
              {told === null
                ? ''
                : told.done === 'ok'
                  ? 'コピーしました'
                  : 'コピーできませんでした。ブランチ名を選択してコピーしてください。'}
            </output>
          </p>
        </div>
      ) : null}
      {back ? (
        <form
          className="box stack"
          data-swap
          onSubmit={(e) => {
            e.preventDefault();
            void sendBack();
          }}
        >
          <Field
            label="修正してほしい内容"
            rows={3}
            value={words}
            onChange={setWords}
            onSend={() => {
              if (!action.busy && words.trim() !== '') void sendBack();
            }}
            error={action.errorOf('text')}
          />
          <div className="actions">
            <Button type="submit" tone="primary" disabled={action.busy || words.trim() === ''}>
              修正の依頼を送信
            </Button>
            <Button onClick={() => setBack(false)}>キャンセル</Button>
          </div>
        </form>
      ) : null}
      <NotMerged missing={missing} />
      <Alert>{action.general(['text'])}</Alert>
      {back ? null : (
        <div className="actions">
          {way === 'ready' ? (
            <MergedButtons
              missing={missing}
              busy={action.busy}
              onMerged={(sure) => void merged(sure)}
            />
          ) : (
            <Button tone="primary" disabled={action.busy} onClick={() => void go(YES[way][1])}>
              {YES[way][0]}
            </Button>
          )}
          <Button opener disabled={action.busy} onClick={() => setBack(true)}>
            修正を依頼
          </Button>
          <Button disabled={action.busy} onClick={() => void again()}>
            もう一度検査
          </Button>
          <span className="far" />
          <DropTask task={task} area={area} onDone={onDone} />
        </div>
      )}
    </Card>
  );
}
