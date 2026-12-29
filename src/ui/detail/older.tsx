// 詳細に届いていない古い発言。届いていないことを伝え、頼まれた時に、その作業や依頼の分だけを読む。
import { useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { inPart } from '../../shared/talk.ts';
import type { Message, Part, View } from '../../shared/types.ts';
import { joined } from '../chat/past.ts';
import { ClientContext, messageOf } from '../common/client.ts';
import { Alert, Button } from '../common/parts.tsx';

export interface Older {
  /** 届いている分に、読み込んだ古い分を足したもの */
  msgs: readonly Message[];
  /** まだ読み込んでいない古い発言がある */
  missing: boolean;
  busy: boolean;
  error: string | null;
  load: () => Promise<void>;
}

/** どの分を読むか。作業と依頼は番号で決める。渡したファイルに番号は要らない */
export type Kind = 'task' | 'job' | 'files';

const partOf = (kind: Kind, id: string): Part =>
  kind === 'task' ? { task: id } : kind === 'job' ? { job: id } : { files: true };

/** 渡されていない古い発言が、この作業や依頼にあるか */
function isCut({ cut }: View, kind: Kind, id: string): boolean {
  if (kind === 'task') return cut.tasks.includes(id);
  return kind === 'job' ? cut.jobs.includes(id) : cut.files;
}

/** 1度でも古い分を読んだら、会話が進んで画面に届かなくなった発言も、手元に残す */
export function useOlder(view: View, project: string, kind: Kind, id = ''): Older {
  const client = useContext(ClientContext);
  const key = `${project}/${kind}/${id}`;
  const part = partOf(kind, id);
  const [kept, setKept] = useState<{ key: string; msgs: Message[]; older: number } | null>(null);
  const [seen, setSeen] = useState(view.msgs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 別の作業や依頼に替わったら、前の分は使わない
  const mine = kept?.key === key ? kept : null;
  if (mine !== null && seen !== view.msgs) {
    setSeen(view.msgs);
    const now = view.msgs.filter((m) => inPart(m, part));
    setKept({ ...mine, msgs: joined(mine.msgs, now) });
  }
  const msgs = mine === null ? view.msgs : joined(mine.msgs, view.msgs);
  const oldest = msgs.find((m) => inPart(m, part))?.id ?? '';
  const load = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const got = await client.past(project, oldest, '', partOf(kind, id));
      setKept((old) => {
        const before = old?.key === key ? old.msgs : [];
        return { key, msgs: joined(got.msgs, before), older: got.older };
      });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const missing = mine === null ? isCut(view, kind, id) : mine.older > 0;
  return { msgs, missing, busy, error, load };
}

/** まだ読み込んでいないことと、読み込むボタン */
export function OlderNote({
  older,
  text = 'これより古い会話は、まだ読み込んでいません。',
  action = '前の会話を表示',
  onLoad,
}: {
  older: Older;
  text?: string;
  action?: string;
  /** 読み込む直前。読んでいた所を覚える時に使う */
  onLoad?: () => void;
}): ReactNode {
  if (!older.missing && older.error === null) return null;
  return (
    <div className="older">
      {older.missing ? (
        <>
          <span className="mut">{text}</span>
          <Button
            small
            disabled={older.busy}
            onClick={() => {
              onLoad?.();
              void older.load();
            }}
          >
            {action}
          </Button>
        </>
      ) : null}
      <Alert>{older.error}</Alert>
    </div>
  );
}
