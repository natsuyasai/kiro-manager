// このアプリが動かせるツールと、それぞれにできること。画面とサーバーの両方が、ここを見て決める。
// ツールを足す時は、ここに1つ足し、server/agents/ にそのツールのつなぎを置く（docs/development.md）。

/** ツールによって違うこと。falseのものは、画面に出さず、サーバーも受け付けない */
export interface Abilities {
  /** ワークフロー */
  flows: boolean;
  /** できるまで繰り返す進め方（ゴール） */
  goals: boolean;
  /** 会話の写しでする、別の相談 */
  aside: boolean;
  /** 裏で動くコマンド */
  backs: boolean;
  /** コードの索引 */
  code: boolean;
  /** ツールが自分で覚えたことの一覧 */
  memory: boolean;
  /** 会話を進めるエージェントの切り替え */
  agents: boolean;
  /** このアプリの設定で、hooksを使うかを選べる。選べないツールでは、いつも使わない。今は、どのツールでも選べる */
  hooks: boolean;
}

export interface ToolInfo {
  /** 画面での名前 */
  name: string;
  /** PCに入れるプログラムの名前 */
  cli: string;
  /** フォルダに置く、このツールの設定フォルダ */
  folder: string;
  /** フォルダごとの決まりを書く所 */
  rules: string;
  /** メインセッションに、ワークスペースごとに挙げる文書。フォルダから見た場所 */
  docs: { name: string; files: readonly string[]; folders: readonly string[] };
  /** 利用量の呼び方 */
  unit: string;
  /** フォルダの中で、エージェント、保存した指示、スキルを置く所。フォルダから見た場所 */
  kit: { agents: string; prompts: string; skills: readonly string[] };
  /** ツールが自分で持つ、許可の設定のファイルの名前 */
  permits: string;
  /** エージェントは、会話の初めにしか決められない。変えた時は、記録を引き継いだ新しい会話で進める */
  agentOnce: boolean;
  can: Abilities;
}

export type ToolId = 'kiro' | 'claude';

export const TOOLS: Record<ToolId, ToolInfo> = {
  kiro: {
    name: 'Kiro',
    cli: 'Kiro CLI',
    folder: '.kiro',
    rules: '.kiro/steering',
    docs: { name: '.kiro', files: [], folders: ['.kiro/steering', '.kiro/specs'] },
    unit: 'クレジット',
    kit: {
      agents: '.kiro/agents',
      prompts: '.kiro/prompts',
      skills: ['.kiro/skills', '.agents/skills'],
    },
    permits: 'permissions.yaml',
    agentOnce: false,
    can: {
      flows: true,
      goals: true,
      aside: true,
      backs: true,
      code: true,
      memory: true,
      agents: true,
      hooks: true,
    },
  },
  claude: {
    name: 'Claude Code',
    cli: 'Claude Code',
    folder: '.claude',
    rules: 'CLAUDE.md',
    docs: {
      name: 'CLAUDE.mdなど',
      files: ['CLAUDE.md', '.claude/CLAUDE.md'],
      folders: ['.claude/rules'],
    },
    unit: '利用量',
    kit: { agents: '.claude/agents', prompts: '.claude/commands', skills: ['.claude/skills'] },
    permits: 'settings.json',
    agentOnce: true,
    can: {
      flows: false,
      goals: false,
      aside: false,
      backs: false,
      code: false,
      memory: false,
      agents: true,
      hooks: true,
    },
  },
};

/** どのツールにも当てはまる文の「ツール」を、選んだツールの名前にする */
export const named = (text: string, tool: ToolId): string =>
  text.replaceAll('ツール', TOOLS[tool].name);

export const TOOL_IDS: readonly ToolId[] = ['kiro', 'claude'];
export const isTool = (v: unknown): v is ToolId => TOOL_IDS.some((id) => id === v);

/** 初期設定で選ぶ前と、前の版の記録で使うもの */
export const FIRST_TOOL: ToolId = 'kiro';

/** このPCで見つかったツール */
export interface ToolHere {
  id: ToolId;
  version: string;
}

/**
 * 初期設定で選ぶ前に使うツール。その所で選んであればそれ、なければKiro。KiroがこのPCになければ、見つかったもの。
 * 2.55までの記録は、メインセッションとワークスペースごとにツールを選んでいた
 */
export const toolFor = (chosen: ToolId | undefined, here: readonly ToolId[]): ToolId =>
  chosen ?? (here.includes(FIRST_TOOL) ? FIRST_TOOL : (here[0] ?? FIRST_TOOL));

/**
 * 会話を進めるツール。アプリ設定で選んであれば、どこでもそのツール。
 * まだ選んでいない間だけ、前の版と同じ決め方（toolFor）で進める
 */
export const toolNow = (
  app: ToolId | undefined,
  chosen: ToolId | undefined,
  here: readonly ToolId[],
): ToolId => app ?? toolFor(chosen, here);

/** 選んだモデルとエージェント。どちらも、選んでいなければない */
export interface Picks {
  pick?: { model: string; effort: string };
  agent?: string;
}
/**
 * モデルやエージェントを選んだ所。pickとagentは、toolのツールで選んだもの。toolがなければKiro。
 * 別のツールで選んだものは、keptにツールごとに残す
 */
export interface Picked extends Picks {
  tool?: ToolId;
  kept?: Partial<Record<ToolId, Picks>>;
}

const picksIn = ({ pick, agent }: Picks): Picks => ({
  ...(pick === undefined ? {} : { pick }),
  ...(agent === undefined ? {} : { agent }),
});
/** その所で、このツールのために選んだもの。ツールごとに違うので、別のツールで選んだものは返さない */
export const picksOf = (x: Picked, tool: ToolId): Picks =>
  (x.tool ?? FIRST_TOOL) === tool ? picksIn(x) : picksIn(x.kept?.[tool] ?? {});

/** このツールで選び直した後の記録。別のツールで選んであったものは、keptに移す */
export function repicked(
  x: Picked,
  tool: ToolId,
  change: Picks,
): Required<Omit<Picked, 'kept'>> & Pick<Picked, 'kept'> {
  const old = x.tool ?? FIRST_TOOL;
  const none = { pick: { model: '', effort: '' }, agent: '' };
  const same = { tool, ...none, ...picksOf(x, tool), ...change };
  if (old === tool) return same;
  const { [tool]: _, ...others } = x.kept ?? {};
  return { ...same, kept: { ...others, [old]: picksIn(x) } };
}

/** ツールを変えると、使えなくなること */
const LOST: readonly [keyof Abilities, string][] = [
  ['flows', 'ワークフローと、できるまで繰り返す進め方'],
  ['aside', '会話から分けた相談'],
  ['backs', '裏で動くコマンド'],
  ['code', 'コードの索引'],
  ['memory', '自分で覚えたことの一覧'],
  ['agents', 'エージェントの切り替え'],
  ['hooks', 'hooks'],
];
export const lostWith = (tool: ToolId): string[] =>
  LOST.filter(([key]) => !TOOLS[tool].can[key]).map(([, text]) => text);

/** 今の設定で、このツールのhooksを使うか。Claude Codeは、選ぶまで使わない */
export const hooksOn = (
  tool: ToolId,
  settings: { hooks: boolean; claudeHooks?: boolean },
): boolean => (tool === 'claude' ? settings.claudeHooks === true : settings.hooks);
