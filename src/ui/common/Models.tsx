// モデルとエフォートを選ぶ欄。詳細と、プロジェクト設定で使う。選ぶと、すぐに保存する。
import { useId } from 'react';
import type { ReactNode } from 'react';
import {
  AUTO,
  effortLabel,
  effortLocked,
  EFFORTS,
  FIRST_PICK,
  FOLLOW,
  followText,
  modelLabel,
  modelName,
  NO_PICK,
  pickProblem,
  resolvePick,
  standardFor,
  standardProblem,
} from '../../shared/models.ts';
import { FIRST_TOOL, TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { KiroPick, ModelItem, View } from '../../shared/types.ts';
import { useAction } from './client.ts';
import { APP_PARTS } from '../settings/Groups.tsx';
import { Alert, Button, Care } from './parts.tsx';

/** 一覧をツールから受け取るボタン。againなら、もう一度受け取る */
export function LoadModels({
  tool = FIRST_TOOL,
  again = false,
}: {
  tool?: ToolId;
  again?: boolean;
}): ReactNode {
  const action = useAction();
  const load = async (): Promise<void> => {
    await action.run('loadModels', { tool });
  };
  return (
    <>
      <div className="actions">
        <Button small disabled={action.busy} onClick={() => void load()}>
          {again ? '一覧を読み込み直す' : 'モデルの一覧を読み込む'}
        </Button>
        <output className="mut">{action.busy ? `${TOOLS[tool].name}に確認しています…` : ''}</output>
      </div>
      <Alert>{action.error}</Alert>
    </>
  );
}

/** エフォートを選んでいない時に、実際にどうなるか */
function effortNote(
  pick: KiroPick,
  standard: KiroPick,
  models: readonly ModelItem[] | null,
  tool: ToolId,
): string {
  const model = pick.model === '' ? standard.model : pick.model;
  if (model === FOLLOW) return followText(tool);
  if (model === AUTO) return 'Autoでは使いません';
  const item = models?.find((m) => m.id === model);
  if (item === undefined) return '既定に従う';
  if (item.levels.length === 0) return 'このモデルにはありません';
  const { effort } = resolvePick({ model, effort: '' }, standard, models);
  return `既定に従う（今は ${effort === '' ? 'モデルの標準' : effort}）`;
}

export interface PickTarget {
  /** 何のモデルか。「メインセッション」か、ワークスペースの名前 */
  name: string;
  project: string;
  /** メインセッションならnull */
  place: string | null;
  pick: KiroPick | undefined;
  tool: ToolId;
}

export function ModelPicker({
  target: { name, project, place, pick = NO_PICK, tool },
  view,
}: {
  target: PickTarget;
  view: View;
}): ReactNode {
  const id = useId();
  const action = useAction();
  const { model, effort } = pick;
  const models = view.models[tool] ?? null;
  /** 選んでいない時に使う既定 */
  const standard = standardFor(tool, view.settings);
  const item = models?.find((m) => m.id === model);
  const levels = item?.levels ?? [];
  const save = async (next: KiroPick): Promise<void> => {
    await action.run('setPick', { project, place, ...next });
  };
  const problem = models === null ? null : pickProblem(pick, models);
  const why = effortLocked(pick, standard, models);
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
            <option value="">既定に従う（今は {modelName(standard.model, models, tool)}）</option>
            {standard.model === FOLLOW && model !== FOLLOW ? null : (
              <option value={FOLLOW}>{followText(tool)}</option>
            )}
            {model === '' || model === FOLLOW || item !== undefined ? null : (
              <option value={model}>{model}</option>
            )}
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
            aria-describedby={why === '' ? undefined : `${id}-why`}
            onChange={(e) => void save({ model, effort: e.target.value })}
          >
            <option value="">{effortNote(pick, standard, models, tool)}</option>
            {effort === '' || levels.includes(effort) ? null : (
              <option value={effort}>{effort}</option>
            )}
            {levels.map((level) => (
              <option key={level} value={level}>
                {effortLabel(level)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {why === '' ? null : (
        <p id={`${id}-why`} className="hint">
          {why}
        </p>
      )}
      {problem === null ? null : <Care>{problem}このままでは、次の応答を始めずに停止します。</Care>}
      <Alert>{action.error}</Alert>
    </div>
  );
}

export const MODEL_HINT = `エフォートは、考える深さです。高いほど時間と利用量を多く使います。変更は、次の応答から効きます。既定は、「アプリ設定」の「${APP_PARTS.tool}」で変えられます。`;

/** 詳細に出す、1つ分の欄 */
export function ModelSection({
  target,
  view,
  children,
}: {
  target: PickTarget;
  view: View;
  children?: ReactNode;
}): ReactNode {
  return (
    <section className="stack" aria-label="モデルとエフォート">
      <h3>モデルとエフォート</h3>
      <ModelPicker target={target} view={view} />
      {view.models[target.tool] === undefined ? <LoadModels tool={target.tool} /> : null}
      {children}
      <p className="hint">{MODEL_HINT}</p>
    </section>
  );
}

/** 今の一覧で、既定がそのままでは使われない時の知らせ */
function StandardNote({
  pick,
  models,
  tool,
}: {
  pick: KiroPick;
  models: readonly ModelItem[] | null;
  tool: ToolId;
}): ReactNode {
  if (models === null) return null;
  const { name } = TOOLS[tool];
  if (pick.model === AUTO && tool === FIRST_TOOL) {
    return models.some((m) => m.id === AUTO) ? null : (
      <Care>
        Autoが今の{name}の一覧にないため、{name}の設定に従います。
      </Care>
    );
  }
  const problem = standardProblem(pick, models, tool);
  return problem === null ? null : (
    <Care>{problem}このままでは、既定に従う所は、次の応答を始めずに停止します。</Care>
  );
}

/** エフォートの値が、いつ使われるか */
function whenUsed({ model, effort }: KiroPick, tool: ToolId): string {
  if (effort === '') return 'エフォートは指定しません。モデルの標準で動きます。';
  const later =
    'この値は残しておき、エフォートのあるモデルを選んだ所で使います。モデルにない値なら、それより低いものにします。';
  if (model === AUTO) return `Autoではエフォートを使いません。${later}`;
  if (model === FOLLOW) return `${followText(tool)}所では使いません。${later}`;
  return 'エフォートを選んでいない所で使います。モデルにない値なら、それより低いものにします。';
}

/** アプリ設定の、選んでいない所で使う既定。選ぶと、すぐに保存する。toolは、アプリで使うツール */
export function StandardSection({
  pick,
  models,
  tool = FIRST_TOOL,
}: {
  pick: KiroPick;
  models: readonly ModelItem[] | null;
  tool?: ToolId;
}): ReactNode {
  const id = useId();
  const action = useAction();
  const save = async (next: KiroPick): Promise<void> => {
    await action.run('setStandard', { tool, ...next });
  };
  /** Autoは、Kiroが依頼ごとにモデルを選ぶもの。ほかのツールにはない */
  const auto = tool === FIRST_TOOL;
  const others = models?.filter((m) => !auto || m.id !== AUTO) ?? [];
  const first = auto ? [AUTO, FOLLOW] : [FOLLOW];
  const known = [...first, ...others.map((m) => m.id)].includes(pick.model);
  const extra = [...new Set([...(models ?? []).flatMap((m) => m.levels), pick.effort])].filter(
    (level) => level !== '' && !EFFORTS.some((e) => e === level),
  );
  return (
    <section className="stack" aria-label="既定のモデルとエフォート">
      <h2>既定のモデルとエフォート</h2>
      <p className="mut">
        メインセッションやワークスペースで選んでいない時に使います。全プロジェクトで共通です。
        {auto
          ? `初めは、モデルがAuto、エフォートが${effortLabel(FIRST_PICK.effort)}です。`
          : `初めは「${followText(tool)}」です。`}
        変更は、選んでいない所の、次の応答から効きます。
      </p>
      <div className="model-pick">
        <div>
          <label htmlFor={`${id}-model`}>モデル</label>
          <select
            id={`${id}-model`}
            aria-label="既定のモデル"
            value={pick.model}
            disabled={action.busy}
            onChange={(e) => void save({ ...pick, model: e.target.value })}
          >
            {auto ? <option value={AUTO}>Auto</option> : null}
            <option value={FOLLOW}>{followText(tool)}</option>
            {known ? null : <option value={pick.model}>{pick.model}</option>}
            {others.map((m) => (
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
            aria-label="既定のエフォート"
            value={pick.effort}
            disabled={action.busy}
            onChange={(e) => void save({ ...pick, effort: e.target.value })}
          >
            {auto ? null : <option value="">指定しない（モデルの標準）</option>}
            {[...EFFORTS, ...extra].map((level) => (
              <option key={level} value={level}>
                {effortLabel(level)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="hint">{whenUsed(pick, tool)}</p>
      <StandardNote pick={pick} models={models} tool={tool} />
      <Alert>{action.error}</Alert>
      <LoadModels tool={tool} again={models !== null} />
      <p className="hint">
        「{followText(tool)}」にすると、このアプリは何も指定しません。
        {tool === FIRST_TOOL
          ? `ワークスペースの ${TOOLS[tool].folder} などに書いたモデルを使う時に選びます。`
          : `${TOOLS[tool].name}の設定ファイル（settings.json の model）などで決めたモデルを使う時に選びます。`}
      </p>
    </section>
  );
}
