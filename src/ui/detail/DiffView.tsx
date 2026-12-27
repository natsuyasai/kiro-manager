import { ChevronRight } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { parseDiff } from '../../shared/diff.ts';
import type { DiffLine } from '../../shared/diff.ts';
import type { ChangedFile } from '../../shared/types.ts';
import { ClientContext } from '../common/client.ts';

const MARK: Record<DiffLine['kind'], string> = { same: '', add: '+', del: '−', gap: '⋯', note: '' };
const SAY: Record<DiffLine['kind'], string> = {
  same: '',
  add: '追加した行',
  del: '削除した行',
  gap: '省略',
  note: '',
};

/** 差分。色のほかに、行番号と「＋」「−」の印でも伝える */
export function DiffLines({ text, file }: { text: string; file: string }): ReactNode {
  const lines = parseDiff(text);
  if (lines.every((l) => l.kind === 'note')) {
    return <p className="mut pad">{lines.map((l) => l.text).join('')}</p>;
  }
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 横に長い差分を、キーボードでも送れるようにする
    <section className="diff" aria-label={`${file}の差分`} tabIndex={0}>
      <table>
        <tbody>
          {lines.map((l, i) => (
            // 差分の行は並べ替えないので、番号を目印にしてよい
            <tr key={i} className={l.kind}>
              <td className="number">{l.number}</td>
              <td className="mark">
                <span aria-hidden="true">{MARK[l.kind]}</span>
                {SAY[l.kind] === '' ? null : <span className="sr">{SAY[l.kind]}</span>}
              </td>
              <td className="code">{l.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export const Counts = ({ file }: { file: ChangedFile }): ReactNode =>
  file.add === null || file.del === null ? (
    <span className="mut">テキスト以外</span>
  ) : (
    <span>
      <span className="ok-text">+{file.add}</span> <span className="ng-text">−{file.del}</span>
    </span>
  );

/** 開いた時に読み込む差分。stampが変わったら読み直す */
export function FileDiff({
  task,
  file,
  stamp,
  open,
}: {
  task: string;
  file: ChangedFile;
  stamp: string;
  open: boolean;
}): ReactNode {
  const client = useContext(ClientContext);
  const [shown, setShown] = useState(open);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!shown) return;
    let on = true;
    const load = async (): Promise<void> => {
      const got = await client
        .diff(task, file.file)
        .catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
      if (on) setText(got);
    };
    void load();
    return () => {
      on = false;
    };
  }, [client, task, file.file, stamp, shown]);
  return (
    <details open={shown} onToggle={(e) => setShown(e.currentTarget.open)} className="file">
      <summary>
        <ChevronRight className="twist" size={16} aria-hidden="true" />
        <span className="name">{file.file}</span>
        <Counts file={file} />
      </summary>
      {shown ? (
        text === null ? (
          <p className="mut pad">差分を読み込んでいます…</p>
        ) : (
          <DiffLines text={text} file={file.file} />
        )
      ) : null}
    </details>
  );
}
