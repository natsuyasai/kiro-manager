// 任せ方。記録は前の版と同じ2つの項目に分けて残し、画面と操作では1つの選び方として扱う。
import type { Pace, Trust } from './types.ts';

export interface Trusted {
  pace?: Pace;
  skipPlan?: boolean;
}

export const TRUST: Readonly<Record<Trust, string>> = {
  each: '1つずつ確認する',
  plan: '計画だけ確認する',
  all: '計画も任せる',
};

/** 前の版で両方を選んでいたら、確認が多いほうにする */
export const trustOf = ({ pace, skipPlan }: Trusted): Trust =>
  pace === 'each' ? 'each' : skipPlan === true ? 'all' : 'plan';

export const partsOf = (trust: Trust): Required<Trusted> => ({
  pace: trust === 'each' ? 'each' : 'plan',
  skipPlan: trust === 'all',
});
