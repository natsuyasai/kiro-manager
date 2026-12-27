// ワークスペースの設定の欄と、作業で何が変わるかの説明。開始のカード、セッションの追加、プロジェクト設定で使う。
import type { ReactNode } from 'react';
import type { AreaMode, Look, Place, PlaceInput } from '../../shared/types.ts';
import type { Action } from '../common/client.ts';
import { Care, Field, megabytes } from '../common/parts.tsx';

export const inputOf = (p: Look | Place): PlaceInput => ({
  name: p.name,
  base: p.git?.base ?? '',
  about: 'about' in p ? p.about : '',
  prepare: p.prepare,
  test: p.test,
});

/** 場所の設定の欄。初めて使う時と、後で直す時に使う */
export function PlaceFields({
  place,
  value,
  onChange,
  action,
}: {
  place: Look | Place;
  value: PlaceInput;
  onChange: (value: PlaceInput) => void;
  action: Action;
}): ReactNode {
  const set = (change: Partial<PlaceInput>): void => onChange({ ...value, ...change });
  const commands = 'このアプリが、確認を表示せずに実行します。空欄なら実行しません。';
  return (
    <div className="stack">
      <div className="pair">
        <Field
          label="ワークスペース名"
          value={value.name}
          onChange={(name) => set({ name })}
          error={action.errorOf('name')}
        />
        {place.git === null ? null : (
          <Field
            label="作業用コピーの元にするブランチ"
            value={value.base}
            onChange={(base) => set({ base })}
            error={action.errorOf('base')}
          />
        )}
      </div>
      <Field
        label="説明（任意。メインセッションがワークスペースを選ぶ時に使います）"
        value={value.about}
        onChange={(about) => set({ about })}
      />
      <div className="pair">
        {place.git === null ? null : (
          <Field
            label="準備コマンド（任意）"
            value={value.prepare}
            onChange={(prepare) => set({ prepare })}
            hint={`作業用コピーを作成した後に1回だけ、${commands}`}
          />
        )}
        <Field
          label="テストコマンド（任意）"
          value={value.test}
          onChange={(test) => set({ test })}
          hint={`作業が終わるたびに、${commands}`}
        />
      </div>
    </div>
  );
}

/** 始める前に、どこが変わるかを伝える */
export function WhatChanges({ mode, place }: { mode: AreaMode; place: Look | Place }): ReactNode {
  if (mode === 'read')
    return <p>ファイルを読むだけです。変更しようとした時は、自動で拒否します。</p>;
  if (mode === 'worktree') {
    return (
      <p>作業用コピー（Gitのworktree）を作成し、その中で変更します。元のフォルダは変わりません。</p>
    );
  }
  const { size } = place;
  return (
    <>
      <Care>
        Gitがないため、このフォルダのファイルを直接変更します。
        {size === null || size.tooLarge
          ? '大きいフォルダのため、バックアップするのは、Kiroの編集機能で変更するファイルだけです。コマンドによる変更は元に戻せません。'
          : `開始前に全体（${size.files}ファイル、${megabytes(size.bytes)}）をバックアップするため、後で差分を確認して元に戻せます。`}
      </Care>
      {size !== null && size.big.length > 0 ? (
        <Care>
          大きすぎてバックアップできず、変更されると元に戻せないファイル: {size.big.join('、')}
        </Care>
      ) : null}
    </>
  );
}
