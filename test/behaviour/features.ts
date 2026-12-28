// features/ のふるまいの定義を読む。文法は、公式の読み取り器に任せる。
import fs from 'node:fs';
import path from 'node:path';
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin';
import { IdGenerator } from '@cucumber/messages';
import type { Scenario } from './steps.ts';

export const FEATURES = path.resolve(import.meta.dirname, '..', '..', 'features');
/** 画面: Storybookで動かす / アプリ: 起動したアプリで動かす / 更新: 練習用のリポジトリで update.cmd を動かす */
export const KINDS = ['@画面', '@アプリ', '@更新'] as const;
export type Kind = (typeof KINDS)[number];

export const isKind = (s: Scenario, kind: Kind): boolean => s.tags.includes(kind);

export function readFeature(source: string, file: string): Scenario[] {
  const newId = IdGenerator.incrementing();
  const parser = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher());
  const document = parser.parse(source);
  const feature = document.feature?.name ?? '';
  return compile(document, file, newId).map((p) => ({
    feature,
    name: p.name,
    tags: p.tags.map((t) => t.name),
    steps: p.steps.map((s) => ({ text: s.text })),
  }));
}

export const featureFiles = (): string[] =>
  fs
    .readdirSync(FEATURES)
    .filter((f) => f.endsWith('.feature'))
    .toSorted();

export const readFeatures = (): Scenario[] =>
  featureFiles().flatMap((f) => readFeature(fs.readFileSync(path.join(FEATURES, f), 'utf8'), f));
