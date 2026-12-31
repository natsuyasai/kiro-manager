// 利用者のClaude Codeの設定のフォルダ。
import os from 'node:os';
import path from 'node:path';

/** CLAUDE_CONFIG_DIR があればそこ。なければ、ホームの .claude */
export function claudeHome(): string {
  const own = process.env['CLAUDE_CONFIG_DIR'] ?? '';
  return path.isAbsolute(own) ? own : path.join(os.homedir(), '.claude');
}
