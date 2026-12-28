// このアプリの記録を入れるフォルダと、そこを使っているアプリがあるかどうか。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { messageOf } from './errors.ts';
import { WIN } from './proc.ts';

/** 前の版（1.0）の記録とは形が違うので、別のフォルダに新しく作る */
export function dataHome(): string {
  const local = WIN
    ? (process.env['LOCALAPPDATA'] ?? path.join(os.homedir(), 'AppData', 'Local'))
    : path.join(os.homedir(), '.local', 'share');
  return process.env['KM_HOME'] ?? path.join(local, 'kiro-manager', 'v2');
}

/** 起動中のアプリは台帳をひとり占めしているので、読めないことで分かる。読むだけで、書き換えない */
function busy(ledger: string): boolean {
  if (!fs.existsSync(ledger)) return false;
  try {
    const db = new DatabaseSync(ledger, { readOnly: true });
    try {
      db.prepare('SELECT count(*) FROM sqlite_schema').get();
    } finally {
      db.close();
    }
    return false;
  } catch (e) {
    return /locked|busy/i.test(messageOf(e));
  }
}

/** 本番、サンプル、練習のどれかが起動しているか */
export const appRunning = (): boolean =>
  ['data', 'sample', 'practice'].some((mode) => busy(path.join(dataHome(), mode, 'ledger.sqlite')));
