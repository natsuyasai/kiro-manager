// どこまで見たか。離れている間に届いた返事の上に線を引き、見た所をアプリに伝える。
import { useContext, useEffect, useRef, useState } from 'react';
import type { Message, ProjectView } from '../../shared/types.ts';
import { ClientContext } from '../common/client.ts';

/**
 * 線を引く所。この番号より後が、新しい返事になる。
 * 離れている間は、最後に見た所に置く。戻ったら、読み終わるまで動かさない
 */
export function useNewLine(
  project: ProjectView,
  front: boolean,
): { id: string | undefined; clear: () => void } {
  const [wasFront, setWasFront] = useState(false);
  const [kept, setKept] = useState<string | undefined>(undefined);
  if (front !== wasFront) {
    setWasFront(front);
    if (front) setKept(project.fresh > 0 ? project.seen : undefined);
  }
  return { id: front ? kept : project.seen, clear: () => setKept(undefined) };
}

/** 線のすぐ下に来る返事。渡されていない古い所まで見ていたら、いちばん上の返事 */
export function freshFrom(msgs: readonly Message[], line: string | undefined): string | undefined {
  if (line === undefined) return undefined;
  const at = msgs.findIndex((m) => m.id === line);
  return msgs.find((m, i) => i > at && m.who === 'main' && m.quiet !== true)?.id;
}

/** 画面を見ている間は、いちばん新しい会話まで見たことを伝える */
export function useSeen(project: ProjectView, front: boolean, msgs: readonly Message[]): void {
  const client = useContext(ClientContext);
  const last = msgs.findLast((m) => m.who === 'main' || m.to === 'main')?.id;
  const sent = useRef<string | undefined>(undefined);
  const { id, seen } = project;
  useEffect(() => {
    if (!front || last === undefined || last === seen || last === sent.current) return;
    sent.current = last;
    // 届かなくても困らない。次に見た時に、また伝える
    void client.do('setSeen', { project: id, id: last }).catch(() => undefined);
  }, [client, front, id, last, seen]);
}
