// プロジェクトの設定。場所、名前、片付け、許可の記録。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { foldersBeside, folderOf, folderProblem, labelProblem } from '../../shared/names.ts';
import type {
  Area,
  CleanupPreview,
  PlaceView,
  PlaceInput,
  ProjectView,
  View,
} from '../../shared/types.ts';
import { TOOLS } from '../../shared/tools.ts';
import { useAction } from '../common/client.ts';
import type { Action } from '../common/client.ts';
import { NewSessionDialog } from '../tree/Dialogs.tsx';
import {
  Alert,
  Button,
  Care,
  Checkbox,
  day,
  ConfirmDialog,
  Field,
  megabytes,
  StatusChip,
} from '../common/parts.tsx';
import { DeleteDialog } from '../tree/DeleteDialog.tsx';
import { AddPlacesDialog } from './AddPlaces.tsx';
import { MissingPlace, MoveButton } from '../common/MoveDialog.tsx';
import { AgentPicker } from '../common/Kit.tsx';
import { LoadModels, MODEL_HINT, ModelPicker } from '../common/Models.tsx';
import { Groups, PROJECT_PARTS } from './Groups.tsx';
import { RuleSection } from './Rules.tsx';
import { AutoSection, TrustChoice } from './Ease.tsx';
import { AskingGuide } from './SettingsPage.tsx';
import { toolOf, ToolScope } from '../common/tool.tsx';
import { ProjectMemory } from './Memory.tsx';
import { isOwn, placeSpot, spots } from '../common/select.ts';
import { inputOf, PlaceFields } from './PlaceFields.tsx';

function PlaceRow({
  view,
  project,
  place,
  onSession,
}: {
  view: View;
  project: ProjectView;
  place: PlaceView;
  onSession: () => void;
}): ReactNode {
  const action = useAction();
  const [input, setInput] = useState<PlaceInput | null>(null);
  const save = async (): Promise<void> => {
    if (input !== null && (await action.run('savePlace', { id: place.id, ...input })) !== null) {
      setInput(null);
    }
  };
  const [dropping, setDropping] = useState(false);
  const remove = async (): Promise<void> => {
    await action.run('removePlace', { id: place.id });
    setDropping(false);
  };
  const tool = toolOf(view, place);
  const target = { name: place.name, project: project.id, place: place.id, tool };
  return (
    <li className="box stack" id={placeSpot(place.id)} tabIndex={-1}>
      <p className="row">
        <b>{place.name}</b>
        <span className="mut">
          {place.git === null ? 'Gitなし' : `Gitあり（${place.git.base}）`}
        </span>
      </p>
      <p>
        <code>{place.dir}</code>
      </p>
      <MissingPlace project={project} place={place} />
      {input === null ? (
        <>
          <dl>
            <dt>説明</dt>
            <dd>{place.about === '' ? 'なし' : place.about}</dd>
            {place.git === null ? null : (
              <>
                <dt>準備コマンド</dt>
                <dd>{place.prepare === '' ? 'なし' : <code>{place.prepare}</code>}</dd>
              </>
            )}
            <dt>テストコマンド</dt>
            <dd>{place.test === '' ? 'なし' : <code>{place.test}</code>}</dd>
          </dl>
          <Alert>{action.error}</Alert>
          <div className="actions">
            <Button label={`${place.name}の設定を編集`} onClick={() => setInput(inputOf(place))}>
              設定を編集
            </Button>
            {/* 作業を始めるボタン。設定ではないので、設定の編集より後ろに置く */}
            <Button label={`${place.name}で新しいセッションを追加`} onClick={onSession}>
              新しいセッションを追加
            </Button>
            {place.disk.found ? <MoveButton project={project} place={place} /> : null}
            <span className="far" />
            <Button
              label={`${place.name}の使用許可を取り消す`}
              disabled={action.busy}
              onClick={() => setDropping(true)}
            >
              使用許可を取り消す
            </Button>
          </div>
          {/* ワークスペースの数だけ並ぶ。同じ名前の区画を増やさないよう、見出しだけを付ける */}
          <div className="stack">
            <h3>モデルとエフォート</h3>
            <ModelPicker key={tool} target={{ ...target, pick: place.pick }} view={view} />
          </div>
          {TOOLS[tool].can.agents ? (
            <AgentPicker target={{ ...target, agent: place.agent }} headed />
          ) : null}
          {dropping ? (
            <ConfirmDialog
              title={`「${place.name}」の使用許可を取り消しますか？`}
              action="使用許可を取り消す"
              busy={action.busy}
              onYes={() => void remove()}
              onClose={() => setDropping(false)}
            >
              <p>
                このプロジェクトから、ワークスペースの登録と設定を削除します。フォルダとファイルは残ります。もう一度使う時は、追加し直します。
              </p>
            </ConfirmDialog>
          ) : null}
        </>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <PlaceFields place={place} value={input} onChange={setInput} action={action} />
          <Alert>{action.general(['name', 'base'])}</Alert>
          <div className="actions">
            <Button type="submit" tone="primary" disabled={action.busy}>
              保存
            </Button>
            <Button onClick={() => setInput(null)}>キャンセル</Button>
          </div>
        </form>
      )}
    </li>
  );
}

/** 片付け。消えるものを先に全部見せる */
function Cleanup({ area, name }: { area: Area; name: string }): ReactNode {
  const action = useAction();
  const [seen, setSeen] = useState<CleanupPreview | null>(null);
  const look = async (): Promise<void> => {
    const r = await action.run('cleanup', { id: area.id, sure: false });
    if (r !== null) setSeen(r.preview);
  };
  const clean = async (): Promise<void> => {
    if ((await action.run('cleanup', { id: area.id, sure: true })) !== null) setSeen(null);
  };
  const plain = area.mode === 'plain';
  const blocked = seen !== null && seen.dirty.length > 0;
  return (
    <li className="box stack">
      <p className="row">
        <b data-what>{name}</b>
        <span className="mut">
          {plain ? `変更前のバックアップ（${megabytes(area.bytes)}）` : '作業用コピー'}
        </span>
      </p>
      <p>
        <code>{plain ? area.dir : area.branch}</code>
      </p>
      <Alert>{seen === null ? action.error : null}</Alert>
      <div className="actions">
        <Button
          label={`${name}の${plain ? 'バックアップ' : '作業用コピー'}: 削除する内容を確認`}
          disabled={action.busy}
          onClick={() => void look()}
        >
          削除する内容を確認
        </Button>
      </div>
      {seen === null ? null : (
        <ConfirmDialog
          title={plain ? '変更前のバックアップを削除しますか？' : '作業用コピーを削除しますか？'}
          action={blocked ? null : plain ? 'バックアップを削除' : '作業用コピーを削除'}
          danger
          busy={action.busy}
          onClose={() => setSeen(null)}
          onYes={() => void clean()}
        >
          {plain ? (
            <p>
              削除すると、この作業の変更を元に戻せなくなります。フォルダの現在のファイルは変わりません。
            </p>
          ) : (
            <p>
              <code>{seen.dir}</code> を削除します。ブランチ <code>{seen.branch}</code>{' '}
              とコミットは残ります。
            </p>
          )}
          {blocked ? (
            <>
              <Care>
                コミットしていない変更があるため、削除できません。コミットするか、変更を取り消してから、もう一度試してください。
              </Care>
              <pre>{seen.dirty.join('\n')}</pre>
            </>
          ) : null}
          {seen.ignored.length === 0 ? null : (
            <>
              <p>Gitで管理していない、次のファイルも削除されます。</p>
              <pre>{seen.ignored.join('\n')}</pre>
            </>
          )}
          <Alert>{action.error}</Alert>
        </ConfirmDialog>
      )}
    </li>
  );
}

/** 1つの名前を直す欄 */
function Rename({
  label,
  hint,
  now,
  action: text,
  problemOf,
  field,
  onSave,
}: {
  label: string;
  hint: string;
  now: string;
  action: string;
  problemOf: (value: string) => string | null;
  field: string;
  onSave: (action: Action, value: string) => Promise<void>;
}): ReactNode {
  const action = useAction();
  const [value, setValue] = useState(now);
  const problem = value === now ? null : problemOf(value);
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(action, value);
      }}
    >
      <Field
        label={label}
        value={value}
        onChange={setValue}
        hint={hint}
        error={problem ?? action.errorOf(field)}
      />
      <Alert>{action.general([field])}</Alert>
      <div className="actions">
        <Button type="submit" disabled={action.busy || value === now || problem !== null}>
          {text}
        </Button>
      </div>
    </form>
  );
}

function ProjectName({ view, project }: { view: View; project: ProjectView }): ReactNode {
  const { id } = project;
  const others = view.projects.filter((p) => p.id !== id);
  const folder = folderOf(project.dir);
  return (
    <section className="stack" aria-label="プロジェクトの名前とフォルダ">
      <h2>プロジェクトの名前とフォルダ</h2>
      <p className="mut">メインセッションは、プロジェクトのフォルダで動きます。</p>
      <Rename
        key={`name ${project.name}`}
        label="表示名"
        hint="画面に表示する名前です。フォルダ名は変わりません。"
        now={project.name}
        action="表示名を変更"
        field="name"
        problemOf={(v) =>
          labelProblem(
            v,
            others.map((p) => p.name),
          )
        }
        onSave={async (a, name) => {
          await a.run('renameProject', { id, name });
        }}
      />
      {project.disk.found ? (
        <Rename
          key={`folder ${folder}`}
          label="フォルダ名"
          hint={`現在のパス: ${project.dir}。PCにあるフォルダの名前が変わります。このプロジェクトのメインセッションと作業を停止してから変更してください。`}
          now={folder}
          action="フォルダ名を変更"
          field="folder"
          problemOf={(v) =>
            folderProblem(
              v,
              foldersBeside(
                project.dir,
                others.map((p) => p.dir),
              ),
            )
          }
          onSave={async (a, name) => {
            await a.run('moveProject', { id, folder: name });
          }}
        />
      ) : (
        <Care>フォルダが見つかりません: {project.dir}</Care>
      )}
      <div className="with-button">
        <p className="mut">
          フォルダを、このアプリの外で移動したか、名前を変えた時は、移動先に付け直します。会話と記録は、そのまま続きます。
        </p>
        <MoveButton project={project} primary={!project.disk.found} />
      </div>
    </section>
  );
}

/** メインセッションの、モデルとエージェント。一覧の読み込みと説明は、ワークスペースの分もここにまとめる */
function MainPart({ view, project }: { view: View; project: ProjectView }): ReactNode {
  const tool = toolOf(view, project);
  const target = { name: 'メインセッション', project: project.id, place: null, tool };
  return (
    <section className="stack" aria-label="メインセッション">
      <h2>メインセッション</h2>
      <p className="mut">
        モデルとエージェントは、メインセッションと、下のワークスペースごとに選べます。{MODEL_HINT}
      </p>
      <LoadModels tool={tool} again={view.models[tool] !== undefined} />
      <div className="box stack">
        <div className="stack">
          <h3>モデルとエフォート</h3>
          <ModelPicker key={tool} target={{ ...target, pick: project.pick }} view={view} />
        </div>
        {TOOLS[tool].can.agents ? (
          <AgentPicker target={{ ...target, agent: project.agent }} headed />
        ) : null}
      </div>
    </section>
  );
}

/** これまでに許可、拒否した操作 */
function History({ view }: { view: View }): ReactNode {
  const [onlyAuto, setOnlyAuto] = useState(false);
  const perms = view.perms.filter((p) => !onlyAuto || p.by.startsWith('自動承認'));
  return (
    <section className="stack" aria-label="許可の履歴">
      <h2>許可の履歴</h2>
      {view.perms.some((p) => p.by.startsWith('自動承認')) ? (
        <Checkbox checked={onlyAuto} onChange={setOnlyAuto}>
          自動承認で決めたものだけを表示
        </Checkbox>
      ) : null}
      {view.perms.length === 0 ? (
        <p className="mut">
          まだありません。許可または拒否したコマンドと操作が、ここに表示されます。
        </p>
      ) : (
        <ul className="plain rules">
          {perms.toReversed().map((p) => (
            <li key={p.id}>
              <span className="row">
                <StatusChip tone={p.yes ? 'ok' : 'ng'}>{p.yes ? '許可' : '拒否'}</StatusChip>
                <span className="mut">
                  {day(p.at)} {p.by}
                  {p.label === undefined ? '' : ` / ${p.label}`}
                </span>
              </span>
              <code>{p.what}</code>
            </li>
          ))}
        </ul>
      )}
      {view.permsLeft === 0 ? null : (
        <p className="hint">
          新しい{view.perms.length}件までを表示しています。これより古い{view.permsLeft}
          件は、記録にだけ残っています。
        </p>
      )}
    </section>
  );
}

/** 要らなくなった時に、記録ごと消す */
function Remove({ project, onGone }: { project: ProjectView; onGone: () => void }): ReactNode {
  const [asking, setAsking] = useState(false);
  return (
    <section className="stack" aria-label="プロジェクトの削除">
      <h2>プロジェクトの削除</h2>
      <p className="mut">
        会話、作業の記録、作業用コピー、バックアップを、完全に削除します。ワークスペースのフォルダは残ります。押すと、消えるものを先に表示します。
      </p>
      <div className="actions">
        <Button tone="danger" onClick={() => setAsking(true)}>
          プロジェクトを削除
        </Button>
      </div>
      {asking ? (
        <DeleteDialog project={project} onDone={onGone} onClose={() => setAsking(false)} />
      ) : null}
    </section>
  );
}

export function ProjectSettings({
  view,
  project,
  onGone,
  onMade,
}: {
  view: View;
  project: ProjectView;
  onGone: () => void;
  /** 新しいセッションを始めた時 */
  onMade: (task: string) => void;
}): ReactNode {
  const [adding, setAdding] = useState(false);
  const [session, setSession] = useState<string | null>(null);
  const open = new Set(
    view.tasks.filter((t) => !['proposed', 'done', 'dropped'].includes(t.state)).map((t) => t.area),
  );
  const areas = view.areas.filter((a) => !a.gone && !open.has(a.id));
  /** どこの、何の作業で作ったものか */
  const name = (a: Area): string => {
    const [first, ...more] = view.tasks.filter((t) => t.area === a.id);
    const place = spots(view).find((p) => p.id === a.place)?.name ?? '';
    if (first === undefined) return place;
    const whose = isOwn(first) ? '（メインセッションの成果物）' : '';
    const rest = more.length === 0 ? '' : ` ほか${more.length}件`;
    return `${place}: ${first.title}${whose}${rest}`;
  };
  return (
    <div className="page">
      <h1>プロジェクト設定: {project.name}</h1>
      <Groups
        page="project"
        lead={`「${project.name}」だけに効く設定です。`}
        groups={[
          [
            PROJECT_PARTS.trust,
            <>
              <AskingGuide tool={toolOf(view, project)} />
              <TrustChoice project={project} />
              <ToolScope tool={toolOf(view, project)}>
                <AutoSection view={view} project={project} />
              </ToolScope>
            </>,
          ],
          [
            PROJECT_PARTS.rules,
            <>
              <RuleSection view={view} project={project.id} tryIn={project.id} />
              <History view={view} />
            </>,
          ],
          [PROJECT_PARTS.notes, <ProjectMemory key="memory" view={view} project={project} />],
          [
            PROJECT_PARTS.places,
            <>
              <MainPart view={view} project={project} />
              <section className="stack" aria-label="ワークスペース">
                <h2>ワークスペース</h2>
                <p className="mut">
                  ほかのフォルダの作業も任せる時に追加します。なくても、メインセッションは、プロジェクトのフォルダに成果物を作れます。使用の許可は、このプロジェクトだけに有効です。ここで追加しなくても、依頼にフォルダのパスを書けば、開始する前に確認して追加できます。
                </p>
                {view.places.length === 0 ? <p>まだありません。</p> : null}
                <ul className="plain">
                  {view.places.map((p) => (
                    <PlaceRow
                      key={p.id}
                      view={view}
                      project={project}
                      place={p}
                      onSession={() => setSession(p.id)}
                    />
                  ))}
                </ul>
                <div className="actions">
                  <Button onClick={() => setAdding(true)}>ワークスペースを追加</Button>
                </div>
                {adding ? (
                  <AddPlacesDialog view={view} project={project} onClose={() => setAdding(false)} />
                ) : null}
              </section>
            </>,
          ],
          [
            PROJECT_PARTS.data,
            <>
              <ProjectName view={view} project={project} />
              <section className="stack" aria-label="不要なデータの削除">
                <h2>不要なデータの削除</h2>
                {areas.length === 0 ? (
                  <p className="mut">
                    削除できるデータは、ありません。完了した作業の、作業用コピーと変更前のバックアップが、ここに出ます。
                  </p>
                ) : (
                  <>
                    <p className="mut">完了した作業の、作業用コピーと変更前のバックアップです。</p>
                    <ul className="plain">
                      {areas.map((a) => (
                        <Cleanup key={a.id} area={a} name={name(a)} />
                      ))}
                    </ul>
                  </>
                )}
              </section>
              <Remove project={project} onGone={onGone} />
            </>,
          ],
        ]}
      />
      {session === null ? null : (
        <NewSessionDialog
          view={view}
          project={project}
          place={session}
          onMade={onMade}
          onClose={() => setSession(null)}
        />
      )}
    </div>
  );
}
