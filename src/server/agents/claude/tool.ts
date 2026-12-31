// Claude Codeの始め方。利用者が入れてサインインした claude を、変えずに子プロセスとして動かす。
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Maker } from '../maker.ts';
import { ClaudeLink } from './link.ts';

/** 使わせない道具。このアプリの決まりの外で、裏で動くか、別の窓で聞くか、後から動くもの */
const WITHOUT = [
  'AskUserQuestion',
  'EnterPlanMode',
  'ExitPlanMode',
  'EnterWorktree',
  'ExitWorktree',
  'CronCreate',
  'CronDelete',
  'CronList',
  'ScheduleWakeup',
  'Workflow',
  'Monitor',
  'SendMessage',
  'ListAgents',
  'TaskStop',
  'ReportFindings',
  'ToolSearch',
];

const QUIET = {
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_WORKFLOWS: '1',
  CLAUDE_CODE_DISABLE_CRON: '1',
};

/**
 * hooks: フォルダと利用者の設定、プラグインのhooksを動かす。アプリ設定で選んだ時だけ。
 * hooksは、確認なしでコマンドを動かし、このアプリが許可した操作を別の内容に変えられる（本物の2.1.358で確かめた）。
 * このアプリが拒否した操作は、hooksが許可しても動かない
 */
export function argsFor(session: string, own: Record<string, string>, hooks = false): string[] {
  const settings = {
    disableAllHooks: !hooks,
    // スキルの文に書かれたコマンドは、許可を求めずに動く
    disableSkillShellExecution: true,
    // フォルダの設定の環境変数より強くする
    env: { ...own, ...QUIET },
  };
  return [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool',
    'stdio',
    // MCPの登録は、何も渡していないので、1つも起動しない
    '--strict-mcp-config',
    '--session-id',
    session,
    '--settings',
    JSON.stringify(settings),
    '--disallowedTools',
    WITHOUT.join(','),
  ];
}

export const claude: Maker = {
  refuse: () => null,
  asksReads: true,
  rewrites: '',
  start({ program, data, practice, own, ...o }) {
    const session = randomUUID();
    return new ClaudeLink(
      {
        ...o,
        name: 'Claude Code',
        cmd: program.cmd,
        args: [...program.pre, ...argsFor(session, own, o.hooks)],
        env: {
          ...process.env,
          ...own,
          ...QUIET,
          ...(practice ? { KM_PRACTICE: path.join(data, 'practice-') } : {}),
        },
      },
      session,
    );
  },
};
