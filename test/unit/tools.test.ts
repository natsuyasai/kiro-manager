import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  FIRST_TOOL,
  lostWith,
  named,
  pickedFor,
  TOOL_IDS,
  toolFor,
  toolNow,
  TOOLS,
} from '../../src/shared/tools.ts';
import type { ToolId } from '../../src/shared/tools.ts';

const tool = fc.constantFrom<ToolId>(...TOOL_IDS);
const maybe = fc.option(tool, { nil: undefined });
const here = fc.subarray([...TOOL_IDS]);

describe('使うツール', () => {
  prop.prop([tool, maybe, here])(
    'アプリ設定で選んであれば、その所で選んだものや、PCにあるものに関係なく、そのツールになる',
    (app, chosen, found) => {
      expect(toolNow(app, chosen, found)).toBe(app);
    },
  );

  prop.prop([maybe, here])('まだ選んでいない間は、前の版と同じ決め方になる', (chosen, found) => {
    expect(toolNow(undefined, chosen, found)).toBe(toolFor(chosen, found));
  });

  prop.prop([tool, here])(
    'まだ選んでいない間も、その所で選んだものを黙って変えない',
    (c, found) => {
      expect(toolNow(undefined, c, found)).toBe(c);
    },
  );

  prop.prop([here])('どこでも選んでいなければ、Kiroがあれば Kiro になる', (found) => {
    const now = toolNow(undefined, undefined, found);
    if (found.includes(FIRST_TOOL) || found.length === 0) expect(now).toBe(FIRST_TOOL);
    else expect(found).toContain(now);
  });
});

describe('ツールごとに選ぶもの', () => {
  prop.prop([maybe, tool])(
    '選んだモデルとエージェントは、選んだ時のツールの会話にだけ使う',
    (picked, talking) => {
      expect(pickedFor(picked === undefined ? {} : { tool: picked }, talking)).toBe(
        (picked ?? FIRST_TOOL) === talking,
      );
    },
  );

  test('2.51までの記録は、ツールの記録がなく、Kiroで選んだものとして扱う', () => {
    expect(pickedFor({}, 'kiro')).toBe(true);
    expect(pickedFor({}, 'claude')).toBe(false);
  });
});

describe('ツール向けの文', () => {
  prop.prop([tool])('使えないことの一覧は、そのツールにできないことだけ', (id) => {
    const all = Object.values(TOOLS[id].can).every(Boolean);
    expect(lostWith(id).length === 0).toBe(all);
  });

  prop.prop([tool, fc.string()])('「ツール」を、選んだツールの名前にする', (id, text) => {
    const said = named(`${text}ツール`, id);
    expect(said.endsWith(TOOLS[id].name)).toBe(true);
    expect(said).not.toContain('ツール');
  });
});
