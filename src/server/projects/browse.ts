// フォルダを選ぶための一覧。ブラウザーの選択の窓は本当のパスを渡さないので、このアプリが名前だけを調べて返す。
import fs from 'node:fs';
import path from 'node:path';
import type { FolderItem, Folders } from '../../shared/types.ts';
import { Bad, messageOf } from '../common/errors.ts';
import { WIN } from '../common/proc.ts';
import { badPath, plainPath, realDir } from './place.ts';

const MAX = 500;
/** つながっていないネットワークドライブなどを、いつまでも待たない */
const DRIVE_MS = 800;
/** 選んでも使えないので、出さないもの */
const HIDE = new Set([
  '.git',
  '.ssh',
  '.aws',
  '.gnupg',
  '.kiro',
  '.claude',
  '$recycle.bin',
  'system volume information',
]);

const NEAR_SCAN = 200;
const hasWork = (dir: string): boolean =>
  ['.git', '.kiro', '.claude'].some((f) => fs.existsSync(path.join(dir, f)));

/** 中にあるフォルダのうち、リポジトリか、.kiroのあるもの。読めない所は、ないものとして扱う */
export function worksIn(dir: string): FolderItem[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .slice(0, NEAR_SCAN)
    .map((e) => ({ name: e.name, dir: path.join(dir, e.name) }))
    .filter((e) => hasWork(e.dir));
}

async function isThere(dir: string): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), DRIVE_MS);
  });
  const found = fs.promises.access(dir).then(
    () => true,
    () => false,
  );
  const there = await Promise.race([found, late]);
  clearTimeout(timer);
  return there;
}

async function drives(): Promise<string[]> {
  if (!WIN) return ['/'];
  // AとBは、昔のフロッピーディスクの名前。触ると待たされることがある
  const all = Array.from('CDEFGHIJKLMNOPQRSTUVWXYZ', (c) => `${c}:\\`);
  const there = await Promise.all(all.map(isThere));
  return all.filter((_, i) => there[i] === true);
}

async function start(home: string): Promise<Folders> {
  const items = (await drives()).map((dir) => ({ name: dir, dir }));
  return {
    dir: '',
    up: null,
    items: [{ name: `ユーザーフォルダ（${path.basename(home)}）`, dir: home }, ...items],
    more: 0,
  };
}

/** フォルダの中にある、フォルダの名前だけを返す。リンクはたどらず、ファイルの名前も返さない */
export async function browse(asked: string, home: string): Promise<Folders> {
  const plain = plainPath(asked);
  if (plain === '') return await start(home);
  const bad = badPath(plain);
  if (bad !== null) throw new Bad(bad, 'dir');
  const dir = path.resolve(plain);
  // 割り当てたドライブの先がネットワークのこともある
  const real = realDir(dir);
  if (real === null) throw new Bad('フォルダが見つかりません。パスを確認してください。', 'dir');
  const far = badPath(real);
  if (far !== null) throw new Bad(far, 'dir');
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (e) {
    throw new Bad(`このフォルダの一覧を表示できません（${messageOf(e)}）。`, 'dir');
  }
  const items: FolderItem[] = entries
    .filter((e) => e.isDirectory() && !HIDE.has(e.name.toLowerCase()))
    .map((e) => ({ name: e.name, dir: path.join(dir, e.name) }))
    .toSorted((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));
  const up = path.dirname(dir);
  return {
    dir,
    up: up === dir ? '' : up,
    items: items.slice(0, MAX),
    more: Math.max(0, items.length - MAX),
  };
}
