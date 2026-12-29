import { describe, expect, test } from 'vitest';
import type { Notice } from '../../src/shared/notices.ts';
import { EVERY } from '../../src/ui/browser/notifier.ts';
import type { Notifier } from '../../src/ui/browser/notifier.ts';
import { FakeBrowser } from '../support/browser.ts';
import type { FakeWindow } from '../support/browser.ts';

const notice = (key: string, project = 'j1'): Notice => ({
  key,
  project,
  projectName: '店',
  task: null,
  title: '許可待ち',
  name: '',
  waits: true,
});

/** 許可があり、オンにしてある画面を、いくつか開く */
function open(count: number): { b: FakeBrowser; all: { w: FakeWindow; n: Notifier }[] } {
  const b = new FakeBrowser();
  b.permission = 'granted';
  b.stored.set('kiro-manager-notify', 'on');
  const all = Array.from({ length: count }, () => {
    const w = b.window();
    w.front = false;
    return { w, n: w.notifier() };
  });
  return { b, all };
}

describe('デスクトップ通知', () => {
  test('許可があっても、利用者がオンにするまでは届かない', async () => {
    const b = new FakeBrowser();
    b.permission = 'granted';
    const n = b.window().notifier();
    expect(n.now()).toEqual({ permission: 'granted', on: false, names: false });
    await n.announce([notice('k1')]);
    expect(b.arrived).toEqual([]);
  });

  test('断られたら、オンにならない', async () => {
    const b = new FakeBrowser();
    b.answer = 'denied';
    const n = b.window().notifier();
    await n.turnOn();
    expect(n.now()).toMatchObject({ permission: 'denied', on: false });
    expect(b.arrived).toEqual([]);
  });

  test('いくつの画面が同時に知らせても、1回だけ届く', async () => {
    const { b, all } = open(5);
    await Promise.all(all.map(async ({ n }) => await n.announce([notice('k1')])));
    expect(b.arrived.map((s) => s.tag)).toEqual(['k1']);
    // 後から開いた画面も、同じものは知らせない
    await b
      .window()
      .notifier()
      .announce([notice('k1'), notice('k2')]);
    expect(b.arrived.map((s) => s.tag)).toEqual(['k1', 'k2']);
  });

  test('どこかの画面で見ているプロジェクトは、ほかの画面も知らせない', async () => {
    const { b, all } = open(2);
    const [seeing, behind] = all;
    seeing?.w.move(true);
    seeing?.n.showing('j1');
    await behind?.n.announce([notice('k1'), notice('k2', 'j2')]);
    expect(b.arrived.map((s) => s.tag)).toEqual(['k2']);
    seeing?.n.showing(EVERY);
    await behind?.n.announce([notice('k3', 'j2')]);
    expect(b.arrived).toHaveLength(1);
    // 後ろに回ったら、もう見ていない
    seeing?.w.move(false);
    await behind?.n.announce([notice('k4')]);
    expect(b.arrived.map((s) => s.tag)).toEqual(['k2', 'k4']);
  });

  test('オンの間だけ、ブラウザーに眠らされないための名前を持つ', () => {
    const { b, all } = open(1);
    const awake = (): number => b.holds.filter((h) => h.endsWith('awake')).length;
    expect(awake()).toBe(1);
    all[0]?.n.turnOff();
    expect(awake()).toBe(0);
  });

  test('ほかの画面でオフにしたら、この画面からも届かない', async () => {
    const { b, all } = open(2);
    all[0]?.n.turnOff();
    await all[1]?.n.announce([notice('k1')]);
    expect(b.arrived).toEqual([]);
  });

  test('ブラウザーの設定で許可が変わると、画面に伝わる', () => {
    const { b, all } = open(1);
    let told = 0;
    const stop = all[0]?.n.subscribe(() => told++);
    b.permission = 'denied';
    all[0]?.w.move(true);
    expect([told, all[0]?.n.now().on]).toEqual([1, false]);
    all[0]?.w.move(true);
    stop?.();
    b.permission = 'granted';
    all[0]?.w.move(true);
    expect(told).toBe(1);
  });

  test('まとめた通知は、全部に答えるまで残る', async () => {
    const { b, all } = open(1);
    const n = all[0]?.n;
    await n?.announce([notice('k1'), notice('k2')]);
    await n?.announce([{ ...notice('k3'), waits: false }]);
    await n?.tidy(new Set(['k2']));
    expect(b.out).toHaveLength(2);
    await n?.tidy(new Set());
    expect(b.out.map((s) => s.tag)).toEqual(['k3']);
  });

  test('画面が受け取る用意をする前に押された通知は、用意ができた時に1回だけ渡す', () => {
    const { all } = open(1);
    const [first] = all;
    const target = { project: 'j1', task: 't1' };
    first?.w.press({ tag: 'k1', title: '', body: '', keys: [], open: target });
    const got: unknown[] = [];
    const stop = first?.n.onOpen((t) => got.push(t));
    expect(got).toEqual([target]);
    stop?.();
    first?.n.onOpen((t) => got.push(t));
    expect(got).toEqual([target]);
    first?.w.press({ tag: 'k2', title: '', body: '', keys: [], open: null });
    expect(got).toEqual([target, null]);
  });

  test('覚えたことが壊れていても、知らせる', async () => {
    const { b, all } = open(1);
    b.stored.set('kiro-manager-notified', '{');
    await all[0]?.n.announce([notice('k1')]);
    expect(b.arrived).toHaveLength(1);
  });
});
