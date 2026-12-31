// このアプリが動かせるツールと、それぞれにできること。画面とサーバーの両方が、ここを見て決める。
// ツールを足す時は、ここに1つ足し、server/agents/ にそのツールのつなぎを置く（docs/development.md）。

/** ツールによって違うこと。falseのものは、画面に出さず、サーバーも断る */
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
}

export interface ToolInfo {
  /** 画面での名前 */
  name: string;
  can: Abilities;
}

export type ToolId = 'kiro';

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
    },
  },
};

/** 選んでいない時と、前の版の記録で使うもの */
export const FIRST_TOOL: ToolId = 'kiro';
