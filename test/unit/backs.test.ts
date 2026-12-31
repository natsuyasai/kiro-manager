// 裏で動くコマンドの知らせを、今の様子にまとめる
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { Backs, outputIn } from '../../src/server/agents/backs.ts';

const NONE = new Map();
const states = ['running', 'completed', 'failed', 'cancelled', 'timed_out', 'detached', 'なぞ'];

describe('裏で動くコマンド', () => {
  test('コマンドは、始めた操作から分かる', () => {
    const backs = new Backs();
    const tools = new Map([
      ['run_command_x1', { kind: 'execute', rawInput: { command: 'npm run dev' } }],
    ]);
    backs.take({ id: 'x1', description: '説明', status: 'running' }, tools);
    // 次の応答では、操作の記録は消えている
    backs.take({ id: 'x1', description: '説明', status: 'cancelled' }, NONE);
    expect(backs.views).toMatchObject([{ id: 'x1', title: 'npm run dev', state: 'cancelled' }]);
    expect(backs.going).toBe(false);
  });
  test('操作が分からなければ、Kiroの説明を出す', () => {
    const backs = new Backs();
    backs.take({ id: 'x1', description: '説明', status: 'running' }, NONE);
    expect(backs.views).toMatchObject([{ title: '説明', state: 'running' }]);
  });
  test('知らない終わり方を、完了とは書かない', () => {
    const backs = new Backs();
    backs.take({ id: 'x1', status: 'detached' }, NONE);
    expect(backs.get('x1')?.state).toBe('unknown');
  });
  const news = fc.record({
    id: fc.integer({ min: 1, max: 60 }).map(String),
    status: fc.constantFrom(...states),
  });
  prop.prop([fc.array(news, { maxLength: 200 })])(
    '動いているコマンドは、数が多くても一覧から消えない',
    (all) => {
      const backs = new Backs();
      for (const one of all) backs.take(one, NONE);
      const last = new Map(all.map((n) => [n.id, n.status]));
      const going = [...last].filter(([, s]) => s === 'running').map(([id]) => id);
      const shown = backs.views.filter((b) => b.state === 'running').map((b) => b.id);
      expect(shown.toSorted()).toEqual(going.toSorted());
      expect(backs.views.length).toBeLessThanOrEqual(Math.max(20, going.length));
    },
  );
});

describe('出力', () => {
  prop.prop([fc.anything()])('知らない形の答えでも、止まらない', (answer) => {
    expect(typeof outputIn(answer)).toBe('string');
    expect(typeof outputIn({ lines: answer })).toBe('string');
  });
  test('色の印を取り、長ければ終わりを残す', () => {
    expect(outputIn({ lines: ['\u001B[32m緑\u001B[0m', '次'] })).toBe('緑\n次');
    const long = outputIn({ lines: ['あ'.repeat(30_000), '終わり'] });
    expect(long.length).toBeLessThan(20_010);
    expect(long.endsWith('終わり')).toBe(true);
  });
});
