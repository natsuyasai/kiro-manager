import { TRUST } from '../../src/shared/trust.ts';
import type { Trust } from '../../src/shared/types.ts';

const ALL: readonly Trust[] = ['each', 'plan', 'all'];

/** 画面に出る名前から、任せ方を引く */
export function trustNamed(name: string): Trust {
  const found = ALL.find((t) => TRUST[t] === name);
  if (found === undefined) throw new Error(`任せ方「${name}」はありません。`);
  return found;
}
