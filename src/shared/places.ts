// 作業の場所。登録したワークスペースのほかに、プロジェクトのフォルダそのものも指せる。登録ではないので、一覧には出さない。
import type { Place, Project } from './types.ts';

export const HOME_NAME = 'プロジェクトのフォルダ';
const HEAD = 'home-';

export const homeId = (project: string): string => `${HEAD}${project}`;
export const isHome = (place: string | null): boolean => place?.startsWith(HEAD) === true;

/** プロジェクトのフォルダを、作業の場所として見た時の内容。ツールとモデルは、メインセッションと同じものを使う */
export function homePlace(p: Pick<Project, 'id' | 'dir' | 'pick' | 'tool'>): Place {
  return {
    id: homeId(p.id),
    project: p.id,
    name: HOME_NAME,
    dir: p.dir,
    git: null,
    size: null,
    about: '',
    prepare: '',
    test: '',
    notes: [],
    ...(p.tool === undefined ? {} : { tool: p.tool }),
    ...(p.pick === undefined ? {} : { pick: p.pick }),
  };
}
