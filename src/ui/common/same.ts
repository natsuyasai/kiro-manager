// 描くたびに作り直す値を、中身が同じ間は同じものにして、描き直さなくてよい所を増やす。
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { share } from '../browser/share.ts';

/** 中身が変わるまで、前と同じものを返す */
export function useSame<T>(value: T): T {
  const [kept, setKept] = useState(value);
  const now = share(kept, value);
  if (now !== kept) setKept(now);
  return now;
}

type Calls = Record<string, (...args: never[]) => void>;

/** 押した時に、いちばん新しい中身を呼ぶ関数。関数そのものは、いつも同じ */
export function useCalls<T extends Calls>(calls: T): T {
  const latest = useRef(calls);
  useLayoutEffect(() => {
    latest.current = calls;
  });
  const [names] = useState(() => Object.keys(calls));
  return useMemo(
    () =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 同じ名前の関数を、そのまま呼ぶだけ
      Object.fromEntries(
        names.map((n) => [n, (...args: never[]) => latest.current[n]?.(...args)]),
      ) as T,
    [names],
  );
}
