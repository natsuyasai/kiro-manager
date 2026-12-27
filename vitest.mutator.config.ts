import { defineConfig } from 'vitest/config';

/** mutatorが、わざと変えたコードごとに動かすテスト。ブラウザーの要らないものだけにする */
export default defineConfig({
  test: { environment: 'node', include: ['test/unit/**/*.test.ts'] },
});
