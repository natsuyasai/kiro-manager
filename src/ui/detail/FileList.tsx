// 依頼でできたファイルと、渡したファイルの一覧。選ぶと中身を読める。
import { File, FileImage } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { sizeText } from '../../shared/attached.ts';
import type { AttachedFile, FileContent, ProjectView, View } from '../../shared/types.ts';
import { ClientContext, messageOf } from '../common/client.ts';
import { Alert, Button, day, Modal, PathText } from '../common/parts.tsx';
import { Reply } from '../common/Reply.tsx';
import { isOwn, placeName } from '../common/select.ts';
import { OlderNote, useOlder } from './older.tsx';

/** 一度に並べる数 */
const MANY = 30;
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
const MARKDOWN = /\.(md|markdown)$/i;

interface Made {
  key: string;
  file: string;
  task: string;
  /** 変更した作業。メインセッションが自分で作ったものなら、ない */
  title: string | null;
  where: string;
  at: string;
}

interface Handed {
  project: string;
  file: AttachedFile;
  at: string;
}
/** 窓で読むもの。依頼でできたファイルか、渡したファイル */
type Reading = { made: Made; given?: undefined } | { made?: undefined; given: Handed };

const nameOf = (file: string): string => file.split(/[\\/]/).at(-1) ?? file;
/** フォルダの部分。終わりの区切りまで */
const dirOf = (file: string): string => file.slice(0, file.length - nameOf(file).length);

/** 新しい順。同じファイルは、いちばん新しい変更だけ */
export function madeIn(view: View, project: string): Made[] {
  const all = view.tasks
    .filter((t) => t.project === project && t.check !== null && t.state !== 'dropped')
    .flatMap((t) => {
      const where = isOwn(t) ? 'プロジェクトのフォルダ' : placeName(t, view.places);
      return (t.check?.files ?? [])
        .filter((f) => !f.undone)
        .map((f): Made => ({
          key: `${where}/${f.file}`,
          file: f.file,
          task: t.id,
          title: isOwn(t) ? null : t.title,
          where,
          at: t.check?.at ?? '',
        }));
    })
    .toSorted((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return all.filter((x, i) => all.findIndex((y) => y.key === x.key) === i);
}

function Content({ name, content }: { name: string; content: FileContent }): ReactNode {
  const { text, picture, cut } = content;
  if (picture !== undefined)
    return (
      <div className="large-picture">
        <img src={picture} alt={name} />
      </div>
    );
  if (text === undefined)
    return <p className="mut">文字のファイルではないため、ここには表示できません。</p>;
  return (
    <>
      {MARKDOWN.test(name) ? (
        <div className="file-text">
          <Reply top={3}>{text}</Reply>
        </div>
      ) : (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 長い中身を、キーボードでも送れるようにする
        <pre className="file-text" tabIndex={0}>
          {text}
        </pre>
      )}
      {cut === true ? <p className="mut">長いため、初めの部分だけを表示しています。</p> : null}
    </>
  );
}

/** ファイルの中身を読む窓 */
function Reader({
  read,
  onOpen,
  onClose,
}: {
  read: Reading;
  onOpen: (task: string) => void;
  onClose: () => void;
}): ReactNode {
  const client = useContext(ClientContext);
  const { made, given } = read;
  const name = made === undefined ? given.file.name : nameOf(made.file);
  const [content, setContent] = useState<FileContent | null>(null);
  /** 中身を読み込めなかった理由 */
  const [error, setError] = useState<string | null>(null);
  /** 読み込み直した回数 */
  const [tries, setTries] = useState(0);
  const [told, setTold] = useState('');
  useEffect(() => {
    let gone = false;
    const load = async (): Promise<void> => {
      try {
        const next =
          made === undefined
            ? await client.given(given.project, given.file.id)
            : await client.content(made.task, made.file);
        if (!gone) setContent(next);
      } catch (e) {
        if (!gone) setError(messageOf(e));
      }
    };
    void load();
    return () => {
      gone = true;
    };
  }, [client, made, given, tries]);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(content?.path ?? '');
      setTold('コピーしました');
    } catch {
      setTold('コピーできませんでした。パスを選択してコピーしてください。');
    }
  };
  return (
    <Modal title={name} onClose={onClose}>
      {content === null ? null : (
        <p className="row">
          <PathText>{content.path}</PathText>
          <Button small onClick={() => void copy()}>
            パスをコピー
          </Button>
          <output className="mut">{told}</output>
        </p>
      )}
      {content === null ? (
        error === null ? (
          <p className="mut">読み込んでいます…</p>
        ) : (
          <>
            <Alert>ファイルの中身を読み込めませんでした。{error}</Alert>
            <div className="actions">
              <Button
                small
                onClick={() => {
                  setError(null);
                  setTries(tries + 1);
                }}
              >
                もう一度読み込む
              </Button>
            </div>
          </>
        )
      ) : (
        <Content name={name} content={content} />
      )}
      <div className="actions end">
        {made === undefined || made.title === null ? null : (
          <Button onClick={() => onOpen(made.task)}>変更した作業を開く</Button>
        )}
        <Button first onClick={onClose}>
          閉じる
        </Button>
      </div>
    </Modal>
  );
}

function HandedList({
  files,
  onRead,
}: {
  files: readonly Handed[];
  onRead: (file: Handed) => void;
}): ReactNode {
  if (files.length === 0) return null;
  return (
    <section className="stack" aria-label="渡したファイル">
      <h3>渡したファイル</h3>
      <ul className="plain file-list">
        {files.map((given) => {
          const { file, at } = given;
          return (
            <li key={file.id}>
              <button type="button" className="file-line" onClick={() => onRead(given)}>
                {file.image === true ? (
                  <FileImage size={16} aria-hidden="true" />
                ) : (
                  <File size={16} aria-hidden="true" />
                )}
                <span className="file-name">{file.name}</span>
                <span className="mut">
                  {sizeText(file.size)}・{day(at)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function FileList({
  view,
  project,
  onOpen,
}: {
  view: View;
  project: ProjectView;
  onOpen: (task: string) => void;
}): ReactNode {
  const [reading, setReading] = useState<Reading | null>(null);
  const [many, setMany] = useState(MANY);
  const made = madeIn(view, project.id);
  const older = useOlder(view, project.id, 'files');
  const handed = older.msgs
    .flatMap((m) => (m.files ?? []).map((file): Handed => ({ project: m.project, file, at: m.at })))
    .toReversed();
  const rest = made.length - many;
  return (
    <section className="stack" aria-label="ファイル">
      {made.length + handed.length === 0 && !older.missing ? (
        <p className="mut">
          まだありません。依頼で作成、変更したファイルと、渡したファイルが、ここに並びます。
        </p>
      ) : null}
      {made.length === 0 ? null : (
        <section className="stack" aria-label="作成、変更したファイル">
          <h3>作成、変更したファイル</h3>
          <ul className="plain file-list">
            {made.slice(0, many).map((m) => (
              <li key={m.key}>
                <button type="button" className="file-line" onClick={() => setReading({ made: m })}>
                  {PICTURE.test(m.file) ? (
                    <FileImage size={16} aria-hidden="true" />
                  ) : (
                    <File size={16} aria-hidden="true" />
                  )}
                  <span className="file-name" title={m.file}>
                    {/* 同じ名前のファイルを、フォルダで見分けられるようにする */}
                    <span className="file-dir">{dirOf(m.file)}</span>
                    {nameOf(m.file)}
                  </span>
                  <span className="mut one-line">
                    {[m.where, m.title ?? '', day(m.at)].filter((x) => x !== '').join('・')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {rest <= 0 ? null : (
            <Button small onClick={() => setMany(many + MANY)}>
              さらに{Math.min(rest, MANY)}件を表示
            </Button>
          )}
        </section>
      )}
      <HandedList files={handed} onRead={(given) => setReading({ given })} />
      <OlderNote
        older={older}
        text="これより古い会話で渡したファイルは、まだ読み込んでいません。"
        action="前に渡したファイルを表示"
      />
      {reading === null ? null : (
        <Reader
          read={reading}
          onClose={() => setReading(null)}
          onOpen={(task) => {
            setReading(null);
            onOpen(task);
          }}
        />
      )}
    </section>
  );
}
