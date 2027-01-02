import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { chooseOption, failureOf } from '../../src/server/agents/kiro/acp.ts';
import { Bad, Fail, found, must, reasonOf } from '../../src/server/common/errors.ts';
import { parseNumstat } from '../../src/server/changes/git.ts';
import { dig } from '../../src/server/common/json.ts';
import { countMcp, runningMcp } from '../../src/server/agents/kiro/mcp.ts';
import { descendants, parsePs, parseWinProcs, same } from '../../src/server/common/proc.ts';
import type { Proc } from '../../src/server/common/proc.ts';
import { past, pastOf, recent } from '../../src/server/overview.ts';
import { joined } from '../../src/ui/chat/past.ts';
import { Store, unsaved } from '../../src/server/common/store.ts';
import { cut, decodeOutput, LineReader, shorten, Tail } from '../../src/server/common/text.ts';
import { parseDiff } from '../../src/shared/diff.ts';
import { splitPaths } from '../../src/shared/prose.ts';
import type { Message } from '../../src/shared/types.ts';
import { text, words } from './arbitraries.ts';

describe('文字', () => {
  prop.prop([
    fc.array(text.map((s) => s.replaceAll('\n', ' ').trim()).filter((s) => s !== '')),
    fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1 }),
  ])('どこで切れて届いても、同じ行に戻る', (lines, sizes) => {
    const all = Buffer.from(lines.map((l) => `${l}\n`).join(''));
    const reader = new LineReader();
    const got: string[] = [];
    for (let at = 0, i = 0; at < all.length; i++) {
      const size = sizes[i % sizes.length] ?? 1;
      got.push(...reader.push(all.subarray(at, at + size)));
      at += size;
    }
    expect(got).toEqual(lines);
  });
  test('空の行は飛ばし、終わっていない行は待つ', () => {
    const reader = new LineReader();
    expect(reader.push(Buffer.from('\r\n  a \r\n\nb'))).toEqual(['a']);
    expect(reader.push(Buffer.from('c\n'))).toEqual(['bc']);
  });
  prop.prop([words])('UTF-8の出力は、そのまま読む', (s) => {
    expect(decodeOutput(Buffer.from(s))).toBe(s);
  });
  test('Shift_JISの出力と、色の指定', () => {
    expect(decodeOutput(Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]))).toBe('テスト');
    expect(decodeOutput(Buffer.from('\u001B[31m赤\u001B[0m'))).toBe('赤');
  });
  test('長い文を切ったら、そう書く', () => {
    expect(cut('あいう', 3)).toBe('あいう');
    expect(cut('あいう', 2)).toBe('あい\n（長いため1文字を省略）');
  });
});

const p = (pid: number, ppid: number, start = String(pid)): Proc => ({
  pid,
  ppid,
  start,
  name: 'x',
});

describe('プロセスの一覧', () => {
  test('子孫だけを、親を先に並べる', () => {
    const all = [p(4, 3), p(3, 2), p(2, 1), p(9, 1), p(5, 2)];
    expect(descendants(all, 2, false).map((x) => x.pid)).toEqual([3, 5, 4]);
    expect(descendants(all, 7, false)).toEqual([]);
  });
  test('親より古い子は、番号の使い回しとみなす', () => {
    const all = [p(2, 1, '100'), p(3, 2, '99'), p(4, 2, '100'), p(5, 2, '101')];
    expect(descendants(all, 2, true).map((x) => x.pid)).toEqual([4, 5]);
  });
  prop.prop([fc.array(fc.tuple(fc.nat(9), fc.nat(9)), { maxLength: 12 }), fc.nat(9)])(
    '輪になっていても終わり、自分は入らない',
    (pairs, root) => {
      const all = [...new Map(pairs.map(([a, b]) => [a, p(a, b)])).values()];
      const got = descendants(all, root, false);
      expect(got.some((x) => x.pid === root)).toBe(false);
      expect(new Set(got).size).toBe(got.length);
    },
  );
  test('番号、開始時刻、名前がそろえば同じもの', () => {
    expect(same(p(1, 0), p(1, 5))).toBe(true);
    expect(same(p(1, 0), p(1, 0, 'x'))).toBe(false);
    expect(same(p(1, 0), p(2, 0, '1'))).toBe(false);
    expect(same(p(1, 0), { ...p(1, 0), name: 'y' })).toBe(false);
  });
  test('Windowsの一覧。1件だけだと配列にならない', () => {
    const one = '{"i":10,"p":1,"n":"kiro-cli.exe","s":"133800000000000001"}';
    const proc = { pid: 10, ppid: 1, start: '133800000000000001', name: 'kiro-cli.exe' };
    expect(parseWinProcs(one)).toEqual([proc]);
    expect(parseWinProcs(`[${one},{"i":null}]`)).toEqual([proc]);
    expect(parseWinProcs('')).toEqual([]);
  });
  test('psの一覧。終わりかけのものは除く', () => {
    const at = 'Sun Dec 27 08:00:00 2026';
    const list = `  1     0 Ss   ${at} init\n 12     1 Z    ${at} dead\n 13     1 S    ${at} my app\n\n`;
    expect(parsePs(list)).toEqual([
      { pid: 1, ppid: 0, start: at, name: 'init' },
      { pid: 13, ppid: 1, start: at, name: 'my app' },
    ]);
  });
});

describe('MCP', () => {
  test.each([
    ['', 0],
    ['\uFEFF{}', 0],
    ['{"mcpServers":{"a":{},"b":{"disabled":true}}}', 1],
    ['// メモ\n{', -1],
    ['[]', -1],
    [' \n', 0],
    ['{"mcpServers":{"a":{"disabled":false},"b":{}}}', 2],
  ])('%j の有効な登録は %i', (body, n) => {
    expect(countMcp(body)).toBe(n);
  });
  test('動いているサーバーを見つける', () => {
    expect(runningMcp('_kiro/mcp/server_initialized', { serverName: 'a' })).toEqual(['a']);
    expect(runningMcp('_kiro/mcp/server_initialized', {})).toEqual(['名前なし']);
    const servers = [
      { name: 'a', status: 'connected' },
      { serverName: 'b', state: 'Running' },
      { status: 'ready' },
      { name: 'c', status: 'disabled' },
      { name: 'd', status: 'not running' },
      { name: 'e' },
    ];
    expect(runningMcp('_kiro/mcp/status', { servers })).toEqual(['a', 'b', '2']);
    expect(
      runningMcp('_kiro/commands/available', { mcpServers: { x: 'starting', y: 'off', z: 3 } }),
    ).toEqual(['x']);
    expect(runningMcp('_kiro/mcp/status', { status: { servers } })).toEqual(['a', 'b', '2']);
    expect(runningMcp('_kiro/mcp/status', {})).toEqual([]);
    expect(runningMcp('session/update', { servers })).toEqual([]);
    expect(runningMcp('_kiro/MCP/status', { servers: { a: 'ready' } })).toEqual(['a']);
  });
});

describe('Kiroとのやり取り', () => {
  const options = [
    { optionId: 'always', kind: 'allow_always' },
    { optionId: 'yes', kind: 'allow_once' },
    { optionId: 'no', kind: 'reject_once' },
  ];
  test('「今回だけ」だけを選ぶ', () => {
    expect(chooseOption(options, true)).toEqual({ outcome: 'selected', optionId: 'yes' });
    expect(chooseOption(options, false)).toEqual({ outcome: 'selected', optionId: 'no' });
    expect(chooseOption(options.slice(0, 1), true)).toEqual({ outcome: 'cancelled' });
    const never = [{ optionId: 'n', kind: 'reject_always' }];
    expect(chooseOption(never, false)).toEqual({ outcome: 'selected', optionId: 'n' });
    expect(chooseOption(never, true)).toEqual({ outcome: 'cancelled' });
    expect(chooseOption(undefined, false)).toEqual({ outcome: 'cancelled' });
  });
  prop.prop([fc.array(fc.record({ optionId: fc.string(), kind: fc.string() })), fc.boolean()])(
    '許可していないのに、許可の選択肢を選ぶことはない',
    (extra, yes) => {
      const all = [...extra, ...options];
      const picked = dig(chooseOption(all, yes), 'optionId');
      const kinds = all.filter((o) => o.optionId === picked).map((o) => o.kind);
      expect(kinds.some((k) => (yes ? k === 'allow_once' : k.startsWith('reject')))).toBe(true);
    },
  );
  test.each([
    ['Credit limit reached', 'Kiroの利用上限に達した'],
    ['Please log in', 'Kiro CLIへのサインインが必要'],
    ['Blocked by administrator', '管理者のルールで拒否された'],
    ['なにか', 'Kiroがエラーを返した'],
    ['Error while logging the request', 'Kiroがエラーを返した'],
    ['Unknown author of the commit', 'Kiroがエラーを返した'],
    ['Context limit reached for this conversation', 'Kiroがエラーを返した'],
    ['Input exceeds the context length limit', 'Kiroがエラーを返した'],
    ['Monthly limit reached. Log in to your account to upgrade.', 'Kiroの利用上限に達した'],
    ['Request was throttled', 'Kiroの利用上限に達した'],
    ['Unauthorized', 'Kiro CLIへのサインインが必要'],
    ['login_required', 'Kiro CLIへのサインインが必要'],
  ])('エラー %s は「%s」', (message, kind) => {
    expect(failureOf({ message }).kind).toBe(kind);
    expect(failureOf({ message: 'x', data: { why: message } }).kind).toBe(kind);
  });
});

describe('誤りの文', () => {
  test('画面に出す理由', () => {
    expect(reasonOf(new Fail('止まった'))).toBe('止まった');
    expect(reasonOf(new Fail('止まった', 'code=1'))).toBe('止まった（code=1）');
    expect(reasonOf(new Bad('できません。'))).toBe('できません。');
    expect(reasonOf(new Error('x'))).toBe('このアプリの内部でエラーが起きました（x）');
    const frame = 'このアプリの内部でエラーが起きました（）'.length;
    expect(reasonOf(new Error('あ'.repeat(400)))).toHaveLength(300 + frame);
    expect([new Fail('a').name, new Bad('a').name]).toEqual(['Fail', 'Bad']);
    expect(reasonOf('x')).toBe('このアプリの内部でエラーが起きました（x）');
  });
  test('条件と、あるはずの値', () => {
    expect(() => must(false, 'だめ', 'name')).toThrow(expect.objectContaining({ field: 'name' }));
    expect(() => must(true, 'だめ')).not.toThrow();
    expect(() => found(null, 'ない')).toThrow('ない');
    expect(() => found(undefined, 'ない')).toThrow(Bad);
    expect(found(0, 'ない')).toBe(0);
  });
});

test('Gitの変更の数。タブの入った名前と、文字でないファイル', () => {
  const list = parseNumstat('1\t2\ta.txt\0-\t-\t画像.png\0\x33\t0\ta\tb\0');
  expect(list.map(({ file, add, del }) => [file, add, del])).toEqual([
    ['a.txt', 1, 2],
    ['画像.png', null, null],
    ['a\tb', 3, 0],
  ]);
});

const m = (id: number, who: string, to: string): Message => ({
  id: `m${id}`,
  project: 'j1',
  who,
  to,
  text: '',
  bad: '',
  at: '',
});

describe('長いもの', () => {
  test('長い出力は終わりを残し、文字の途中で切れても読める', () => {
    const tail = new Tail(20);
    const all = Buffer.from(`${'あ'.repeat(30)}\n合格 12\n不合格 1\n`);
    for (let i = 0; i < all.length; i += 7) tail.push(all.subarray(i, i + 7));
    expect(tail.text()).toMatch(/不合格 1\n$/);
    expect(tail.text()).not.toMatch(/[^合不格\d\s]/);
  });
  test('長い差分は行の切れ目で止め、残りの行数を書く', () => {
    const lines = ['+aaa', '+bbb', '+ccc', '+ddd'];
    expect(shorten(lines.join('\n'), 100)).toBe(lines.join('\n'));
    const short = shorten(`${lines.join('\n')}\n`, 10).split('\n');
    expect(short).toEqual(['+aaa', '+bbb', expect.stringContaining('残りの2行')]);
    // 切ったことは、変わった行ではなく、注意として出る
    expect(parseDiff(short.join('\n')).map((l) => l.kind)).toEqual(['add', 'add', 'note']);
  });
  test('作業が多く話しても、会話は減らない。減らした時は数が分かる', () => {
    const talk = [m(1, 'user', 'main'), m(2, 'main', 'user')];
    const work = Array.from({ length: 9 }, (_, i) => m(i + 10, 't1', 'manager'));
    const got = recent([...talk, ...work], 3);
    expect(got.msgs.map((x) => x.id)).toEqual(['m1', 'm2', 'm16', 'm17', 'm18']);
    expect(got.older).toBe(0);
    expect(recent([...talk, m(3, 'user', 'main'), ...work], 2).older).toBe(1);
  });
  test('渡さなかった発言が、どの作業と依頼のものかが分かる', () => {
    const talk = [
      { ...m(1, 'user', 'main'), job: 'k1', files: [{ id: 'f1', name: 'a.txt', size: 1 }] },
      { ...m(2, 'main', 'user'), job: 'k1' },
      { ...m(3, 'user', 'main'), job: 'k2' },
    ];
    const work = [m(10, 't1', 'manager'), m(11, 't1:s1', 'manager'), m(12, 'lead', 't2')];
    const all = [...talk, ...work, m(13, 't3', 'manager')];
    expect(recent(all, 9).cut).toEqual({ tasks: [], jobs: [], files: false });
    const { cut } = recent(all, 1);
    expect(cut.jobs).toEqual(['k1']);
    expect(cut.files).toBe(true);
    expect(cut.tasks).toEqual(expect.arrayContaining(['t1', 't2']));
    expect(cut.tasks).not.toContain('t3');
  });
  test('1つの作業や依頼の古い発言だけを、続きから読める。重なりも、抜けもない', () => {
    const all = Array.from({ length: 9 }, (_, i) =>
      i % 3 === 0
        ? m(i, 't1', 'manager')
        : i % 3 === 1
          ? m(i, 'lead', 't1')
          : m(i, 't2', 'manager'),
    );
    const mine = all.filter((x) => x.who === 't1' || x.to === 't1');
    const a = pastOf(all, { task: 't1' }, '', 4);
    const b = pastOf(all, { task: 't1' }, a.msgs[0]?.id ?? '', 4);
    expect([a.older, b.older]).toEqual([2, 0]);
    expect([...b.msgs, ...a.msgs]).toEqual(mine);
    expect(pastOf(all, { task: 't1' }, 'ない', 4)).toEqual({ msgs: [], older: 0 });
    const talk = [
      { ...m(20, 'user', 'main'), job: 'k1' },
      { ...m(21, 'main', 'user'), job: 'k2' },
    ];
    expect(pastOf([...all, ...talk], { job: 'k1' }, '').msgs).toEqual([talk[0]]);
    // 段の発言は、その作業のもの。名前の初めが同じだけの作業は、混ぜない
    const steps = [m(30, 't1:s1', 'manager'), m(31, 't11', 'manager')];
    expect(pastOf(steps, { task: 't1' }, '').msgs).toEqual([steps[0]]);
  });
  test('前に渡した分より古い会話を、続きから読める。重なりも、抜けもない', () => {
    const talk = Array.from({ length: 7 }, (_, i) => m(i, i % 2 === 0 ? 'user' : 'main', 'main'));
    const now = recent(talk, 3);
    const a = past(talk, now.msgs[0]?.id ?? '', 3);
    const b = past(talk, a.msgs[0]?.id ?? '', 3);
    expect([now.older, a.older, b.older]).toEqual([4, 1, 0]);
    expect(joined(b.msgs, joined(a.msgs, now.msgs))).toEqual(talk);
    expect(past(talk, 'ない', 3)).toEqual({ msgs: [], older: 0 });
  });
});

test('差分の「改行なし」は、日本語で書く', () => {
  const lines = parseDiff('@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n');
  expect(lines.at(-1)).toMatchObject({ kind: 'note', text: 'ファイルの終わりに改行がありません' });
});

test.each([
  ['場所は C:\\work\\api です', ['C:\\work\\api']],
  ['場所は/home/me/apiです。', ['/home/me/apiです']],
  ['https://example.com/a/b を読む', []],
  ['入力/出力、A/B、12/27、and/or', []],
])('「%s」の中の場所', (line, want) => {
  expect(splitPaths(line).filter((_, i) => i % 2 === 1)).toEqual(want);
  expect(splitPaths(line).join('')).toBe(line);
});

const msg = (id: string, project: string): Message => ({
  id,
  project,
  who: 'user',
  to: 'main',
  text: '',
  bad: '',
  at: '',
});

describe('台帳', () => {
  test('プロジェクトの記録だけを消し、その後に遅れて届いた記録は受け付けない', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kml-')), 'l.sqlite');
    const s = new Store(file);
    for (const [id, project] of [
      ['m1', 'j1'],
      ['m2', 'j2'],
      ['m3', 'j1'],
    ] as const)
      s.put('msg', msg(id, project));
    s.refuse('j1');
    s.forget('j1', () => false);
    s.put('msg', msg('m4', 'j1'));
    s.put('msg', msg('m5', 'j2'));
    expect(s.all('msg').map((m) => m.id)).toEqual(['m2', 'm5']);
    s.close();
    const again = new Store(file);
    expect(again.all('msg').map((m) => m.id)).toEqual(['m2', 'm5']);
    again.close();
  });

  test('記録できない理由を、日本語で伝える', () => {
    const s = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kml-')), 'l.sqlite'));
    s.close();
    // 閉じた後は、書けない
    const p = { id: 'p', pid: 1, ppid: 0, start: '1', name: 'x' };
    expect(() => s.put('proc', p)).toThrow(/^記録を保存できません/);
    expect(s.get('proc', 'p')).toBeUndefined();
    expect(unsaved('database or disk is full')).toMatch(/^ディスクの空き容量が足りない/);
  });
  test('閉じて開き直しても残り、番号は使い直さない', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kml-')), 'a', 'l.sqlite');
    const s = new Store(file);
    const settings = {
      id: 'settings',
      max: 3,
      hooks: true,
      backs: false,
      code: false,
      wtRoot: 'w',
      root: 'r',
      sendKey: 'enter',
      theme: 'system',
      pane: 420,
      tree: true,
      pick: { model: 'auto', effort: 'medium' },
    } as const;
    s.put('kv', settings);
    s.put('proc', { id: 'p', pid: 1, ppid: 0, start: '1', name: '日本' });
    s.put('proc', { id: 'q', pid: 2, ppid: 0, start: '1', name: 'q' });
    s.del('proc', 'q');
    expect([s.next('task'), s.next('task'), s.next('area')]).toEqual([1, 2, 1]);
    s.close();
    const t = new Store(file);
    expect(t.get('kv', 'settings')).toEqual(settings);
    expect(t.all('proc').map((p) => p.name)).toEqual(['日本']);
    expect(t.all('proc', (p) => p.pid === 9)).toEqual([]);
    expect(t.next('task')).toBe(3);
    // 2つ目は開けない
    expect(() => new Store(file)).toThrow(/locked/);
    t.close();
  });
});
