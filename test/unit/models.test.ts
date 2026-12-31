// モデルとエフォート。Kiroの返事がどんな順でも、選んだもの以外では始めないこと。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  changeAhead,
  EFFORTS,
  effortLabel,
  FIRST_PICK,
  fitEffort,
  FOLLOW,
  modelLabel,
  modelName,
  NO_PICK,
  pickProblem,
  resolvePick,
  standardFor,
  standardProblem,
  usageText,
} from '../../src/shared/models.ts';
import type { KiroPick, ModelItem } from '../../src/shared/types.ts';
import type { Parts } from '../../src/server/parts.ts';
import { Models } from '../../src/server/agents/models.ts';
import { nowUsing, readOffer, Tuner } from '../../src/server/agents/offer.ts';
import type { Choice, Chooser, Offer, OptionId } from '../../src/server/agents/offer.ts';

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

/** 既定も、何も指定しない */
const NONE: KiroPick = { model: FOLLOW, effort: '' };
/** 個別に選んだものだけで決める。空なら、Kiroの設定に従う */
const only = (own: KiroPick): Choice => ({ own, standard: NONE });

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
      await tuner.apply(only(pick));
      const now = chat.offer;
      if (pick.model === '') expect(nowUsing(now)).toEqual(first);
      else {
        expect(now?.model).toBe(pick.model);
        if (pick.effort !== '') expect(now?.effort).toBe(pick.effort);
      }
      const before = chat.calls.length;
      await tuner.apply(only(pick));
      expect(chat.calls.length, '同じものは、指定し直さない').toBe(before);
    }
  });
  test('何も選ばなければ、Kiroが自分で変えても、戻さない', async () => {
    const chat = new FakeChat();
    const tuner = new Tuner(chat);
    await tuner.apply(only({ model: '', effort: '' }));
    await chat.choose('model', 'b');
    await tuner.apply(only({ model: '', effort: '' }));
    expect(chat.calls).toEqual(['model=b']);
  });
  test('エフォートを指定しない時は、前に指定した値を残さない', async () => {
    const chat = new FakeChat();
    const tuner = new Tuner(chat);
    await tuner.apply(only({ model: 'b', effort: 'low' }));
    await tuner.apply(only({ model: 'a', effort: '' }));
    expect(chat.offer?.effort).toBe('medium');
    await tuner.apply(only({ model: 'b', effort: '' }));
    expect(chat.offer?.effort).toBe('high');
  });
  test('途中でKiroが別のモデルに変えたら、次の応答の前に戻す', async () => {
    const chat = new FakeChat();
    const tuner = new Tuner(chat);
    await tuner.apply(only({ model: 'a', effort: 'low' }));
    await chat.choose('model', 'b');
    await tuner.apply(only({ model: 'a', effort: 'low' }));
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
    await new Tuner(slow).apply(only({ model: 'b', effort: 'low' }));
    expect(nowUsing(chat.offer)).toEqual({ model: 'b', name: 'B', effort: 'low' });
  });
  test('今のモデルだけの一覧なら、全部が届くまで待つ', async () => {
    const chat = new FakeChat('auto', [AUTO]);
    setTimeout(() => (chat.offer = new FakeChat().offer), 60);
    await new Tuner(chat).apply(only({ model: 'a', effort: '' }));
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
    await expect(new Tuner(deaf).apply(only(pick))).rejects.toMatchObject({
      kind: expect.stringContaining(why) as string,
      message: expect.stringContaining('選び直してから') as string,
    });
  });
  test.each([
    ['一覧にないモデル', new FakeChat(), { model: 'z', effort: '' }, '「z」が、今の一覧'],
    ['ないエフォート', new FakeChat(), { model: 'a', effort: 'max' }, 'エフォート「max」'],
    ['エフォートのないモデル', new FakeChat(), { model: 'c', effort: 'low' }, '「low」'],
  ])('%sでは、始めない', async (_, chat, pick, why) => {
    await expect(new Tuner(chat).apply(only(pick))).rejects.toMatchObject({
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
    models.note('kiro', some([A]));
    expect(models.items.kiro).toEqual([A]);
    models.note('kiro', some(ALL));
    models.note('kiro', some([A]));
    expect(models.items.kiro).toEqual(ALL);
    models.note('kiro', some([A, B]));
    expect(models.items.kiro).toEqual([A, B]);
  });
});

const rank = (e: string): number => EFFORTS.findIndex((x) => x === e);
const levels = fc.uniqueArray(fc.constantFrom(...EFFORTS));

describe('既定を使う', () => {
  prop.prop([levels, fc.constantFrom(...EFFORTS)])(
    '既定のエフォートは、モデルにある値に合わせ、低い値があるのに高くしない',
    (all, want) => {
      const got = fitEffort(want, item('m', all));
      if (all.length === 0) expect(got).toBe('');
      else expect(all).toContain(got);
      if (all.some((e) => rank(e) <= rank(want))) expect(rank(got)).toBeLessThanOrEqual(rank(want));
      if (all.includes(want)) expect(got).toBe(want);
    },
  );
  prop.prop([picks, picks])('個別に選んだモデルは、既定が何でも変わらない', (own, standard) => {
    const got = resolvePick(own, standard, ALL);
    expect(got.model).toBe(own.model);
    if (own.effort !== '') expect(got.effort).toBe(own.effort);
  });
  prop.prop([picks])('何も選ばなければ、既定のモデルになる', (standard) => {
    expect(resolvePick(NO_PICK, standard, ALL).model).toBe(standard.model);
  });
  test('既定がAutoの間もエフォートを持ち、モデルを選んだ所で使う', () => {
    expect(resolvePick(NO_PICK, FIRST_PICK, ALL)).toEqual({ model: 'auto', effort: '' });
    expect(resolvePick({ model: 'a', effort: '' }, FIRST_PICK, ALL).effort).toBe('medium');
    expect(resolvePick({ model: 'b', effort: '' }, FIRST_PICK, ALL).effort).toBe('low');
  });
  test('何も指定しない時', () => {
    const own = { model: FOLLOW, effort: '' };
    expect(resolvePick(own, FIRST_PICK, ALL)).toEqual(NO_PICK);
    expect(resolvePick(NO_PICK, { model: FOLLOW, effort: 'medium' }, ALL)).toEqual(NO_PICK);
    expect(resolvePick(NO_PICK, FIRST_PICK, [A])).toEqual(NO_PICK);
    expect(resolvePick(NO_PICK, FIRST_PICK, null)).toEqual(NO_PICK);
  });
  test('なくなったモデルは、既定でも個別でも、別のものに変えない', () => {
    const gone = { model: 'z', effort: '' };
    expect(resolvePick(NO_PICK, { model: 'z', effort: 'low' }, ALL)).toEqual(gone);
    expect(resolvePick(gone, FIRST_PICK, ALL)).toEqual(gone);
    expect(resolvePick({ model: 'auto', effort: '' }, FIRST_PICK, [A]).model).toBe('auto');
  });
  test('Autoのない1つだけの一覧は、1回だけ待つ', async () => {
    const chat = new FakeChat('a', [A]);
    const tuner = new Tuner(chat);
    const choice = { own: NO_PICK, standard: FIRST_PICK };
    await tuner.apply(choice);
    const start = Date.now();
    await tuner.apply(choice);
    expect(Date.now() - start).toBeLessThan(1000);
    expect(chat.calls).toEqual([]);
  });
  test('既定にできるもの', () => {
    expect(standardProblem(FIRST_PICK, null)).toBeNull();
    expect(standardProblem({ model: FOLLOW, effort: 'max' }, null)).toBeNull();
    expect(standardProblem({ model: 'c', effort: 'high' }, ALL)).toBeNull();
    expect(standardProblem({ model: 'a', effort: 'low' }, null)).toContain('読み込んでから');
    expect(standardProblem({ model: 'z', effort: 'low' }, ALL)).toContain('一覧にありません');
    expect(standardProblem({ model: '', effort: 'low' }, ALL)).toContain('選んでください');
    expect(standardProblem({ model: 'auto', effort: '' }, ALL)).toContain('既定にできません');
    const own = [item('x', ['none'])];
    expect(standardProblem({ model: 'auto', effort: 'none' }, own)).toBeNull();
  });
  test('Kiro以外のツールの既定は、選ぶまで、そのツールの設定に従う。選んだ後は、ツールごとに別に持つ', () => {
    const settings = { pick: FIRST_PICK };
    expect(standardFor('kiro', settings)).toEqual(FIRST_PICK);
    expect(standardFor('claude', settings)).toEqual({ model: FOLLOW, effort: '' });
    const own = { model: 'c', effort: 'high' };
    expect(standardFor('claude', { ...settings, claudePick: own })).toEqual(own);
    expect(standardFor('kiro', { ...settings, claudePick: own })).toEqual(FIRST_PICK);
  });
  test('Kiro以外のツールの既定では、エフォートを指定しないこともでき、Autoは選べない', () => {
    expect(standardProblem({ model: FOLLOW, effort: '' }, null, 'claude')).toBeNull();
    expect(standardProblem({ model: 'c', effort: '' }, ALL, 'claude')).toBeNull();
    expect(standardProblem({ model: 'c', effort: 'high' }, ALL, 'claude')).toBeNull();
    expect(standardProblem({ model: 'auto', effort: '' }, ALL, 'claude')).toContain('Kiroだけ');
    expect(standardProblem({ model: 'z', effort: '' }, ALL, 'claude')).toContain(
      '一覧にありません',
    );
    expect(standardProblem({ model: 'c', effort: 'none' }, ALL, 'claude')).toContain(
      '既定にできません',
    );
  });

  prop.prop([
    fc.constantFrom('kiro', 'claude'),
    fc.constantFrom(...EFFORTS),
    fc.constantFrom(A, B, C),
  ])(
    '既定が「ツールの設定に従う」の間は、既定のエフォートを残しておくだけで、何も指定しない。モデルを選んだ所では、その値を使う',
    (tool, effort, chosen) => {
      const standard = { model: FOLLOW, effort };
      expect(standardProblem(standard, ALL, tool)).toBeNull();
      // 従う所では、エフォートも指定しない
      expect(resolvePick(NO_PICK, standard, ALL)).toEqual(NO_PICK);
      expect(resolvePick(NONE, standard, ALL)).toEqual(NO_PICK);
      // 従う所に、エフォートだけは選べない
      expect(pickProblem({ model: FOLLOW, effort }, ALL)).toContain('先にモデルを');
      expect(pickProblem({ model: '', effort }, ALL)).toContain('先にモデルを');
      // モデルだけを選んだ所では、残しておいた値を、モデルにあるものに合わせて使う
      const own = { model: chosen.id, effort: '' };
      expect(resolvePick(own, standard, ALL)).toEqual({
        model: chosen.id,
        effort: fitEffort(effort, chosen),
      });
    },
  );

  test('名前', () => {
    expect(modelName('auto', null)).toBe('Auto');
    expect(modelName(FOLLOW, null)).toBe('Kiroの設定に従う');
    expect(modelName('a', ALL)).toBe('A');
    expect(modelName('z', ALL)).toBe('z');
    expect(effortLabel('medium')).toBe('medium（中）');
    expect(effortLabel('none')).toBe('none');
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
    expect(changeAhead(used, { model: '', effort: '' }, NONE, ALL)).toBeNull();
    expect(changeAhead(used, { model: 'a', effort: '' }, NONE, ALL)).toBeNull();
    expect(changeAhead(used, { model: 'a', effort: 'medium' }, NONE, ALL)).toBeNull();
    expect(changeAhead(used, { model: 'a', effort: 'high' }, NONE, ALL)).toContain('high');
    expect(changeAhead(used, { model: 'b', effort: '' }, NONE, ALL)).toContain('Bに変わります');
    expect(changeAhead(used, { model: 'z', effort: '' }, NONE, ALL)).toBeNull();
    expect(changeAhead(used, { model: 'b', effort: '' }, NONE, null)).toBeNull();
  });
});
