// ブラウザーで動く画面のテストに、features/ を読んだ結果を渡す。
import path from 'node:path';
import type { Plugin } from 'vite';
import { featureFiles, FEATURES, isKind, readFeatures } from './features.ts';

const ID = 'virtual:features';
const INNER = `\0${ID}`;

export const features = (): Plugin => ({
  name: 'features',
  resolveId: (id) => (id === ID ? INNER : undefined),
  load(id) {
    if (id !== INNER) return undefined;
    for (const f of featureFiles()) this.addWatchFile(path.join(FEATURES, f));
    const screens = readFeatures().filter((s) => isKind(s, '@画面'));
    return `export const scenarios = ${JSON.stringify(screens)};`;
  },
});
