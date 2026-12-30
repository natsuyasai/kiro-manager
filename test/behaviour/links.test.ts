// ふるまいの定義とテストが、食い違わないことを確かめる。
// シナリオにテストがない、テストの相手のシナリオがない、手順の動かし方がない、使っていない動かし方がある、のどれでも失敗する。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { appSteps } from './app.steps.ts';
import { featureFiles, FEATURES, isKind, KINDS, readFeature, readFeatures } from './features.ts';
import { matchStep } from './steps.ts';
import type { Scenario } from './steps.ts';
import { updateSteps } from './update.steps.ts';

const all = readFeatures();
const SCREENS = path.join(import.meta.dirname, 'screens');
const read = (file: string): string => fs.readFileSync(path.join(SCREENS, file), 'utf8');

/** 手順の動かし方の名前。ブラウザーで動くファイルなので、読み込まずに文から拾う */
const screenKeys = [
  ['screen.steps.tsx', 'export const screenSteps'],
  ['terminal.steps.tsx', 'export const terminalSteps'],
].flatMap(([file = '', start = '']) =>
  [...(read(file).split(start)[1] ?? '').matchAll(/^ {2}(?:'(.+?)'|([^\s'/(]+)):/gm)].map(
    (m) => m[1] ?? m[2] ?? '',
  ),
);

const linked = fs
  .readdirSync(SCREENS)
  .filter((f) => f.endsWith('.stories.tsx'))
  .flatMap((f) => [...read(f).matchAll(/scenario\(\s*'(.+?)',\s*'(.+?)',?\s*\)/g)])
  .map((m) => `${m[1]}: ${m[2]}`);

const label = (s: Scenario): string => `${s.feature}: ${s.name}`;

function unused(scenarios: readonly Scenario[], keys: readonly string[]): string[] {
  const used = new Set(
    scenarios.flatMap((s) => s.steps.map((step) => matchStep(step.text, keys).key)),
  );
  return keys.filter((k) => !used.has(k));
}

describe('ふるまいの定義とテストの対応', () => {
  test('どのシナリオも、動かす相手が1つに決まっていて、名前が重ならない', () => {
    expect(all.length).toBeGreaterThan(50);
    for (const s of all) {
      expect(
        KINDS.filter((k) => isKind(s, k)),
        label(s),
      ).toHaveLength(1);
      expect(s.steps.length, label(s)).toBeGreaterThan(1);
    }
    const names = all.map(label);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });

  test('ファイルの名前は、機能の名前と同じ', () => {
    for (const f of featureFiles()) {
      const [first] = readFeature(fs.readFileSync(path.join(FEATURES, f), 'utf8'), f);
      expect(`${first?.feature}.feature`).toBe(f);
    }
  });

  test('画面のシナリオと、画面のテストは、1つずつ対応する', () => {
    const wanted = all.filter((s) => isKind(s, '@画面')).map(label);
    expect(linked.toSorted()).toEqual(wanted.toSorted());
  });

  test('アプリのシナリオの手順は、すべて動かせて、余りがない', () => {
    const app = all.filter((s) => isKind(s, '@アプリ'));
    expect(unused(app, Object.keys(appSteps))).toEqual([]);
  });

  test('更新のシナリオの手順は、すべて動かせて、余りがない', () => {
    const update = all.filter((s) => isKind(s, '@更新'));
    expect(unused(update, Object.keys(updateSteps))).toEqual([]);
  });

  test('画面のシナリオの手順は、すべて動かせて、余りがない', () => {
    const screens = all.filter((s) => isKind(s, '@画面'));
    expect(unused(screens, screenKeys)).toEqual([]);
  });
});

describe('手順の探し方', () => {
  test('「{}」の部分を取り出し、合うものが1つでなければ断る', () => {
    expect(matchStep('「A（1）」を押す', ['「{}」を押す', '押す'])).toEqual({
      key: '「{}」を押す',
      args: ['A（1）'],
    });
    expect(() => matchStep('押さない', ['「{}」を押す'])).toThrow('動かし方のない手順');
    expect(() => matchStep('「A」を押す', ['「{}」を押す', '{}を押す'])).toThrow('決まりません');
  });
});
