// 利用者が動かしたフォルダの、今の場所を選び直す窓と、それを開くボタン。
import { ArrowDown, Folder, FolderX } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { isUnder, parentOf } from '../../shared/names.ts';
import type { MoveLook, PlaceView, ProjectView } from '../../shared/types.ts';
import { useAction } from './client.ts';
import { FolderField } from './FolderField.tsx';
import { Alert, Button, Care, Checkbox, FormDialog, PathText, StatusChip } from './parts.tsx';

type Spot = Pick<PlaceView, 'id' | 'name' | 'dir' | 'disk'>;

const MATCH: Record<MoveLook['match'], ReactNode> = {
  same: <StatusChip tone="ok">前と同じフォルダ</StatusChip>,
  differs: <StatusChip tone="ng">別のフォルダかもしれません</StatusChip>,
  unknown: <StatusChip tone="end">確かめる記録なし</StatusChip>,
};

/** 前の場所から、新しい場所へ。中のワークスペースがどうなるかも見せる */
function Course({ look }: { look: MoveLook }): ReactNode {
  return (
    <figure className="map" aria-label="付け直した後のフォルダ">
      <div className="map-box old">
        <span className="mut">今の記録</span>
        <PathText>{look.from}</PathText>
      </div>
      <p className="map-arrow">
        <ArrowDown size={16} aria-hidden="true" />
        記録だけを付け直します。フォルダは動かしません
      </p>
      <div className="map-box main">
        <span className="row">
          <span className="mut">付け直した後</span>
          {MATCH[look.match]}
        </span>
        <PathText>{look.dir}</PathText>
        {look.along.length === 0 ? null : (
          <ul className="plain follow" aria-label="一緒に付け直すワークスペース">
            {look.along.map((x) => (
              <li key={x.dir}>
                <Folder size={16} aria-hidden="true" /> <b>{x.name}</b>{' '}
                {x.found ? 'も一緒に付け直します' : 'は、ここに見つかりません'}
              </li>
            ))}
          </ul>
        )}
      </div>
      {look.stays.length === 0 ? null : (
        <ul className="notes" aria-label="元のフォルダのまま残すワークスペース">
          {look.stays.map((x) => (
            <li key={x.dir}>
              <b>{x.name}</b> は、元のフォルダのままにします。{x.why}
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

function MoveDialog({
  project,
  place,
  onClose,
}: {
  project: ProjectView;
  place: Spot | null;
  onClose: () => void;
}): ReactNode {
  const search = useAction();
  const action = useAction();
  const [dir, setDir] = useState('');
  const [look, setLook] = useState<MoveLook | null>(null);
  const [sure, setSure] = useState(false);
  const old = place?.dir ?? project.dir;
  const at = { project: project.id, place: place?.id ?? null };
  const type = (next: string): void => {
    setDir(next);
    setLook(null);
    setSure(false);
  };
  const check = async (next: string): Promise<void> => {
    type(next);
    setLook(await search.run('lookMove', { ...at, dir: next }));
  };
  const save = async (): Promise<void> => {
    if ((await action.run('relink', { ...at, dir, sure })) !== null) onClose();
  };
  const differs = look?.match === 'differs';
  const [first, ...notes] = look?.notes ?? [];
  const failed = search.error !== null || action.error !== null;
  /** まだ付け直せない時の、次にすること。欄の下に誤りが出ている時は、書かない */
  const why =
    look !== null
      ? '「別のフォルダでも、ここに付け直す」にチェックを入れてください。'
      : failed
        ? ''
        : dir.trim() === ''
          ? '移動した後のフォルダのパスを入力してください。'
          : '先に「フォルダを確認」を押してください。';
  return (
    <FormDialog
      title={
        place === null
          ? `「${project.name}」のフォルダを付け直す`
          : `ワークスペース「${place.name}」のフォルダを付け直す`
      }
      action="このフォルダに付け直す"
      ready={look !== null && (!differs || sure)}
      why={why}
      busy={search.busy || action.busy}
      dirty={dir !== ''}
      onSubmit={() => void save()}
      onClose={onClose}
    >
      <p className="mut">
        フォルダを移動したか、名前を変えた時に使います。移動先を選ぶと、会話、作業の記録、設定を、そのまま続けられます。
      </p>
      <FolderField
        label="移動した後のフォルダのパス"
        value={dir}
        onChange={type}
        onPick={(next) => void check(next)}
        onEnter={() => {
          if (!search.busy && dir.trim() !== '') void check(dir);
        }}
        start={parentOf(old)}
        hint={`今の記録: ${old}`}
        error={search.errorOf('dir') ?? action.errorOf('dir')}
      />
      {look === null ? (
        <div className="actions">
          <Button disabled={search.busy || dir.trim() === ''} onClick={() => void check(dir)}>
            フォルダを確認
          </Button>
        </div>
      ) : (
        <>
          <Course look={look} />
          {differs ? <Care>{first}</Care> : <p>{first}</p>}
          <ul className="notes">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {differs ? (
            <Checkbox checked={sure} onChange={setSure}>
              別のフォルダでも、ここに付け直す
            </Checkbox>
          ) : null}
        </>
      )}
      <Alert>{search.general(['dir']) ?? action.general(['dir'])}</Alert>
    </FormDialog>
  );
}

/** 押すと、今の場所を選ぶ窓が開く */
export function MoveButton({
  project,
  place = null,
  primary = false,
}: {
  project: ProjectView;
  place?: Spot | null;
  primary?: boolean;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        {...(primary ? { tone: 'primary' as const } : {})}
        label={`${place?.name ?? project.name}のフォルダを付け直す`}
        onClick={() => setOpen(true)}
      >
        フォルダを付け直す
      </Button>
      {open ? <MoveDialog project={project} place={place} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const WAY =
  '移動したか、名前を変えた時は、移動先に付け直すと、そのまま続けられます。外付けのドライブにある時は、つなぐと使えます。';

/** 見つからないワークスペースの説明。プロジェクトのフォルダごと動かした時は、そちらを先に直す */
export function MissingPlace({ project, place }: { project: ProjectView; place: Spot }): ReactNode {
  if (place.disk.found) return null;
  const whole = !project.disk.found && isUnder(project.dir, place.dir);
  return (
    <div className="stack">
      <Care>
        フォルダが見つかりません。
        {whole ? 'プロジェクトのフォルダを付け直すと、一緒に直ります。' : WAY}
      </Care>
      <div className="actions">
        <MoveButton project={project} place={whole ? null : place} />
      </div>
    </div>
  );
}

/** 会話とプロジェクト設定の上に出す。プロジェクトのフォルダを先に、なければ、ワークスペースを1つずつ */
export function MissingBand({
  project,
  places,
}: {
  project: ProjectView;
  places: readonly Spot[];
}): ReactNode {
  const gone = places.filter((p) => !p.disk.found);
  const place = project.disk.found ? (gone[0] ?? null) : null;
  if (project.disk.found && place === null) return null;
  const more = place === null ? 0 : gone.length - 1;
  return (
    <section className="missing" aria-label="見つからないフォルダ">
      <FolderX size={20} aria-hidden="true" />
      <div>
        <p>
          <b>
            {place === null ? 'プロジェクト' : `ワークスペース「${place.name}」`}
            のフォルダが見つかりません
          </b>
          {more === 0 ? null : <span className="mut">（ほかに{more}つ）</span>}
        </p>
        <PathText>{place?.dir ?? project.dir}</PathText>
        <p className="mut">{WAY}</p>
      </div>
      <MoveButton key={place?.id ?? project.id} project={project} place={place} primary />
    </section>
  );
}
