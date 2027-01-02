// 長い会話の、画面に届いていない古い分を、頼まれた時に読む。
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Message, View } from '../../shared/types.ts';
import { ClientContext } from '../common/client.ts';
import { placeOf } from './Replying.tsx';

/** 前に読んだ分と、今届いている分を合わせる。同じ発言は、新しく届いたほうを使う */
export function joined(old: readonly Message[], now: readonly Message[]): Message[] {
  return [...new Map([...old, ...now].map((m) => [m.id, m])).values()];
}

export interface PastView {
  view: View;
  busy: boolean;
  error: string | null;
  /** fromがあれば、その発言が入る所まで読む */
  load: (from?: string) => Promise<void>;
}

/** 1度でも古い分を読んだら、会話が進んで画面に届かなくなった発言も、手元に残す */
export function usePast(latest: View, project: string): PastView {
  const client = useContext(ClientContext);
  const [kept, setKept] = useState<{ msgs: Message[]; older: number } | null>(null);
  const [seen, setSeen] = useState(latest.msgs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (kept !== null && seen !== latest.msgs) {
    setSeen(latest.msgs);
    setKept({ ...kept, msgs: joined(kept.msgs, latest.msgs) });
  }
  const view = useMemo(
    () =>
      kept === null
        ? latest
        : { ...latest, msgs: joined(kept.msgs, latest.msgs), older: kept.older },
    [latest, kept],
  );
  const load = useCallback(
    async (from?: string): Promise<void> => {
      const oldest = view.msgs.find((m) => m.who === 'main' || m.to === 'main');
      if (oldest === undefined) return;
      setBusy(true);
      setError(null);
      try {
        const { msgs, older } = await client.past(project, oldest.id, from);
        setKept({ msgs: joined(msgs, view.msgs), older });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        setError(`前の会話を読み込めませんでした。もう一度試してください（${why}）。`);
      } finally {
        setBusy(false);
      }
    },
    [client, project, view],
  );
  return { view, busy, error, load };
}

/** 検索で選んだ発言を見せる。画面に届いていなければ、そこまで読んでから移る */
export function useSeek(
  seek: string,
  { view, busy, load }: PastView,
  reveal: (id: string) => void,
  onSought: () => void,
  /** 読んでも見つからなかった */
  onMissed: () => void,
): void {
  const asked = useRef('');
  useEffect(() => {
    if (seek === '') asked.current = '';
    if (seek === '' || busy) return;
    const here = view.msgs.some((m) => m.id === seek);
    if (here) reveal(placeOf(seek));
    else if (asked.current !== seek && view.older > 0) {
      asked.current = seek;
      void load(seek);
      return;
    } else {
      // 読んでも見つからなければ、あきらめて、そう伝える
      onMissed();
    }
    onSought();
  });
}
