import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  FIRST_TOOL,
  lostWith,
  named,
  picksOf,
  repicked,
  TOOL_IDS,
  toolFor,
  toolNow,
  TOOLS,
} from '../../src/shared/tools.ts';
import type { Picked, ToolId } from '../../src/shared/tools.ts';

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

const full = (y: object): object => ({ pick: { model: '', effort: '' }, agent: '', ...y });
describe('ツールごとに選ぶもの', () => {
  const picks = fc.record({
    pick: fc.record({ model: fc.string(), effort: fc.string() }),
    agent: fc.string(),
  });
  const change = fc.oneof(
    picks.map(({ pick }) => ({ pick })),
    picks.map(({ agent }) => ({ agent })),
    picks,
  );
  const steps = fc.array(fc.tuple(tool, change), { maxLength: 8 });

  prop.prop([steps])(
    'どの順に選び直しても、それぞれのツールで最後に選んだものが、そのまま残る',
    (all) => {
      let x: Picked = {};
      const want: Record<ToolId, object> = { kiro: {}, claude: {} };
      for (const [id, chosen] of all) {
        x = { ...x, ...repicked(x, id, chosen) };
        want[id] = { ...want[id], ...chosen };
      }
      // 空は、選んでいないのと同じ
      for (const id of TOOL_IDS) expect(full(picksOf(x, id))).toEqual(full(want[id]));
    },
  );

  prop.prop([picks])('ツールの記録がない前の版の分は、Kiroで選んだものとして残る', (old) => {
    expect(picksOf(old, 'claude')).toEqual({});
    const next = { ...old, ...repicked(old, 'claude', { agent: 'x' }) };
    expect(picksOf(next, 'kiro')).toEqual(picksOf(old, 'kiro'));
    expect(old).toMatchObject(picksOf(next, 'kiro'));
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
