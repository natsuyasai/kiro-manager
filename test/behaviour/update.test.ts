// features/ の @更新 のシナリオを、1つずつ、練習用のリポジトリで動かす。
import { describe, test } from 'vitest';
import { isKind, readFeatures } from './features.ts';
import { play } from './steps.ts';
import { UpdateWorld } from './update-world.ts';
import { updateSteps } from './update.steps.ts';

const scenarios = readFeatures().filter((s) => isKind(s, '@更新'));

describe.concurrent('新しい版への更新', () => {
  test.each(scenarios.map((s) => [s.name, s] as const))('%s', async (_, scenario) => {
    const world = new UpdateWorld();
    try {
      await play(scenario, updateSteps, world);
    } finally {
      await world.leave();
    }
  });
});
