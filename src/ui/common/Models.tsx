// モデルとエフォートを選ぶ欄。詳細と、プロジェクト設定で使う。選ぶと、すぐに保存する。
import { useId } from 'react';
import type { ReactNode } from 'react';
import { modelLabel, NO_PICK, pickProblem } from '../../shared/models.ts';
import type { KiroPick, ModelItem } from '../../shared/types.ts';
import { useAction } from './client.ts';
import { Alert, Button, Care } from './parts.tsx';

const FOLLOW = 'Kiroの設定に従う';

/** 一覧をKiroから受け取るボタン。againなら、もう一度受け取る */
export function LoadModels({ again = false }: { again?: boolean }): ReactNode {
  const action = useAction();
  const load = async (): Promise<void> => {
    await action.run('loadModels', {});
  };
  return (
    <>
      <div className="actions">
        <Button small disabled={action.busy} onClick={() => void load()}>
          {again ? '一覧を読み込み直す' : 'モデルの一覧を読み込む'}
        </Button>
        <output className="mut">{action.busy ? 'Kiroに確認しています…' : ''}</output>
      </div>
      <Alert>{action.error}</Alert>
    </>
  );
}

function effortNote(item: ModelItem | undefined, model: string): string {
  if (model === '') return 'モデルを選ぶと選べます';
  if (item === undefined) return '指定しない';
  if (item.levels.length === 0) return 'このモデルにはありません';
  return item.standard === '' ? '指定しない' : `指定しない（標準は ${item.standard}）`;
}

export interface PickTarget {
  /** 何のモデルか。「メインセッション」か、ワークスペースの名前 */
  name: string;
  project: string;
  /** メインセッションならnull */
  place: string | null;
  pick: KiroPick | undefined;
}

export function ModelPicker({
  target: { name, project, place, pick = NO_PICK },
  models,
}: {
  target: PickTarget;
  models: readonly ModelItem[] | null;
}): ReactNode {
  const id = useId();
  const action = useAction();
  const { model, effort } = pick;
  const item = models?.find((m) => m.id === model);
  const levels = item?.levels ?? [];
  const save = async (next: KiroPick): Promise<void> => {
    await action.run('setPick', { project, place, ...next });
  };
  const problem = models === null ? null : pickProblem(pick, models);
  return (
    <div className="stack">
      <div className="model-pick">
        <div>
          <label htmlFor={`${id}-model`}>モデル</label>
          <select
            id={`${id}-model`}
            aria-label={`${name}のモデル`}
            value={model}
            disabled={models === null || action.busy}
            onChange={(e) => {
              const next = models?.find((m) => m.id === e.target.value);
              // 次のモデルにないエフォートは、引き継がない
              const keeps = next?.levels.includes(effort) === true;
              void save({ model: e.target.value, effort: keeps ? effort : '' });
            }}
          >
            <option value="">{FOLLOW}</option>
            {model === '' || item !== undefined ? null : <option value={model}>{model}</option>}
            {models?.map((m) => (
              <option key={m.id} value={m.id}>
                {modelLabel(m)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-effort`}>エフォート</label>
          <select
            id={`${id}-effort`}
            aria-label={`${name}のエフォート`}
            value={effort}
            disabled={levels.length === 0 || action.busy}
            onChange={(e) => void save({ model, effort: e.target.value })}
          >
            <option value="">{effortNote(item, model)}</option>
            {effort === '' || levels.includes(effort) ? null : (
              <option value={effort}>{effort}</option>
            )}
            {levels.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </div>
      </div>
      {problem === null ? null : <Care>{problem}このままでは、次の応答を始めずに停止します。</Care>}
      <Alert>{action.error}</Alert>
    </div>
  );
}

export const MODEL_HINT =
  'エフォートは、考える深さです。高いほど時間とクレジットを多く使います。変更は、次の応答から効きます。';

/** 詳細に出す、1つ分の欄 */
export function ModelSection({
  target,
  models,
  children,
}: {
  target: PickTarget;
  models: readonly ModelItem[] | null;
  children?: ReactNode;
}): ReactNode {
  return (
    <section className="stack" aria-label="モデルとエフォート">
      <h3>モデルとエフォート</h3>
      <ModelPicker target={target} models={models} />
      {models === null ? <LoadModels /> : null}
      {children}
      <p className="hint">{MODEL_HINT}</p>
    </section>
  );
}
