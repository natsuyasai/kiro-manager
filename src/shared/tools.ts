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
  can: Abilities;
}

export type ToolId = 'kiro' | 'claude';

export const TOOLS: Record<ToolId, ToolInfo> = {
  kiro: {
    name: 'Kiro',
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
