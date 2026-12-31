import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, test } from 'vitest';
import type { Core } from '../../src/server/common/core.ts';
import { Terms } from '../../src/server/terminal/terms.ts';

const HOST = path.join(import.meta.dirname, '../support/slow-host.mjs');
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** 起動した、シェルの代わりのプロセス */
const pids: number[] = [];
const dirs = new Map<string, string>();
const core = {
  closing: false,
  projectOf: (id: string) => ({ id, dir: dirs.get(id) }),
  placesOf: () => [],
  touch: () => undefined,
} as unknown as Core;

async function opened(terms: Terms, project: string): Promise<{ id: string; pid: number }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terms-'));
  dirs.set(project, dir);
  const { id } = await terms.openTerm({ project, place: null, shell: null });
  const pid = Number(fs.readFileSync(path.join(dir, 'shell.pid'), 'utf8'));
  pids.push(pid);
  return { id, pid };
}

afterEach(() => {
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // もう終わっている
    }
  }
  for (const dir of dirs.values()) fs.rmSync(dir, { recursive: true, force: true });
  dirs.clear();
});

// 代わりのシェルを、部品より長く動かせるのは、Linuxだけ。Windowsの本物の動きは、シナリオで確かめる
describe.skipIf(process.platform === 'win32')('閉じたターミナルのシェルが、遅れて終わる時', () => {
  test('シェルが終わるまでは、閉じている途中として残り、終わるとなくなる', async () => {
    const terms = new Terms({ core }, HOST);
    const { id, pid } = await opened(terms, 'j1');
    const closing = terms.closeTerm({ id });
    // 一覧からは、すぐに消える
    expect(terms.views).toEqual([]);
    expect(alive(pid)).toBe(true);
    expect(terms.ending.map((t) => t.dir)).toEqual([dirs.get('j1')]);
    await closing;
    expect(alive(pid)).toBe(false);
    expect(terms.ending).toEqual([]);
  });

  test('プロジェクトのターミナルをすべて閉じる時は、先に閉じたもののシェルが終わるのも待つ', async () => {
    const terms = new Terms({ core }, HOST);
    const { id, pid } = await opened(terms, 'j1');
    const other = await opened(terms, 'j2');
    void terms.closeTerm({ id });
    await sleep(100);
    expect(alive(pid)).toBe(true);
    // ほかのプロジェクトのものは、待たない
    await terms.closeAll('j3');
    expect(alive(pid)).toBe(true);
    await terms.closeAll('j1');
    expect(alive(pid)).toBe(false);
    expect(terms.views.map((t) => t.id)).toEqual([other.id]);
    await terms.closeAll();
    expect(alive(other.pid)).toBe(false);
  });
});
