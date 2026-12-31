// アプリが入れる部分（変更は非推奨）。書き換えなければ前の版と同じ文になり、書き換えれば、その文がそのまま渡ること。
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  FIXED,
  FIXED_IDS,
  FIXED_MAX,
  fixedFor,
  hole,
  holeAbout,
  HOLES,
  isFixedId,
  missing,
  render,
} from '../../src/shared/fixed.ts';
import type { Fixed, FixedId } from '../../src/shared/fixed.ts';
import { compose } from '../../src/shared/guides.ts';
import { TOOLS } from '../../src/shared/tools.ts';
import { managerRule, reportRule } from '../../src/server/agents/blocks.ts';
import {
  FIXED_FIRST,
  first,
  managerKind,
  managerRuleOf,
  reportRuleOf,
  wayOf,
} from '../../src/server/agents/fixed.ts';
import {
  fixedAdvicePrompt,
  fixedAdviceRule,
  readFixedAdvice,
} from '../../src/server/agents/fixed-prompts.ts';
import { flowIntro, goalIntro } from '../../src/server/agents/flow-prompts.ts';
import { mainFixedChange, mainParts, taskParts } from '../../src/server/agents/prompts.ts';

const NONE = { base: '', extra: '' };
const place = { name: 'backend', test: 'npm test' };
const MODES = ['worktree', 'plain', 'read'] as const;
const KINDS = ['work', 'research', 'agree'] as const;
const taskOf = (kind: (typeof KINDS)[number]) =>
  ({ title: '題名', goal: 'すること', done: '条件', kind }) as const;
const only =
  (id: FixedId, text: string): Fixed =>
  (x) =>
    x === id ? text : first(x);
const word = fc.string({ unit: 'grapheme', maxLength: 40 });

describe('初めの内容', () => {
  test.each([true, false])('メインセッションに渡す文は、前の版と同じ（lead: %s）', (lead) => {
    for (const max of [1, 3]) {
      expect(mainParts({ name: '店' }, [], max, lead, first)).toEqual(
        mainParts({ name: '店' }, [], max, lead),
      );
      expect(managerRuleOf(first, 'k1', lead)).toBe(managerRule('k1', lead));
    }
  });
  test('作業に渡す文は、どの場合でも、前の版と同じ', () => {
    for (const mode of MODES)
      for (const kind of KINDS)
        for (const windows of [true, false])
          for (const apart of [[], ['temp-1']])
            for (const t of ['', 'npm test']) {
              const o = {
                task: taskOf(kind),
                project: { name: '店' },
                place: { name: 'backend', test: t },
                mode,
                agreement: '',
                handed: null,
                apart,
                windows,
              };
              expect(taskParts({ ...o, fixed: first })).toEqual(taskParts(o));
            }
    for (const flows of [true, false])
      expect(reportRuleOf(first, 'k1', flows)).toBe(reportRule('k1', flows));
    expect(wayOf(first, false)).toBe(flowIntro().trim());
    expect(wayOf(first, true)).toBe(goalIntro().trim());
  });
  test.each(FIXED_IDS)('%s: 読み取りに頼る言葉と、入れ替える言葉が、すべて入っている', (id) => {
    const text = first(id);
    expect(text).toBe(text.trim());
    expect(text.length).toBeGreaterThan(0);
    expect(text.length).toBeLessThanOrEqual(FIXED_MAX);
    expect(missing(id, text)).toEqual([]);
    const used = Object.values(HOLES).filter((h) => text.includes(hole(h)));
    expect(used.toSorted()).toEqual([...FIXED[id].holes].toSorted());
    for (const h of used) expect(holeAbout(h)).not.toBe('');
  });
  test('入れ替える言葉は、渡す文には残らない', () => {
    const sent = [
      compose(mainParts({ name: '店' }, [], 2, true, first), NONE),
      managerRuleOf(first, 'k1', true),
      reportRuleOf(first, 'k1', true),
      ...MODES.map((mode) =>
        compose(
          taskParts({
            task: taskOf('work'),
            project: { name: '店' },
            place,
            mode,
            agreement: '',
            handed: null,
            windows: false,
            fixed: first,
          }),
          NONE,
        ),
      ),
    ].join('\n');
    for (const h of Object.values(HOLES)) expect(sent).not.toContain(hole(h));
  });
});

/** 役割と、Gitありの決まりを書き換えたもの */
const REWRITTEN: Fixed = (id) =>
  id === 'task-role'
    ? '{ワークスペース名}の担当。{フォルダの説明}'
    : id === 'task-rules-worktree'
      ? '決まり:\n{同じ名前のフォルダの注意}\n{文字化けの対策}\n- 終わり {テストの案内}'
      : first(id);

const wrap = (plan: string, key = 'k'): string =>
  `考え方です。\n\n<<<案 ${key}\n${plan}\n案>>> ${key}`;

/** 2つの任せ方の返答の書き方を、同じ文にしたもの */
const SAME_REPLY: Fixed = (id) => (id.startsWith('main-reply-') ? '同じ文' : first(id));

describe('書き換えた内容', () => {
  test('役割の説明と決まりは、書いた文になり、空なら送らない', () => {
    const role = only('main-role', 'あなたは窓口です。');
    const [head] = mainParts({ name: '店' }, [], 2, true, role);
    expect(head).toEqual({
      text: expect.stringMatching(/^あなたは窓口です。\n\nプロジェクト: 店\n/),
    });
    const [bare] = mainParts({ name: '店' }, [], 2, true, only('main-role', ''));
    expect(bare).toEqual({ text: expect.stringMatching(/^プロジェクト: 店\n/) });
    const rules = mainParts(
      { name: '店' },
      [],
      4,
      true,
      only('main-rules-lead', '同時に{同時に動かせる数}つ。'),
    );
    expect(rules.at(-1)).toEqual({ text: '同時に4つ。' });
    // ほかの任せ方の決まりは、変わらない
    expect(mainParts({ name: '店' }, [], 4, false, only('main-rules-lead', 'x'))).toEqual(
      mainParts({ name: '店' }, [], 4, false),
    );
    const none = mainParts({ name: '店' }, [], 4, true, only('main-rules-lead', ''));
    expect(none.at(-1)).toEqual({ slot: 'extra', head: expect.any(String) });
  });
  test('作業の役割と決まりも、書いた文になる。場合によって入る行は、要らなければ行ごとなくなる', () => {
    const o = {
      task: taskOf('work'),
      project: { name: '店' },
      place: { name: 'backend', test: '' },
      mode: 'worktree',
      agreement: '',
      handed: null,
      windows: false,
    } as const;
    const fixed = REWRITTEN;
    const parts = taskParts({ ...o, fixed });
    expect(parts[0]).toEqual({
      text: expect.stringMatching(/^backendの担当。今のフォルダは、.+\n\nプロジェクト: 店\n/),
    });
    expect(parts.at(-1)).toEqual({ text: '決まり:\n- 終わり ' });
    const win = taskParts({ ...o, windows: true, place: { name: 'b', test: 'make t' }, fixed });
    expect(win.at(-1)).toEqual({
      text: expect.stringMatching(
        /^決まり:\n- 日本語を表示する.+\n- 終わり - テストは「make t」です。/,
      ),
    });
    const bare = taskParts({ ...o, fixed: (id) => (id.startsWith('task-r') ? '' : first(id)) });
    expect(bare[0]).toEqual({ text: expect.stringMatching(/^プロジェクト: 店\n/) });
    expect(compose(bare, NONE)).not.toContain('このアプリの決まり');
  });
  test('返答と報告の書き方は、合言葉を入れて、依頼の後ろに付ける。空なら何も付けない', () => {
    expect(managerRuleOf(only('main-reply-lead', '枠 {合言葉} と {合言葉}'), 'k9', true)).toBe(
      '\n\n枠 k9 と k9',
    );
    expect(managerRuleOf(only('main-reply-lead', 'x'), 'k9', false)).toBe(managerRule('k9', false));
    expect(managerRuleOf(only('main-reply-each', ''), 'k9', false)).toBe('');
    expect(reportRuleOf(only('task-report-flow', '報告 {合言葉}'), 'k9', true)).toBe('\n\n報告 k9');
    expect(reportRuleOf(only('task-report-flow', '報告'), 'k9')).toBe(reportRule('k9'));
  });
  test('書き方が変わったかどうかは、任せ方と文の両方で決まる', () => {
    expect(managerKind(first, true)).not.toBe(managerKind(first, false));
    expect(managerKind(only('main-reply-lead', 'x'), true)).not.toBe(managerKind(first, true));
    expect(managerKind(only('main-reply-lead', 'x'), false)).toBe(managerKind(first, false));
    const same = SAME_REPLY;
    expect(managerKind(same, true)).not.toBe(managerKind(same, false));
    expect(managerKind(same, true)).toContain('lead');
    expect(managerKind(same, false)).toContain('each');
  });
  test('続いている会話には、取り消すことと、代わりの文を伝える', () => {
    expect(mainFixedChange('新しい決まり')).toMatch(
      /取り消します。代わりに、次に従ってください。\n\n新しい決まり$/,
    );
    expect(mainFixedChange('')).toMatch(/代わりの文はありません。$/);
  });
});

describe('入れ替える言葉', () => {
  prop.prop([word, word])('値を入れる。入れた値の中は、もう入れ替えない', (a, b) => {
    fc.pre(!/[{}\n]/.test(a) && a.trim() !== '');
    expect(render('前{い}後{ろ}', { い: a, ろ: b })).toBe(`前${a}後${b}`);
    expect(render('{い}', { い: '{ろ}', ろ: b })).toBe('{ろ}');
  });
  prop.prop([fc.string({ unit: 'grapheme', maxLength: 80 })])(
    '知らない言葉と、ふつうの文は、そのまま残る',
    (text) => {
      expect(render(text, {})).toBe(text);
      expect(render(text, { ほかの言葉: 'x' })).toBe(text.replaceAll('{ほかの言葉}', 'x'));
    },
  );
  test('JSONの波かっこには触れない', () => {
    const json = '{ "v": 1, "key": "{合言葉}", "list": [{ "a": {} }] }';
    expect(render(json, { 合言葉: 'k' })).toBe('{ "v": 1, "key": "k", "list": [{ "a": {} }] }');
    expect(render('{constructor} {toString}', {})).toBe('{constructor} {toString}');
  });
  test('空の値を入れて何も残らない行は、行ごとなくす。文の残る行と、初めから空の行は残す', () => {
    expect(render('a\n{x}\n\n- {x}\n  {x}  \nb', { x: '' })).toBe('a\n\n- \nb');
    expect(render('a\n{x}\nb', { x: 'c' })).toBe('a\nc\nb');
    expect(render('{x}{y}', { x: '', y: 'z' })).toBe('z');
  });
  test('読み取りに頼る言葉がなくなったら、分かる', () => {
    expect(missing('main-reply-lead', '自由に書く。')).toEqual([
      '{合言葉}',
      '```manager',
      '"actions"',
    ]);
    expect(missing('task-report', '```report {合言葉}')).toEqual(['"status"']);
    expect(missing('main-role', '')).toEqual([]);
    expect(missing('main-reply-each', '')).toEqual(['{合言葉}', '```manager', '"actions"']);
    expect(missing('task-report-flow', '')).toEqual([
      '{合言葉}',
      '```report',
      '"status"',
      '"plan"',
    ]);
  });
  test('ツールにできないことの項目は、一覧に出さない', () => {
    expect(fixedFor('task', TOOLS.kiro.can)).toContain('task-flow');
    const claude = fixedFor('task', TOOLS.claude.can);
    expect(claude).not.toContain('task-flow');
    expect(claude).not.toContain('task-goal');
    expect(claude).not.toContain('task-report-flow');
    expect(claude).toContain('task-report');
    expect(fixedFor('main', TOOLS.claude.can)).toEqual(fixedFor('main', TOOLS.kiro.can));
    expect([...fixedFor('main', TOOLS.kiro.can), ...fixedFor('task', TOOLS.kiro.can)]).toEqual([
      ...FIXED_IDS,
    ]);
    expect(isFixedId('task-report')).toBe(true);
    expect(isFixedId('toString')).toBe(false);
    expect(isFixedId(1)).toBe(false);
    expect(holeAbout('toString')).toBe('');
  });
  test('どの項目にも、名前、送信する場面、変えた時に起こることがあり、名前は相手ごとに重ならない', () => {
    for (const id of FIXED_IDS) {
      const { name, when, risk } = FIXED[id];
      for (const text of [name, when, risk]) expect(text.length).toBeGreaterThan(4);
      expect(when).toMatch(/送信します。$/);
      expect(risk).toMatch(/。$/);
    }
    for (const kind of ['main', 'task'] as const) {
      const names = FIXED_IDS.filter((id) => FIXED[id].kind === kind).map((id) => FIXED[id].name);
      expect(new Set(names).size).toBe(names.length);
    }
    // 読み取りに頼る項目と、制限に関わる項目は、何が起こるかをはっきり書く
    for (const id of FIXED_IDS.filter((i) => FIXED[i].needs.length > 0))
      expect(FIXED[id].risk).toContain('読み取れなくなり');
    for (const id of FIXED_IDS.filter((i) => i.includes('-rules-')))
      expect(FIXED[id].risk).toContain('制限は、文を変えてもゆるみません');
  });
  test('初めの内容の一覧は、項目と1つずつ対応する', () => {
    expect(Object.keys(FIXED_FIRST).toSorted()).toEqual([...FIXED_IDS].toSorted());
  });
});

describe('書き換えの相談の案', () => {
  test('枠や波かっこの入った案を、そのまま読む', () => {
    const plan = first('task-report');
    expect(plan).toContain('```report');
    expect(readFixedAdvice(wrap(plan), 'k')).toEqual({ ok: true, body: '考え方です。', plan });
  });
  test('前後の空白と、改行の形をそろえる', () => {
    expect(readFixedAdvice('<<<案 k \r\n\r\n a\r\nb \r\n案>>> k\t', 'k')).toEqual({
      ok: true,
      body: '',
      plan: 'a\nb',
    });
  });
  test('例を写した後に書き直した時は、最後のものを使う', () => {
    const text = `${fixedAdviceRule.full('k')}\n\n${wrap('本物')}`;
    expect(readFixedAdvice(text, 'k')).toMatchObject({ ok: true, plan: '本物' });
  });
  test('案を出さない時は、返事だけを読む', () => {
    expect(readFixedAdvice('どこを変えますか？\n\n案なし k', 'k')).toEqual({
      ok: true,
      body: 'どこを変えますか？',
      plan: null,
    });
  });
  test.each([
    ['はさむ行がない', '案です。\n本文', '枠がない'],
    ['合言葉が違う', wrap('本文', 'ほか'), '枠がない'],
    ['終わりの行がない', '<<<案 k\n本文', '枠がない'],
    ['行の途中にある', '説明 <<<案 k\n本文\n案>>> k', '枠がない'],
    ['案なしの合言葉が違う', '案なし ほか', '枠がない'],
    ['案が空', wrap('  '), '案が空'],
    ['案が長すぎる', wrap('長'.repeat(FIXED_MAX + 1)), '案が長すぎる'],
    ['文字化け', wrap('本\uFFFD文'), '文字化けしている'],
  ])('%s時は、読み取らない', (_, text, why) => {
    expect(readFixedAdvice(text, 'k')).toMatchObject({ ok: false, why });
  });
  test('ちょうど上限の長さの案は、読む', () => {
    expect(readFixedAdvice(wrap('長'.repeat(FIXED_MAX)), 'k')).toMatchObject({ ok: true });
  });
  prop.prop([fc.stringMatching(/^[\w.*+?^${}()|[\]\\-]{1,12}$/)])(
    '合言葉に記号があっても、その合言葉の行だけを読む',
    (key) => {
      expect(readFixedAdvice(wrap('本文', key), key)).toMatchObject({ ok: true, plan: '本文' });
      expect(readFixedAdvice(wrap('本文', `${key}x`), key)).toMatchObject({ ok: false });
    },
  );
  test('相談には、項目のこと、初めの内容、今の内容、前の案、これまでの話を渡す', () => {
    const talk = [
      { who: 'me' as const, text: '短くしたい' },
      { who: 'kiro' as const, text: '案を作りました。' },
      { who: 'me' as const, text: 'もっと' },
    ];
    const asked = fixedAdvicePrompt('task-report', 'Kiro', '初め', '今', talk, '前の案');
    for (const part of [
      '報告の書き方（作業のセッションに送信）',
      FIXED['task-report'].risk,
      '「{合言葉}」、「```report」、「"status"」',
      '- {合言葉}: ',
      '初めの内容:\n----\n初め\n----',
      '今の内容（利用者が書き換えたもの）:\n----\n今\n----',
      '前に出した案（利用者は、まだ使っていません。続きの相談では、これを直します）:\n----\n前の案\n----',
      '利用者: 短くしたい\n\nあなた: 案を作りました。\n\n利用者: もっと',
      'Kiroに、依頼と一緒に指示を送信し',
    ])
      expect(asked).toContain(part);
    const same = fixedAdvicePrompt(
      'main-role',
      'Claude Code',
      '初め',
      '初め',
      talk.slice(0, 1),
      null,
    );
    expect(same).toContain('今の内容は、初めの内容と同じです。');
    expect(same).toContain('役割の説明（メインセッションに送信）');
    expect(same).not.toContain('前に出した案');
    expect(same).toContain('アプリが返答の読み取りに頼る言葉: なし');
    expect(same).toContain('アプリが入れ替える言葉:\n- なし');
    expect(fixedAdvicePrompt('main-role', 'Kiro', '初め', '', [], null)).toContain(
      '----\n（空。この部分は送信しません）\n----',
    );
  });
});
