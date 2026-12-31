import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { consoleName, entryFile, entryPlease, entryThen, gitHelp } from '../../src/shared/entry.ts';
import type { Entry } from '../../src/shared/entry.ts';

const ALL: readonly Entry[] = ['start', 'update', 'back', 'practice', 'sample'];

describe('起動と更新のファイルの呼び方', () => {
  test('Windowsでは .cmd、ほかでは ./ から始まる .sh', () => {
    expect(entryFile('start', true)).toBe('start.cmd');
    expect(entryFile('update', false)).toBe('./update.sh');
  });
  test('Windowsでは開き、ほかではターミナルで実行する', () => {
    expect(entryThen('back', true)).toBe('back.cmd を開くと');
    expect(entryThen('back', false)).toBe('./back.sh を実行すると');
    expect(entryPlease('update', true)).toBe('update.cmd を開いてください');
    expect(entryPlease('update', false)).toBe('./update.sh を実行してください');
  });
  test('文字の画面とGitの入れ方も、OSに合わせる', () => {
    expect(consoleName(true)).toBe('コンソールウィンドウ');
    expect(consoleName(false)).toBe('ターミナル');
    expect(gitHelp(true)).toContain('Git for Windows');
    expect(gitHelp(false)).not.toContain('Windows');
  });
  test.each(ALL)('%s は、どちらのOSのファイルもある', (name) => {
    expect(fs.existsSync(entryFile(name, true))).toBe(true);
    expect(fs.existsSync(entryFile(name, false))).toBe(true);
  });
  // Windowsのファイルの仕組みには、実行できる印がない。Gitに入っている印は、Linuxで確かめる
  test.skipIf(process.platform === 'win32').each(ALL)('%s.sh は、実行できる', (name) => {
    expect(fs.statSync(entryFile(name, false)).mode & 0o111).not.toBe(0);
  });
});
