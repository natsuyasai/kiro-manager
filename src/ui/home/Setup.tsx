// 依頼を始めるまでの手順。ワークスペースの追加は、要る時だけでよい。どこまで進んだかと、次にすることを、ホームと会話で同じ形で見せる。
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

type StepState = 'done' | 'now' | 'later';
const SPOKEN: Record<StepState, string> = { done: '完了', now: '次にすること', later: '' };

const later = (now: boolean): StepState => (now ? 'now' : 'later');

function Step({
  title,
  top,
  state,
  children,
}: {
  title: string;
  /** すぐ上の見出しがページの題。段を飛ばさないように、1つ上の見出しにする */
  top: boolean;
  state: StepState;
  children: ReactNode;
}): ReactNode {
  const Title = top ? 'h2' : 'h3';
  return (
    <li className={state} aria-current={state === 'now' ? 'step' : undefined}>
      {state === 'done' ? <Check className="step-done" size={16} aria-hidden="true" /> : null}
      <Title>
        <span className="step-name">{title}</span>
        {state === 'later' ? null : <span className="step-state">{SPOKEN[state]}</span>}
      </Title>
      {children}
    </li>
  );
}

export function Setup({
  project,
  places,
  top = false,
  here = false,
  create = null,
  add,
  ask,
}: {
  /** 作ってあるプロジェクトの表示名 */
  project: string | null;
  /** 追加してあるワークスペースの名前 */
  places: readonly string[];
  /** ページの題のすぐ下に置く */
  top?: boolean;
  /** 下に入力欄がある。書く所を示す */
  here?: boolean;
  create?: ReactNode;
  add: ReactNode;
  ask: ReactNode;
}): ReactNode {
  const ready = project !== null;
  const added = places.length > 0;
  return (
    <section aria-label="設定の手順">
      <ol className="steps setup">
        <Step top={top} title="プロジェクトを作成する" state={ready ? 'done' : 'now'}>
          <p className="mut">
            {ready
              ? `「${project}」を作成しました。`
              : '仕事ごとの区切りです。メインセッションが動くフォルダを1つ決めます。'}
          </p>
          {create}
        </Step>
        <Step top={top} title="ワークスペースを追加する（任意）" state={added ? 'done' : 'later'}>
          {added ? <p className="mut">{`${places.join('、')} を追加しました。`}</p> : null}
          {added ? null : (
            <p>
              ほかのフォルダの作業も任せる時だけ、追加します。frontendとbackendのように、いくつでも追加できます。
            </p>
          )}
          {added ? null : (
            <p className="mut">後からでも追加できます。依頼にフォルダのパスを書いても使えます。</p>
          )}
          {ready ? add : null}
        </Step>
        <Step top={top} title="メインセッションに依頼する" state={later(ready)}>
          <p>
            {added
              ? `${here ? '下の入力欄に、' : ''}「APIはbackend、画面はfrontendで」のように書いて送信します。計画が出て、承認するまでワークスペースは変更しません。`
              : `調べものや文書の作成は、このまま依頼できます。${here ? '下の入力欄に書いて送信してください。' : ''}成果物は、プロジェクトのフォルダにできます。`}
          </p>
          {ready ? ask : null}
        </Step>
      </ol>
    </section>
  );
}
