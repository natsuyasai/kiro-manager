// 動かせるツールの一覧と、それぞれの始め方。ここより外は、どのツールかを気にせずに Link を使う。
import type { ToolId } from '../../shared/tools.ts';
import { claude } from './claude/tool.ts';
import { kiro } from './kiro/tool.ts';
import type { Maker } from './maker.ts';

export const MAKERS: Record<ToolId, Maker> = { kiro, claude };
