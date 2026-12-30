import type { TermView } from '../../shared/types.ts';

/** 同じフォルダで2つ以上開いた時は、番号を付けて分ける */
export function termNames(terms: readonly TermView[]): Map<string, string> {
  const seen = new Map<string, number>();
  return new Map(
    terms.map(({ id, name }) => {
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      return [id, n === 1 ? name : `${name}（${n}）`];
    }),
  );
}
