// 届くたびに丸ごと作り直される内容のうち、変わっていない部分を、前のものに置き換える。
// 同じものが同じままなら、画面は、変わった所だけを描き直せる。
type Bag = Record<string, unknown>;
const isBag = (x: unknown): x is Bag => typeof x === 'object' && x !== null && !Array.isArray(x);
const idOf = (x: unknown): unknown => (isBag(x) ? x['id'] : undefined);

function shareList(old: readonly unknown[], next: readonly unknown[]): readonly unknown[] {
  // 番号のあるものは、間に増えたり減ったりしても、同じ番号どうしを比べる
  const known = new Map(old.map((x) => [idOf(x), x]));
  const out = next.map((x, i) => {
    const id = idOf(x);
    return pair(id === undefined ? old[i] : known.get(id), x);
  });
  return out.length === old.length && out.every((x, i) => x === old[i]) ? old : out;
}

function shareBag(old: Bag, next: Bag): Bag {
  const names = Object.keys(next);
  const out = Object.fromEntries(names.map((n) => [n, pair(old[n], next[n])]));
  const same =
    names.length === Object.keys(old).length &&
    names.every((n) => Object.hasOwn(old, n) && out[n] === old[n]);
  return same ? old : out;
}

function pair(old: unknown, next: unknown): unknown {
  if (Object.is(old, next)) return old;
  if (Array.isArray(old) && Array.isArray(next)) return shareList(old, next);
  return isBag(old) && isBag(next) ? shareBag(old, next) : next;
}

/** 中身はnextと同じ。変わっていない部分は、oldと同じもの */
export const share = <T>(old: T | null, next: T): T =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 中身の等しいものにだけ置き換えるので、形はnextと同じ
  pair(old, next) as T;
