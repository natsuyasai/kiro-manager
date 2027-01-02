// いくつもの部分で使う、小さな値の作り方。
import { randomBytes } from 'node:crypto';
import { inside } from '../approvals/inside.ts';
import { filesOf } from '../approvals/policy.ts';
import type { Json } from './json.ts';

export const MAX_SHOWN = 20_000;

/** 止まった理由として、画面に出す文 */
export const STOPPED = 'あなたが停止しました';
export const CLOSED = 'アプリを終了しました';
/** 計画が、利用者の返事なしで進められる回数に届いた */
export const LIMIT = '返事なしで続けて進められる回数に届いたため、確認します';

/** ツールに渡す文では、「あなた」はツールのこと。利用者がしたことは、「利用者」と書く */
const FOR_TOOL = new Map([
  [STOPPED, '利用者が停止しました'],
  [LIMIT, `利用者の${LIMIT}`],
]);
export const forTool = (why: string): string => FOR_TOOL.get(why) ?? why;

export const now = (): string => new Date().toISOString();

export const random = (): string => randomBytes(3).toString('hex');

export const isMain = (id: string): boolean => id.startsWith('main-');

export const mainId = (project: string): string => `main-${project}`;

/** 操作の対象のうち、rootの中にあるもの */
export const placesIn = (root: string, tool: Json): string[] =>
  filesOf(tool).flatMap((f) => inside(root, f) ?? []);
