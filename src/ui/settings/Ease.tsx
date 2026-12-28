// 確認を減らす設定。どれも初めはオフで、オンにする時だけ、何が起きるかを確かめる。
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectView } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Care, Checkbox, ConfirmDialog } from '../common/parts.tsx';

interface EaseProps {
  project: ProjectView;
  op: 'setAutoKeep' | 'setSkipPlan';
  label: string;
  on: boolean;
  disabled?: boolean;
  hint: string;
  title: string;
  yes: string;
  children: ReactNode;
}

function Ease(o: EaseProps): ReactNode {
  const action = useAction();
  const [asking, setAsking] = useState(false);
  const set = async (on: boolean): Promise<void> => {
    if ((await action.run(o.op, { project: o.project.id, on })) !== null) setAsking(false);
  };
  return (
    <div>
      <Checkbox
        checked={o.on}
        disabled={action.busy || o.disabled === true}
        onChange={(on) => {
          if (on) setAsking(true);
          else void set(false);
        }}
      >
        {o.label}
      </Checkbox>
      <p className="hint">{o.hint}</p>
      {asking ? (
        <ConfirmDialog
          title={o.title}
          action={o.yes}
          busy={action.busy}
          onClose={() => setAsking(false)}
          onYes={() => void set(true)}
        >
          {o.children}
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      ) : (
        <Alert>{action.error}</Alert>
      )}
    </div>
  );
}

export function FewerChecks({ project }: { project: ProjectView }): ReactNode {
  const each = project.pace === 'each';
  return (
    <section className="stack" aria-label="確認を減らす">
      <h2>確認を減らす</h2>
      <p className="mut">
        このプロジェクトだけの設定です。オンにしても、初めて使うフォルダ、自動承認の対象外のコマンド、マージは確認し、プッシュは拒否します。
      </p>
      <Ease
        project={project}
        op="setSkipPlan"
        label="計画の承認を省く"
        on={project.skipPlan === true}
        disabled={each}
        hint={
          each
            ? '「1つずつ確認する」進め方では使えません。'
            : '計画を会話に見せた後、すぐに始めます。オンの間は、入力欄のそばのスイッチでもオフにできます。'
        }
        title={`「${project.name}」で、計画の承認を省きますか？`}
        yes="承認を省く"
      >
        <p>メインセッションが計画を出すと、会話に見せた後、承認を待たずに作業を始めます。</p>
        <dl>
          <dt>オンでも確認</dt>
          <dd>
            初めて使うフォルダがある計画。メインセッションが自分から出した、追加の計画。元に戻せない変更の結果。
          </dd>
          <dt>止める方法</dt>
          <dd>入力欄の上の「すべて停止」か、依頼ごとの「停止」。</dd>
        </dl>
        <Care>
          思い違いのまま進み、クレジットを使うことがあります。Gitのないワークスペースと、プロジェクトのフォルダは、ファイルが直接変わります。
        </Care>
      </Ease>
      <Ease
        project={project}
        op="setAutoKeep"
        label="自動承認を、起動し直しても残す"
        on={project.autoKeep === true}
        hint="自動承認をオンにしたまま終了すると、次に起動した時もオンで始まります。この設定だけでは、オンになりません。"
        title={`「${project.name}」の自動承認を、起動し直しても残しますか？`}
        yes="残す"
      >
        <p>
          アプリを終了しても、自動承認のスイッチをオフに戻しません。オンの間は、画面の上に帯が出ます。
        </p>
        <Care>オンにしたことを忘れると、見ていない間もコマンドが動きます。</Care>
      </Ease>
    </section>
  );
}
