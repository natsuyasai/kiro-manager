import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { Builds, mark, readBuild } from '../../src/update/builds.ts';

const put = (dir: string, version: string): void => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'app.js'), version);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module', version }));
};
const root = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'kmu-'));
const locked = (code: string): Error => Object.assign(new Error('使用中'), { code });
const at = (dir: string): string | null => readBuild(dir)?.version ?? null;

/** 何回目の名前の付け替えを断るか */
const stubborn = (dir: string, refuse: (n: number) => boolean, code = 'EPERM'): Builds => {
  let n = 0;
  return new Builds(
    dir,
    (from, to) => {
      if (refuse(n++)) throw locked(code);
      fs.renameSync(from, to);
    },
    0,
  );
};

describe('起動できる形の入れ替え', () => {
  test('短い間だけ使われているなら、待ってから入れ替える', async () => {
    const dir = root();
    const b = stubborn(dir, (n) => n % 5 !== 4, 'EBUSY');
    put(b.dist, '1');
    put(path.join(dir, 'new'), '2');
    fs.mkdirSync(path.join(dir, '.update'));
    await b.swap(path.join(dir, 'new'));
    expect([at(b.dist), at(b.previous)]).toEqual(['2', '1']);
  });

  test('今の版を動かせなければ、そのまま残す', async () => {
    const dir = root();
    const b = stubborn(dir, () => true);
    put(b.dist, '1');
    put(path.join(dir, 'new'), '2');
    await expect(b.swap(path.join(dir, 'new'))).rejects.toThrow('入れ替えられませんでした');
    expect([at(b.dist), at(path.join(dir, 'new'))]).toEqual(['1', '2']);
  });

  test('新しい版を置けなければ、今の版を戻す。戻す時も同じ', async () => {
    const dir = root();
    fs.mkdirSync(path.join(dir, '.update'));
    // 1回目（今の版をよける）だけ通し、新しい版を置く20回は断る
    const b = stubborn(dir, (n) => n >= 1 && n <= 20);
    put(b.dist, '1');
    put(path.join(dir, 'new'), '2');
    await expect(b.swap(path.join(dir, 'new'))).rejects.toThrow('入れ替えられませんでした');
    expect(at(b.dist)).toBe('1');

    const c = stubborn(dir, (n) => n >= 1 && n <= 20);
    put(c.previous, '0');
    await expect(c.back()).rejects.toThrow('入れ替えられませんでした');
    expect([at(c.dist), at(c.previous)]).toEqual(['1', '0']);
  });

  test('待っても変わらない失敗は、繰り返さない', async () => {
    const dir = root();
    let tried = 0;
    const b = stubborn(dir, () => (tried++, true), 'ENOSPC');
    put(b.dist, '1');
    await expect(b.swap('new')).rejects.toThrow('入れ替えられませんでした');
    expect(tried).toBe(1);
  });

  prop.prop([fc.integer({ min: 0, max: 3 })])(
    'どの付け替えの前で止まっても、次に起動できる版がある',
    async (stop) => {
      const dir = root();
      let n = 0;
      const b = new Builds(dir, (from, to) => {
        if (n++ >= stop) throw locked('止まった');
        fs.renameSync(from, to);
      });
      put(b.dist, '1');
      put(b.previous, '0');
      put(path.join(dir, 'new'), '2');
      await b.swap(path.join(dir, 'new')).catch(() => undefined);
      const next = new Builds(dir);
      await next.repair();
      expect(at(next.dist)).toBe(stop >= 2 ? '2' : '1');
    },
  );

  test('コミットの印は、手でビルドし直すと消え、版は残る', () => {
    const dir = path.join(root(), 'dist');
    expect(readBuild(dir)).toBeNull();
    put(dir, '1');
    mark(dir, 'abc');
    expect(readBuild(dir)).toEqual({ version: '1', commit: 'abc' });
    put(dir, '1');
    expect(readBuild(dir)).toEqual({ version: '1', commit: null });
    fs.writeFileSync(path.join(dir, 'package.json'), 'こわれた');
    expect(readBuild(dir)).toEqual({ version: null, commit: null });
  });
});
