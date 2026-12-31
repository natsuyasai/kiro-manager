// ツールの始め方の形。ツールごとに1つ作り、tools.ts に並べる。
import type { Program } from '../common/core.ts';
import type { Fail } from '../common/errors.ts';
import type { Link, LinkOptions } from './link.ts';

/** ツールを始めるのに要るもの */
export type StartWith = Omit<LinkOptions, 'name' | 'cmd' | 'args'> & {
  program: Program;
  /** アプリの記録を置くフォルダ */
  data: string;
  practice: boolean;
};

export interface Maker {
  /** このフォルダで始めてはいけない理由。なければnull */
  refuse: (cwd: string, practice: boolean) => Fail | null;
  /** ツールが、始まる時に形式を書き換えることのあるフォルダ。cwdから見た場所。なければ空 */
  rewrites: string;
  start: (o: StartWith) => Link;
}
