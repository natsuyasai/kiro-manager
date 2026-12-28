// いくつもの部分で使う、小さな値の作り方。
import { randomBytes } from 'node:crypto';
import { inside } from '../approvals/inside.ts';
import { filesOf } from '../approvals/policy.ts';
import type { Json } from './json.ts';

export const MAX_SHOWN = 20_000;

/** 止まった理由として、画面に出す文 */
export const STOPPED = 'あなたが停止しました';
export const CLOSED = 'アプリを終了しました';

export const now = (): string => new Date().toISOString();

export const random = (): string => randomBytes(3).toString('hex');

export const isMain = (id: string): boolean => id.startsWith('main-');

export const mainId = (project: string): string => `main-${project}`;

/** 操作の対象のうち、rootの中にあるもの */
export const placesIn = (root: string, tool: Json): string[] =>
  filesOf(tool).flatMap((f) => inside(root, f) ?? []);
