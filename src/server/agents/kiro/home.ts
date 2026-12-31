// Kiroの、利用者ごとの設定のフォルダ。このアプリは読むだけで、書き換えない。
import os from 'node:os';
import path from 'node:path';

export function kiroHome(): string {
  const own = process.env['KIRO_HOME'] ?? '';
  return path.isAbsolute(own) ? own : path.join(os.homedir(), '.kiro');
}
