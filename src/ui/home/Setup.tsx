// 依頼を始めるまでの3つの手順。どこまで進んだかと、次にすることを、ホームと会話で同じ形で見せる。
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

type StepState = 'done' | 'now' | 'later';
const SPOKEN: Record<StepState, string> = { done: '完了', now: '次にすること', later: '' };

const later = (now: boolean): StepState => (now ? 'now' : 'later');

function Step({
  title,
  state,
  children,
}: {
  title: string;
  state: StepState;
  children: ReactNode;
}): ReactNode {
  return (
    <li className={state} aria-current={state === 'now' ? 'step' : undefined}>
      {state === 'done' ? <Check className="step-done" size={16} aria-hidden="true" /> : null}
      <h3>
        <span className="step-name">{title}</span>
        {state === 'later' ? null : <span className="step-state">{SPOKEN[state]}</span>}
      </h3>
      {children}
    </li>
  );
}

export function Setup({
  project,
  places,
  create = null,
  add,
  ask,
}: {
  /** 作ってあるプロジェクトの表示名 */
  project: string | null;
  /** 追加してあるワークスペースの名前 */
  places: readonly string[];
  create?: ReactNode;
  add: ReactNode;
  ask: ReactNode;
}): ReactNode {
  const ready = project !== null;
  const added = places.length > 0;
  return (
    <section aria-label="設定の手順">
      <ol className="steps setup">
        <Step title="プロジェクトを作成する" state={ready ? 'done' : 'now'}>
          <p className="mut">
            {ready
              ? `「${project}」を作成しました。`
              : '仕事ごとの区切りです。メインセッションが動くフォルダを1つ決めます。'}
          </p>
          {create}
        </Step>
        <Step title="ワークスペースを追加する" state={added ? 'done' : later(ready)}>
          {added ? <p className="mut">{`${places.join('、')} を追加しました。`}</p> : null}
          {added ? null : (
            <p>作業をするフォルダです。フロントとバックのように、いくつでも追加できます。</p>
          )}
          {added ? null : (
            <p className="mut">後でもかまいません。依頼にフォルダのパスを書いても使えます。</p>
          )}
          {ready ? add : null}
        </Step>
        <Step title="メインセッションに依頼する" state={later(ready && added)}>
          <p>
            「APIはbackend、画面はfrontendで」のように書いて送信します。作業の案が出て、許可するまで何も変更しません。
          </p>
          {ready ? ask : null}
        </Step>
      </ol>
    </section>
  );
}
