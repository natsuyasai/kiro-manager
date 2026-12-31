// Kiro CLIの始め方。
import fs from 'node:fs';
import path from 'node:path';
import { Fail } from '../../common/errors.ts';
import type { Maker } from '../maker.ts';
import { KiroLink } from './acp.ts';
import { kiroHome } from './home.ts';
import { countMcp } from './mcp.ts';

function mcpFiles(cwd: string, practice: boolean): string[] {
  const files = [path.join(cwd, '.kiro', 'settings', 'mcp.json')];
  if (!practice) files.push(path.join(kiroHome(), 'settings', 'mcp.json'));
  return files.filter((f) => {
    try {
      return countMcp(fs.readFileSync(f, 'utf8')) !== 0;
    } catch {
      return false;
    }
  });
}

export const kiro: Maker = {
  refuse(cwd, practice) {
    const bad = mcpFiles(cwd, practice);
    if (bad.length === 0) return null;
    const where = `次のファイルの登録を無効にしてから、再開してください: ${bad.join('、')}`;
    return new Fail('MCPサーバーが有効になっているため、Kiroを起動しませんでした', where);
  },
  asksReads: false,
  rewrites: path.join('.kiro', 'agents'),
  start({ program, data, practice, own, ...o }) {
    return new KiroLink({
      ...o,
      name: 'Kiro',
      cmd: program.cmd,
      args: [...program.pre, 'acp', '--agent-engine=v3'],
      env: {
        ...process.env,
        ...own,
        KIRO_AGENT_CONFIG_DIR: path.join(data, 'agents'),
        ...(practice ? { KM_PRACTICE: path.join(data, 'practice-') } : {}),
      },
    });
  },
};
