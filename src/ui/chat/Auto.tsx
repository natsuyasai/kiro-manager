// 自動承認のスイッチと、オンの間ずっと見せる帯。
import { ShieldOff } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { TRUST, trustOf } from '../../shared/trust.ts';
import type { ProjectView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { PROJECT_PARTS } from '../settings/Groups.tsx';
import { rangeLabel, RangeColumns } from '../settings/Range.tsx';
import { pushEffect, rangeName, rangeOf } from '../../shared/range.ts';
import { Alert, Button, Care, ConfirmDialog } from '../common/parts.tsx';

/** どのページでも、いちばん上に出す。1回押せばオフになる */
export function AutoBand({ projects }: { projects: readonly ProjectView[] }): ReactNode {
  const action = useAction();
  const on = projects.filter((p) => p.auto);
  if (on.length === 0) return null;
  const stop = async (project: string): Promise<void> => {
    await action.run('setAuto', { project, on: false });
  };
  return (
    <section className="band" aria-label="自動承認がオン">
      <ShieldOff size={16} aria-hidden="true" />
      <p>
        <b>自動承認がオンです。</b> 操作を、確認を表示せずに進めています。
        {on.some((p) => p.autoKeep === true) ? '起動し直しても、オンのまま残ります。' : ''}
      </p>
      {on.map((p) => (
        <span key={p.id} className="row">
          <span>範囲: {rangeLabel(p)}</span>
          <Button small disabled={action.busy} onClick={() => void stop(p.id)}>
            「{p.name}」をオフにする
          </Button>
        </span>
      ))}
      <Alert>{action.error}</Alert>
    </section>
  );
}

/** 入力欄のそばのスイッチ。初めてオンにする時だけ、何が起きるかを確かめる */
export function AutoSwitch({ view, project }: { view: View; project: ProjectView }): ReactNode {
  const action = useAction();
  const [asking, setAsking] = useState(false);
  const plain = view.places.some((p) => p.git === null);
  const told = project.autoTold === 'plain' || (project.autoTold === 'git' && !plain);
  const known = rangeName(rangeOf(project)) === 'known';
  const turn = async (on: boolean): Promise<void> => {
    if ((await action.run('setAuto', { project: project.id, on })) !== null) setAsking(false);
  };
  const press = (): void => {
    if (project.auto || told) void turn(!project.auto);
    else setAsking(true);
  };
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={project.auto}
        className="switch"
        disabled={action.busy}
        onClick={press}
      >
        <span className="knob" aria-hidden="true" />
        自動承認
        <span aria-hidden="true">{project.auto ? 'オン' : 'オフ'}</span>
      </button>
      {asking ? null : <Alert>{action.error}</Alert>}
      {asking ? (
        <ConfirmDialog
          title={`「${project.name}」の自動承認をオンにしますか？`}
          action="オンにする"
          busy={action.busy}
          onClose={() => setAsking(false)}
          onYes={() => void turn(true)}
        >
          <p>操作の許可を求められた時に、確認を表示せず、自動で「今回だけ許可」を返します。</p>
          <p>
            今の範囲は「{rangeLabel(project)}
            」です。「プロジェクト設定」の「{PROJECT_PARTS.trust}」で変えられます。
          </p>
          {known ? null : <RangeColumns range={rangeOf(project)} />}
          <dl>
            {known ? (
              <>
                <dt>オンでも確認</dt>
                <dd>
                  ワークスペースの外を使う、削除する、外部と通信する、Gitの履歴を変えるコマンドと、内容を判断できないコマンド。作業の開始、質問、結果の承認。
                </dd>
              </>
            ) : null}
            {/* プッシュの拒否は、自動承認がオフの時も効く。変えてあれば、今の値を出す */}
            <dt>プッシュ</dt>
            <dd>{pushEffect(rangeOf(project))}。</dd>
            <dt>オフに戻る時</dt>
            <dd>
              {project.autoKeep === true
                ? 'スイッチを押した時だけ。プロジェクト設定で、起動し直しても残す設定にしています。'
                : 'スイッチを押した時と、アプリを終了した時。'}
            </dd>
          </dl>
          <Care>
            テストやスクリプトの中で行われる操作は、事前に確認できません。ワークスペースの外への影響を、完全には防げません。
          </Care>
          {plain ? (
            <Care>
              Gitのないワークスペースがあります。コマンドによる変更は、元に戻せないことがあります。
            </Care>
          ) : null}
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** 計画も任せている間だけ、入力欄のそばに出す。1回押せば、承認を待つようになる */
export function SkipSwitch({ project }: { project: ProjectView }): ReactNode {
  const action = useAction();
  if (trustOf(project) !== 'all') return null;
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked
        className="switch"
        disabled={action.busy}
        onClick={() => void action.run('setTrust', { project: project.id, trust: 'plan' })}
      >
        <span className="knob" aria-hidden="true" />
        {TRUST.all}
        <span aria-hidden="true">オン</span>
      </button>
      <Alert>{action.error}</Alert>
    </>
  );
}
