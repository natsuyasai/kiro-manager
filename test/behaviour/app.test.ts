// features/ の @アプリ のシナリオを、1つずつ、起動したアプリと模擬のKiroで動かす。
import { describe, test } from 'vitest';
import { AppWorld } from './app-world.ts';
import { appSteps } from './app.steps.ts';
import { isKind, readFeatures } from './features.ts';
import { play } from './steps.ts';

const scenarios = readFeatures().filter((s) => isKind(s, '@アプリ'));

for (const [feature, all] of Map.groupBy(scenarios, (s) => s.feature)) {
  describe.concurrent(feature, () => {
    test.each(all.map((s) => [s.name, s] as const))('%s', async (_, scenario) => {
      const world = new AppWorld();
      try {
        await play(scenario, appSteps, world);
        await world.saysNoNumbers();
      } finally {
        await world.close();
        await world.leave();
      }
    });
  });
}
