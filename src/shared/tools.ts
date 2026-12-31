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
  /** このアプリの設定で、hooksを使うかを選べる。選べないツールでは、いつも使わない */
  hooks: boolean;
}

export interface ToolInfo {
  /** 画面での名前 */
  name: string;
  /** フォルダに置く、このツールの設定フォルダ */
  folder: string;
  /** フォルダごとの決まりを書く所 */
  rules: string;
  /** 利用量の呼び方 */
  unit: string;
  can: Abilities;
}

export type ToolId = 'kiro' | 'claude';

export const TOOLS: Record<ToolId, ToolInfo> = {
  kiro: {
    name: 'Kiro',
    folder: '.kiro',
    rules: '.kiro/steering',
    unit: 'クレジット',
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
    folder: '.claude',
    rules: 'CLAUDE.md',
    unit: '利用量',
    can: {
      flows: false,
      goals: false,
      aside: false,
      backs: false,
      code: false,
      memory: false,
      agents: false,
      hooks: false,
    },
  },
};

export const TOOL_IDS: readonly ToolId[] = ['kiro', 'claude'];
export const isTool = (v: unknown): v is ToolId => TOOL_IDS.some((id) => id === v);

/** 「Kiroは .kiro、Claude Codeは .claude」のように、ツールごとの呼び名を並べる。補足に使う */
export const perTool = (of: (t: ToolInfo) => string): string =>
  TOOL_IDS.map((id) => `${TOOLS[id].name}は ${of(TOOLS[id])}`).join('、');

/** それができるツールの名前。「Kiro」「KiroとClaude Code」 */
export const toolsWith = (key: keyof Abilities, can = true): string =>
  TOOL_IDS.filter((id) => TOOLS[id].can[key] === can)
    .map((id) => TOOLS[id].name)
    .join('と');

/** 選んでいない時と、前の版の記録で使うもの */
export const FIRST_TOOL: ToolId = 'kiro';

/** このPCで見つかったツール */
export interface ToolHere {
  id: ToolId;
  version: string;
}

/**
 * 使うツール。選んでいなければKiro。KiroがこのPCになければ、見つかったもの。
 * 前の版の記録には選んだものがないので、Kiroのまま続く
 */
export const toolFor = (chosen: ToolId | undefined, here: readonly ToolId[]): ToolId =>
  chosen ?? (here.includes(FIRST_TOOL) ? FIRST_TOOL : (here[0] ?? FIRST_TOOL));
