// プロジェクト設定のうち、このプロジェクトだけの指示と、メインセッションが残した記憶。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { GUIDE_MAX, tidy } from '../../shared/guides.ts';
import { FROM_LABEL, guideProblem, NOTE_MAX, noteProblem, notesOf } from '../../shared/memory.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { KiroMemory, Note, ProjectView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { toolOf } from '../common/tool.tsx';
import { Alert, Button, ConfirmDialog, day, Field, FormDialog } from '../common/parts.tsx';
import { APP_PARTS } from './Groups.tsx';

const SAVED = '保存しました。次に送信するメッセージ、次に開始する作業、再開する作業から使います。';

function ProjectGuide({ project }: { project: ProjectView }): ReactNode {
  const action = useAction();
  const saved = project.guide ?? '';
  const [draft, keep] = useDraft(`project-guide-${project.id}`);
  const [done, setDone] = useState(false);
  // 空にした時と、書いていない時を区別するため、書いた文には印を付けて残す
  const text = draft === '' ? saved : draft.slice(1);
  const changed = text !== saved;
  const save = async (): Promise<void> => {
    const problem = guideProblem(tidy(text));
    if (problem !== null || !changed) return;
    if ((await action.run('setProjectGuide', { project: project.id, text })) === null) return;
    keep('');
    setDone(true);
  };
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field
        label="このプロジェクトの指示"
        rows={4}
        value={text}
        onChange={(next) => keep(next === saved ? '' : `=${next}`)}
        hint={`メインセッションと、すべての作業に渡します。「アプリ設定」の「${APP_PARTS.guides}」と合わせて送信します。書き方の決まり、使う言葉、してほしくないことなど。${GUIDE_MAX.toLocaleString('en-US')}文字までです。`}
        error={guideProblem(tidy(text)) ?? action.errorOf('text')}
      />
      <Alert>{action.general(['text'])}</Alert>
      <div className="actions">
        <Button type="submit" tone="primary" disabled={action.busy || !changed}>
          プロジェクトの指示を保存
        </Button>
        <output>{changed ? '保存していない変更があります。' : done ? SAVED : ''}</output>
      </div>
    </form>
  );
}

function NoteDialog({
  project,
  note,
  onClose,
}: {
  project: string;
  /** なければ、新しく足す */
  note: Note | null;
  onClose: () => void;
}): ReactNode {
  const action = useAction();
  const [text, setText] = useState(note?.text ?? '');
  const save = async (): Promise<void> => {
    const args = { project, id: note?.id ?? null, text };
    if ((await action.run('setNote', args)) !== null) onClose();
  };
  const problem = text === '' ? null : noteProblem(tidy(text));
  return (
    <FormDialog
      title={note === null ? '記憶を追加' : '記憶を編集'}
      action="記憶を保存"
      busy={action.busy}
      ready={tidy(text) !== '' && problem === null}
      dirty={text !== (note?.text ?? '')}
      quietEnter
      onClose={onClose}
      onSubmit={() => void save()}
    >
      <Field
        label="記憶の内容"
        rows={3}
        value={text}
        onChange={setText}
        hint={`1つのことを、短く書きます。${NOTE_MAX}文字までです。`}
        error={problem ?? action.errorOf('text')}
      />
      <Alert>{action.general(['text'])}</Alert>
    </FormDialog>
  );
}

function NoteRow({
  project,
  note,
  onEdit,
}: {
  project: string;
  note: Note;
  onEdit: () => void;
}): ReactNode {
  const action = useAction();
  const [dropping, setDropping] = useState(false);
  const drop = async (): Promise<void> => {
    setDropping(false);
    await action.run('dropNote', { project, id: note.id });
  };
  return (
    <li className="box note-row">
      <div>
        <p className="lines">{note.text}</p>
        <p className="mut">
          {FROM_LABEL[note.from]}、{day(note.at)}
        </p>
        <Alert>{action.error}</Alert>
      </div>
      <div className="actions">
        <Button small label={`編集: ${note.text}`} disabled={action.busy} onClick={onEdit}>
          編集
        </Button>
        <Button
          small
          label={`削除: ${note.text}`}
          disabled={action.busy}
          onClick={() => setDropping(true)}
        >
          削除
        </Button>
      </div>
      {dropping ? (
        <ConfirmDialog
          title="この記憶を削除しますか？"
          action="記憶を削除"
          danger
          onYes={() => void drop()}
          onClose={() => setDropping(false)}
        >
          <p className="lines">{note.text}</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

/** ツールが自分で覚えていること。このアプリの記憶とは別で、ここでは見るだけ。nameは、ツールの名前 */
function OwnMemories({ project, name }: { project: string; name: string }): ReactNode {
  const action = useAction();
  const [items, setItems] = useState<KiroMemory[] | null>(null);
  const look = async (): Promise<void> => {
    const r = await action.run('memories', { project });
    if (r !== null) setItems(r.items);
  };
  return (
    <>
      <h3>{name}が自分で覚えていること</h3>
      <p className="mut">
        上の「記憶」とは別に、{name}
        が会話から残したものです。ここでは見るだけです。メインセッションが動いている時に確認できます。
      </p>
      {items === null ? null : items.length === 0 ? (
        <p>{name}は、まだ何も覚えていません。</p>
      ) : (
        <ul className="plain" aria-label={`${name}が自分で覚えていること`}>
          {items.map((m) => (
            <li key={m.id} className="box">
              <p>
                <b>{m.title}</b>{' '}
                <span className="mut">
                  {m.everywhere ? 'どのフォルダでも使う' : 'フォルダごと'}
                </span>
              </p>
              <p className="lines">{m.summary}</p>
            </li>
          ))}
        </ul>
      )}
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button disabled={action.busy} onClick={() => void look()}>
          {items === null ? `${name}に確認する` : '確認し直す'}
        </Button>
      </div>
    </>
  );
}

export function ProjectMemory({ view, project }: { view: View; project: ProjectView }): ReactNode {
  /** 直している記憶。新しく足す時はnull */
  const [editing, setEditing] = useState<Note | null | undefined>(undefined);
  const notes = notesOf(project);
  const tool = TOOLS[toolOf(view, project)];
  return (
    <section className="stack" aria-label="指示と記憶">
      <h2>指示と記憶</h2>
      <p className="mut">
        このプロジェクトだけで使います。会話を始め直しても、なくなりません。AIに送信するので、パスワードなどは書かないでください。
      </p>
      <ProjectGuide key={project.id} project={project} />
      <h3>記憶</h3>
      <p className="mut">
        決めたことや分かったことを、メインセッションが残します。残した時は、会話にも表示します。
      </p>
      {notes.length === 0 ? (
        <p>まだありません。会話で「覚えておいて」と書くと、ここに残ります。</p>
      ) : (
        <ul className="plain">
          {notes.toReversed().map((n) => (
            <NoteRow key={n.id} project={project.id} note={n} onEdit={() => setEditing(n)} />
          ))}
        </ul>
      )}
      <div className="actions">
        <Button onClick={() => setEditing(null)}>記憶を追加</Button>
      </div>
      {tool.can.memory ? (
        <OwnMemories key={`own ${project.id}`} project={project.id} name={tool.name} />
      ) : null}
      {editing === undefined ? null : (
        <NoteDialog project={project.id} note={editing} onClose={() => setEditing(undefined)} />
      )}
    </section>
  );
}
