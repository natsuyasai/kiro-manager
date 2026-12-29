// 依頼の完了の報告。変わったものと、マージの済ませ方を、1枚にまとめる。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { outcomes, requestsIn } from '../../shared/requests.ts';
import type { Finish, OpResults, ProjectView, TaskView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Card, Care, PlaceTag, StatusChip } from '../common/parts.tsx';
import { placeName, spots } from '../common/select.ts';

type Missing = OpResults['mergedAll']['missing'];

/** 変わった場所1つ。テストの結果、変更の数、マージするブランチ */
function Change({
  view,
  task,
  onCopy,
  onOpen,
}: {
  view: View;
  task: TaskView;
  onCopy: (branch: string) => void;
  onOpen: (task: string) => void;
}): ReactNode {
  const { check } = task;
  const area = view.areas.find((a) => a.id === task.area);
  const base = spots(view).find((p) => p.id === task.place)?.git?.base ?? '';
  return (
    <li>
      <span className="row">
        <PlaceTag>{placeName(task, view.places)}</PlaceTag>
        {check === null || check.test === null ? null : (
          <StatusChip tone={check.test.ok ? 'ok' : 'ng'}>
            テスト{check.test.ok ? '合格' : '不合格'}
          </StatusChip>
        )}
        <span>変更 {check?.files.length ?? 0}ファイル</span>
        <span className="far" />
        <Button small label={`差分を詳細で確認: ${task.title}`} onClick={() => onOpen(task.id)}>
          差分を詳細で確認
        </Button>
      </span>
      {task.state !== 'ready' || area === undefined ? null : (
        <span className="row">
          <code>{area.branch}</code>
          <span className="mut">を {base} へ</span>
          <span className="far" />
          <Button
            small
            tone="quiet"
            label={`ブランチ名をコピー: ${area.branch}`}
            onClick={() => onCopy(area.branch)}
          >
            ブランチ名をコピー
          </Button>
        </span>
      )}
    </li>
  );
}

export function FinishCard({
  view,
  project,
  finish,
  onDone,
  onOpen,
}: {
  view: View;
  project: ProjectView;
  finish: Finish;
  onDone: () => void;
  /** 差分を、詳細に出す */
  onOpen: (task: string) => void;
}): ReactNode {
  const action = useAction();
  const [missing, setMissing] = useState<Missing>([]);
  const [copied, setCopied] = useState('');
  const title = requestsIn(project).find((j) => j.id === finish.job)?.title;
  const job = finish.job === '' ? undefined : finish.job;
  const made = outcomes(job, view.tasks);
  const merges = made.filter((t) => t.state === 'ready').length;
  const of = { project: project.id, job: finish.job };
  const close = async (): Promise<void> => {
    if ((await action.run('keepGoing', of)) !== null) onDone();
  };
  const merged = async (sure: boolean): Promise<void> => {
    const result = await action.run('mergedAll', { ...of, sure });
    if (result === null) return;
    setMissing(result.missing);
    if (result.missing.length === 0) onDone();
  };
  const copy = async (branch: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(branch);
      setCopied(`${branch} をコピーしました`);
    } catch {
      setCopied('コピーできませんでした。ブランチ名を選択してコピーしてください');
    }
  };
  return (
    <Card
      title={title === undefined ? '依頼が終わりました' : `「${title}」が終わりました`}
      chip={<StatusChip tone="ok">完了の報告</StatusChip>}
    >
      <p className="lines">{finish.text}</p>
      {made.length === 0 ? null : (
        <ul className="plain made" aria-label="変わったもの">
          {made.map((t) => (
            <Change
              key={t.id}
              view={view}
              task={t}
              onCopy={(branch) => void copy(branch)}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
      <output className="mut">{copied}</output>
      {merges === 0 ? null : (
        <p className="mut">
          このアプリは、マージとプッシュをしません。お使いのGitのツールで上のブランチをマージしてから、完了にしてください。
        </p>
      )}
      {missing.length === 0 ? null : (
        <Care>
          {missing.map(({ place, base }) => (
            <span className="line" key={`${place} ${base}`}>
              {place} の {base} に、この変更は見つかりません。
            </span>
          ))}
          <span className="line">
            まだなら、先にマージしてください。スカッシュマージをした時は、マージ済みでも見つかりません。
          </span>
        </Care>
      )}
      <Alert>{action.error}</Alert>
      <div className="actions">
        {merges === 0 ? (
          <Button tone="primary" disabled={action.busy} onClick={() => void close()}>
            確認済みにする
          </Button>
        ) : (
          <>
            {missing.length === 0 ? (
              <Button tone="primary" disabled={action.busy} onClick={() => void merged(false)}>
                自分でマージしたので、完了にする
              </Button>
            ) : (
              <>
                <Button tone="primary" disabled={action.busy} onClick={() => void merged(false)}>
                  マージをもう一度確かめる
                </Button>
                <Button disabled={action.busy} onClick={() => void merged(true)}>
                  このまま完了にする
                </Button>
              </>
            )}
            <span className="far" />
            <Button disabled={action.busy} onClick={() => void close()}>
              確認済みにして、1件ずつ完了にする
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}
