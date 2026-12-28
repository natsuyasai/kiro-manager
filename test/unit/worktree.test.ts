import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { addWorktree, removeWorktree } from '../../src/server/changes/git.ts';
import { WIN } from '../../src/server/common/proc.ts';

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'km-tree-')));
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10 }));

const git = (cwd: string, ...args: string[]): void => {
  const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid'];
  const r = spawnSync('git', [...who, ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
};

/** 作業用コピーが1つあるリポジトリ */
async function copy(name: string): Promise<{ dir: string; remove: () => Promise<void> }> {
  const top = path.join(TMP, name);
  fs.mkdirSync(top);
  git(top, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(top, 'a.txt'), 'a\n');
  git(top, 'add', '.');
  git(top, 'commit', '-q', '-m', 'a');
  const place = { top, sub: '', base: 'main' };
  const dir = path.join(TMP, `${name}-copy`);
  const made = await addWorktree(place, dir, `kiro/${name}`);
  return { dir, remove: async () => await removeWorktree(place, { dir, ...made }) };
}

describe('作業用コピーの削除', () => {
  test('Gitが断ったら、フォルダを消さない', async () => {
    const { dir, remove } = await copy('locked');
    git(path.join(TMP, 'locked'), 'worktree', 'lock', dir);
    await expect(remove()).rejects.toThrow('worktree');
    expect(fs.existsSync(path.join(dir, 'a.txt'))).toBe(true);
  });
  // 使われているフォルダを消せないのは、Windowsだけ
  test.runIf(WIN)('ほかのプログラムが少しの間使っていても、終わった後に消える', async () => {
    const { dir, remove } = await copy('held');
    const wait = 'console.log(1);setTimeout(()=>{},1500)';
    const child = spawn(process.execPath, ['-e', wait], { cwd: dir });
    await new Promise((resolve) => {
      child.stdout.once('data', resolve);
    });
    await remove();
    expect(fs.existsSync(dir)).toBe(false);
  });
});
