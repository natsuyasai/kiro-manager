// 長い会話の、画面に届いていない古い分を、頼まれた時に読む。
import { useCallback, useContext, useMemo, useState } from 'react';
import type { Message, View } from '../../shared/types.ts';
import { ClientContext } from '../common/client.ts';

/** 前に読んだ分と、今届いている分を合わせる。同じ発言は、新しく届いたほうを使う */
export function joined(old: readonly Message[], now: readonly Message[]): Message[] {
  return [...new Map([...old, ...now].map((m) => [m.id, m])).values()];
}

/** 1度でも古い分を読んだら、会話が進んで画面に届かなくなった発言も、手元に残す */
export function usePast(
  latest: View,
  project: string,
): { view: View; busy: boolean; error: string | null; load: () => Promise<void> } {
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
  const load = useCallback(async (): Promise<void> => {
    const oldest = view.msgs.find((m) => m.who === 'main' || m.to === 'main');
    if (oldest === undefined) return;
    setBusy(true);
    setError(null);
    try {
      const { msgs, older } = await client.past(project, oldest.id);
      setKept({ msgs: joined(msgs, view.msgs), older });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [client, project, view]);
  return { view, busy, error, load };
}
