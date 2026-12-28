// モデルとエフォート。Kiroの返事がどんな順でも、選んだもの以外では始めないこと。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { changeAhead, modelLabel, pickProblem, usageText } from '../../src/shared/models.ts';
import type { KiroPick, ModelItem } from '../../src/shared/types.ts';
import type { Parts } from '../../src/server/parts.ts';
import { Models } from '../../src/server/kiro/models.ts';
import { nowUsing, readOffer, Tuner } from '../../src/server/kiro/offer.ts';
import type { Chooser, Offer, OptionId } from '../../src/server/kiro/offer.ts';

const item = (id: string, levels: string[] = [], standard = ''): ModelItem => ({
  id,
  name: id.toUpperCase(),
  rate: null,
  levels,
  standard,
});
const AUTO = item('auto');
const A = item('a', ['low', 'medium', 'high'], 'medium');
const B = item('b', ['low', 'high', 'max'], 'high');
const C = item('c');
const ALL = [AUTO, A, B, C];

/** 本物と同じように、知らない値は誤りにせず無視し、エフォートは次のモデルにあれば残る */
class FakeChat implements Chooser {
  offer: Offer | null;
  readonly calls: string[] = [];
  #forced = '';
  constructor(model = 'auto', items = ALL, effort = '') {
    this.#forced = effort;
    this.offer = this.#of(model, items);
  }
  #of(model: string, items: ModelItem[]): Offer {
    const { levels = [], standard = '' } = items.find((m) => m.id === model) ?? {};
    const effort = levels.includes(this.#forced) ? this.#forced : standard;
    return { model, items, effort, levels };
  }
  async choose(id: OptionId, value: string): Promise<void> {
    this.calls.push(`${id}=${value}`);
    const now = this.offer;
    if (now === null) return;
    if (id === 'effortLevel' && now.levels.includes(value)) this.#forced = value;
    const model = id === 'model' && now.items.some((m) => m.id === value) ? value : now.model;
    this.offer = await Promise.resolve(this.#of(model, now.items));
  }
}

const picks = fc
  .constantFrom(...ALL)
  .chain((m) => fc.record({ model: fc.constant(m.id), effort: fc.constantFrom('', ...m.levels) }));
const anyPick = fc.oneof(picks, fc.constant<KiroPick>({ model: '', effort: '' }));

describe('会話を、選んだものに合わせる', () => {
  prop.prop([
    fc.array(anyPick, { minLength: 1, maxLength: 8 }),
    fc.constantFrom(['auto', ''], ['a', ''], ['a', 'high'], ['b', 'low']),
  ])('何度選び直しても、最後に選んだものになる', async (all, [model = '', effort = '']) => {
    const chat = new FakeChat(model, ALL, effort);
    const first = nowUsing(chat.offer);
    const tuner = new Tuner(chat);
    for (const pick of all) {
      await tuner.apply(pick);
      const now = chat.offer;
      if (pick.model === '') expect(nowUsing(now)).toEqual(first);
      else {
        expect(now?.model).toBe(pick.model);
        if (pick.effort !== '') expect(now?.effort).toBe(pick.effort);
      }
      const before = chat.calls.length;
      await tuner.apply(pick);
      expect(chat.calls.length, '同じものは、指定し直さない').toBe(before);
    }
  });
  test('何も選ばなければ、Kiroが自分で変えても、戻さない', async () => {
    const chat = new FakeChat();
    const tuner = new Tuner(chat);
    await tuner.apply({ model: '', effort: '' });
    await chat.choose('model', 'b');
    await tuner.apply({ model: '', effort: '' });
    expect(chat.calls).toEqual(['model=b']);
  });
  test('エフォートを指定しない時は、前に指定した値を残さない', async () => {
    const chat = new FakeChat();
    const tuner = new Tuner(chat);
    await tuner.apply({ model: 'b', effort: 'low' });
    await tuner.apply({ model: 'a', effort: '' });
    expect(chat.offer?.effort).toBe('medium');
    await tuner.apply({ model: 'b', effort: '' });
    expect(chat.offer?.effort).toBe('high');
  });
  test('途中でKiroが別のモデルに変えたら、次の応答の前に戻す', async () => {
    const chat = new FakeChat();
    const tuner = new Tuner(chat);
    await tuner.apply({ model: 'a', effort: 'low' });
    await chat.choose('model', 'b');
    await tuner.apply({ model: 'a', effort: 'low' });
    expect(nowUsing(chat.offer)).toEqual({ model: 'a', name: 'A', effort: 'low' });
  });
  test('切り替えの知らせが遅れて届いても、待ってから進む', async () => {
    const chat = new FakeChat();
    const slow: Chooser = {
      get offer() {
        return chat.offer;
      },
      choose: async (id, value) => {
        setTimeout(() => void chat.choose(id, value), 60);
        await Promise.resolve();
      },
    };
    await new Tuner(slow).apply({ model: 'b', effort: 'low' });
    expect(nowUsing(chat.offer)).toEqual({ model: 'b', name: 'B', effort: 'low' });
  });
  test('今のモデルだけの一覧なら、全部が届くまで待つ', async () => {
    const chat = new FakeChat('auto', [AUTO]);
    setTimeout(() => (chat.offer = new FakeChat().offer), 60);
    await new Tuner(chat).apply({ model: 'a', effort: '' });
    expect(chat.offer?.model).toBe('a');
  });
  test.concurrent.each([
    ['一覧がない', null, { model: 'a', effort: '' }, 'モデルを選べません'],
    ['モデルを変えない', 'auto', { model: 'a', effort: '' }, 'モデルに切り替わりませんでした'],
    ['エフォートを変えない', 'a', { model: 'a', effort: 'low' }, 'エフォートに切り替わり'],
  ])('Kiroが%s時は、始めない', async (_, now, pick, why) => {
    const { offer } = new FakeChat(now ?? '');
    const deaf: Chooser = {
      offer: now === null ? null : offer,
      choose: async () => await Promise.resolve(),
    };
    await expect(new Tuner(deaf).apply(pick)).rejects.toMatchObject({
      kind: expect.stringContaining(why) as string,
      message: expect.stringContaining('選び直してから') as string,
    });
  });
  test.each([
    ['一覧にないモデル', new FakeChat(), { model: 'z', effort: '' }, '「z」が、今のKiroの一覧'],
    ['ないエフォート', new FakeChat(), { model: 'a', effort: 'max' }, 'エフォート「max」'],
    ['エフォートのないモデル', new FakeChat(), { model: 'c', effort: 'low' }, '「low」'],
  ])('%sでは、始めない', async (_, chat, pick, why) => {
    await expect(new Tuner(chat).apply(pick)).rejects.toMatchObject({
      kind: expect.stringContaining(why) as string,
    });
  });
});

const wire = (model: string, more: unknown[] = []): unknown[] => [
  {
    type: 'select',
    id: 'model',
    currentValue: model,
    options: [
      { value: 'auto', name: 'Auto' },
      {
        value: 'x',
        name: 'X',
        _meta: {
          kiro: { rateMultiplier: 1.3, effortLevels: ['low', 'high'], defaultEffortLevel: 'high' },
        },
      },
    ],
  },
  ...more,
];

describe('Kiroの一覧を読む', () => {
  test('モデルごとの倍率とエフォートを読む', () => {
    const effort = {
      id: 'effortLevel',
      currentValue: 'low',
      options: [{ value: 'low' }, { value: 'high' }],
    };
    expect(readOffer(wire('x', [effort]))).toEqual({
      model: 'x',
      items: [
        { id: 'auto', name: 'Auto', rate: null, levels: [], standard: '' },
        { id: 'x', name: 'X', rate: 1.3, levels: ['low', 'high'], standard: 'high' },
      ],
      effort: 'low',
      levels: ['low', 'high'],
    });
  });
  test('まとまりに分かれた選択肢も読む', () => {
    const groups = [{ group: 'g', name: 'G', options: [{ value: 'a', name: 'A' }] }];
    const all = [{ id: 'model', currentValue: 'a', options: groups }];
    expect(readOffer(all)?.items.map((m) => m.id)).toEqual(['a']);
  });
  prop.prop([fc.anything()])('知らない形が届いても、止まらない', (v) => {
    const offer = readOffer(v);
    expect(offer === null || offer.model !== '').toBe(true);
  });
  test('使っているモデルの名前がなければ、番号を出す', () => {
    expect(nowUsing(readOffer(wire('gone')))).toEqual({ model: 'gone', name: 'gone', effort: '' });
    expect(nowUsing(null)).toBeNull();
  });
});

const some = (items: ModelItem[]): Offer => ({ model: 'a', items, effort: '', levels: [] });
describe('一覧を覚える', () => {
  test('今のモデルだけの一覧が届いても、全部の一覧を消さない', () => {
    const models = new Models({ core: { touch: () => undefined } } as unknown as Parts);
    models.note(some([A]));
    expect(models.items).toEqual([A]);
    models.note(some(ALL));
    models.note(some([A]));
    expect(models.items).toEqual(ALL);
    models.note(some([A, B]));
    expect(models.items).toEqual([A, B]);
  });
});

describe('選べるかどうか', () => {
  prop.prop([picks])('一覧にある組み合わせは、選べる', (pick) => {
    expect(pickProblem(pick, ALL)).toBeNull();
  });
  test('選べない理由', () => {
    expect(pickProblem({ model: '', effort: '' }, null)).toBeNull();
    expect(pickProblem({ model: '', effort: 'low' }, ALL)).toContain('先にモデル');
    expect(pickProblem({ model: 'a', effort: '' }, null)).toContain('一覧を読み込んでから');
    expect(pickProblem({ model: 'z', effort: '' }, ALL)).toContain('一覧にありません');
    expect(pickProblem({ model: 'a', effort: 'max' }, ALL)).toContain('Aでは使えません');
  });
  test('画面に出す文', () => {
    expect(modelLabel(A)).toBe('A');
    expect(modelLabel({ ...A, rate: 2.2 })).toBe('A（クレジット 2.2倍）');
    expect(usageText({ model: 'a', name: 'A', effort: '' })).toBe('A');
    expect(usageText({ model: 'a', name: 'A', effort: 'low' })).toBe('A（エフォート: low）');
  });
  test('次の応答で変わることを知らせるのは、変わる時だけ', () => {
    const used = { model: 'a', name: 'A', effort: 'medium' };
    expect(changeAhead(used, { model: '', effort: '' }, ALL)).toBeNull();
    expect(changeAhead(used, { model: 'a', effort: '' }, ALL)).toBeNull();
    expect(changeAhead(used, { model: 'a', effort: 'medium' }, ALL)).toBeNull();
    expect(changeAhead(used, { model: 'a', effort: 'high' }, ALL)).toContain('high');
    expect(changeAhead(used, { model: 'b', effort: '' }, ALL)).toContain('Bに変わります');
    expect(changeAhead(used, { model: 'z', effort: '' }, ALL)).toBeNull();
    expect(changeAhead(used, { model: 'b', effort: '' }, null)).toBeNull();
  });
});
