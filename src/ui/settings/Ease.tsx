// 作業をどこまで任せるか。確認が減るほうを選ぶ時だけ、何が起きるかを確かめる。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { TRUST, trustOf } from '../../shared/trust.ts';
import type { ProjectView, Trust, View } from '../../shared/types.ts';
import { AutoSwitch } from '../chat/Auto.tsx';
import { useAction } from '../common/client.ts';
import { Alert, Care, Checkbox, ConfirmDialog } from '../common/parts.tsx';
import { AdvicePanel } from './Advice.tsx';
import { PROJECT_PARTS } from './Groups.tsx';
import { RangeChoice } from './Range.tsx';

const CHOICES: readonly [Trust, string][] = [
  ['each', '作業の開始、作業への回答、結果の確認のたびに、カードで確認します。'],
  [
    'plan',
    '計画を1回承認すると、その中の開始、作業への回答、結果の確認は、メインセッションが進めます。',
  ],
  ['all', '計画を会話に見せた後、承認を待たずに始めます。'],
];

export function TrustChoice({ project }: { project: ProjectView }): ReactNode {
  const action = useAction();
  const [asking, setAsking] = useState(false);
  const now = trustOf(project);
  const set = async (trust: Trust): Promise<void> => {
    if ((await action.run('setTrust', { project: project.id, trust })) !== null) setAsking(false);
  };
  return (
    <section className="stack" aria-label="任せ方">
      <h2>任せ方</h2>
      {/* 選んだ欄からキーボードの位置が外れないよう、保存している間も無効にはしない */}
      <fieldset className="choices" aria-busy={action.busy}>
        <legend>メインセッションに任せる範囲</legend>
        {CHOICES.map(([trust, text]) => (
          <label key={trust}>
            <input
              type="radio"
              name="trust"
              aria-label={TRUST[trust]}
              checked={now === trust}
              onChange={() => {
                if (action.busy) return;
                if (trust === 'all') setAsking(true);
                else void set(trust);
              }}
            />
            <span>
              {TRUST[trust]}
              <span className="mut under">{text}</span>
            </span>
          </label>
        ))}
        <p className="hint">
          初めは「{TRUST.plan}
          」です。変更は、次の計画から効きます。進行中の計画は、そのまま最後まで進みます。
        </p>
        <p className="hint">
          どれを選んでも、初めて使うフォルダ、元に戻せない変更、マージは確認します。コマンドなどの操作を確認するかどうかは、下の「自動承認」と、「
          {PROJECT_PARTS.rules}
          」の項目で決まります。
        </p>
      </fieldset>
      {asking ? (
        <ConfirmDialog
          title={`「${project.name}」の計画も、メインセッションに任せますか？`}
          action={TRUST.all}
          busy={action.busy}
          onClose={() => setAsking(false)}
          onYes={() => void set('all')}
        >
          <p>メインセッションが計画を出すと、会話に見せた後、承認を待たずに作業を始めます。</p>
          <dl>
            <dt>それでも確認</dt>
            <dd>
              初めて使うフォルダがある計画。メインセッションが自分から出した、追加の計画。元に戻せない変更の結果。
            </dd>
            <dt>止める方法</dt>
            <dd>
              入力欄の上の「すべて停止」か、詳細の依頼ごとの「依頼を停止」。入力欄のそばのスイッチを押すと、計画の承認を待つように戻ります。
            </dd>
          </dl>
          <Care>
            思い違いのまま進み、利用量を使うことがあります。Gitのないワークスペースと、プロジェクトのフォルダは、ファイルが直接変わります。
          </Care>
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : (
        <Alert>{action.error}</Alert>
      )}
    </section>
  );
}

export function AutoSection({ view, project }: { view: View; project: ProjectView }): ReactNode {
  /** Gitのないワークスペースがある */
  const plain = view.places.some((p) => p.git === null);
  const action = useAction();
  const [asking, setAsking] = useState(false);
  const set = async (on: boolean): Promise<void> => {
    if ((await action.run('setAutoKeep', { project: project.id, on })) !== null) setAsking(false);
  };
  return (
    <section className="stack" aria-label="自動承認">
      <h2>自動承認</h2>
      <p className="mut">
        オンの間は、下で選んだ範囲の操作を、確認せずに進めます。会話の入力欄のそばにも、同じスイッチがあります。初めはオフです。
      </p>
      <div>
        <AutoSwitch view={view} project={project} />
      </div>
      {/* スイッチのふるまいを変える設定なので、スイッチのすぐ下に置く */}
      <div>
        <Checkbox
          checked={project.autoKeep === true}
          disabled={action.busy}
          onChange={(on) => {
            if (on) setAsking(true);
            else void set(false);
          }}
        >
          自動承認を、起動し直しても残す
        </Checkbox>
        <p className="hint">
          初めはオフです。自動承認をオンにしたまま終了すると、次に起動した時もオンで始まります。この設定だけでは、オンになりません。
        </p>
      </div>
      <RangeChoice project={project} plain={plain} />
      <AdvicePanel project={project} plain={plain} />
      {asking ? (
        <ConfirmDialog
          title={`「${project.name}」の自動承認を、起動し直しても残しますか？`}
          action="オンのまま残す"
          busy={action.busy}
          onClose={() => setAsking(false)}
          onYes={() => void set(true)}
        >
          <p>
            アプリを終了しても、自動承認のスイッチをオフに戻しません。オンの間は、画面の上に帯が出ます。
          </p>
          <Care>オンにしたことを忘れると、見ていない間もコマンドが動きます。</Care>
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : (
        <Alert>{action.error}</Alert>
      )}
    </section>
  );
}
