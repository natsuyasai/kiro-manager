import type { TermView } from '../../shared/types.ts';

/** フォルダの名前。いつもと違うシェルなら、その名前も付ける。同じものが2つ以上ある時は、番号を付けて分ける */
export function termNames(
  terms: readonly TermView[],
  usual: string | undefined,
): Map<string, string> {
  const seen = new Map<string, number>();
  return new Map(
    terms.map(({ id, name: at, shell }) => {
      const name = shell === usual ? at : `${at} ${shell}`;
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      return [id, n === 1 ? name : `${name}（${n}）`];
    }),
  );
}
