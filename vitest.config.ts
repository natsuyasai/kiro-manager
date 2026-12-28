import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import type { TestProjectConfiguration } from 'vitest/config';

// ブラウザーの場所を指定できる。なければplaywrightが入れたものを使う
const chrome = process.env['KM_CHROME'];
const launch = chrome === undefined ? {} : { launchOptions: { executablePath: chrome } };

// Windowsでは、プロセスの起動とGitに数倍かかる
const SLOW = process.platform === 'win32' ? 3 : 1;

/** 画面の見本を、実際のブラウザーで動かす。明暗で1回ずつ */
const screens = (theme: 'light' | 'dark'): TestProjectConfiguration => ({
  plugins: [storybookTest({ configDir: '.storybook' })],
  test: {
    env: { VITE_KM_THEME: theme },
    name: `screens-${theme}`,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(launch),
      instances: [{ browser: 'chromium' }],
    },
  },
});

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['test/unit/**/*.test.ts', 'test/behaviour/links.test.ts'],
          // ファイルを何千回も書き直す性質のテストは、Windowsでは数倍かかる
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: 'e2e',
          environment: 'node',
          include: ['test/e2e/**/*.test.ts', 'test/behaviour/{app,update}.test.ts'],
          maxConcurrency: 8,
          testTimeout: 90_000 * SLOW,
          hookTimeout: 60_000,
        },
      },
      screens('light'),
      screens('dark'),
    ],
  },
});
