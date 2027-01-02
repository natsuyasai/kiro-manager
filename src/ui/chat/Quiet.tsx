// Kiroが黙っている時の知らせ。待つのをやめるか、モデルを変えて続けるかを、利用者が選ぶ。
import { Timer } from 'lucide-react';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { modelLabel, modelName, resolvePick, standardFor } from '../../shared/models.ts';
import { isQuiet, quietNote } from '../../shared/quiet.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { ActorView, ProjectView, View } from '../../shared/types.ts';
import { toolOf } from '../common/tool.tsx';
import { useAction } from '../common/client.ts';
import { Alert, Button, duration } from '../common/parts.tsx';
import { Fronts } from '../detail/Backs.tsx';

/** 応答に使っているモデル。まだ届いていなければ、指定しようとしているもの */
function usedName(view: View, project: ProjectView): string {
  const use = view.main?.use ?? null;
  if (use !== null && view.main?.stage === 'reply') return use.name;
  const tool = toolOf(view, project);
  const models = view.models[tool] ?? null;
  const { model } = resolvePick(
    project.pick ?? { model: '', effort: '' },
    standardFor(tool, view.settings),
    models,
  );
  return model === '' ? (use?.name ?? '') : modelName(model, models, tool);
}

/** 再開する時のモデル。変えるとクレジットの倍率も変わるので、倍率も出し、選ばない限り変えない */
export function ResumeModel({
  view,
  project,
  value,
  onChange,
}: {
  view: View;
  project: ProjectView;
  value: string;
  onChange: (model: string) => void;
}): ReactNode {
  const id = useId();
  const models = view.models[toolOf(view, project)];
  if (models === undefined) return null;
  return (
    <span className="resume-model">
      <label htmlFor={id}>再開する時のモデル</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">変えない</option>
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {modelLabel(m)}
          </option>
        ))}
      </select>
    </span>
  );
}

interface Props {
  view: View;
  project: ProjectView;
}

/** 消えたら、選びかけのモデルも忘れる。次に黙った時に、前の選択のまま再開しない */
export function QuietNotice({ view, project }: Props): ReactNode {
  const { main } = view;
  if (project.main !== 'running' || !isQuiet(main)) return null;
  return <Notice key={project.id} view={view} project={project} main={main} />;
}

function Notice({ view, project, main }: Props & { main: ActorView }): ReactNode {
  const action = useAction();
  const [model, setModel] = useState('');
  const used = usedName(view, project);
  const { name } = TOOLS[main.tool ?? toolOf(view, project)];
  const renew = async (): Promise<void> => {
    const change = model === '' ? {} : { model };
    if ((await action.run('renewMain', { project: project.id, ...change })) !== null) setModel('');
  };
  return (
    <section className="kiro-quiet stack" aria-label={`${name}の応答待ち`}>
      <p>
        <Timer size={16} aria-hidden="true" />{' '}
        <b>
          {duration(main.quiet * 1000)}、{name}から応答がありません。
        </b>
        {quietNote(main, name)}
      </p>
      {TOOLS[main.tool ?? toolOf(view, project)].can.backs ? (
        <Fronts target={{ project: project.id, task: null }} act={main} />
      ) : null}
      <p className="mut">
        {used === '' ? null : <>使っているモデル: {used}。</>}
        再開しても、送信した文は残り、もう一度渡します。
      </p>
      <div className="actions">
        <ResumeModel view={view} project={project} value={model} onChange={setModel} />
        <Button small disabled={action.busy} onClick={() => void renew()}>
          停止して続きから再開
        </Button>
      </div>
      <Alert>{action.error}</Alert>
    </section>
  );
}
