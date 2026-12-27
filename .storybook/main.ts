import type { StorybookConfig } from '@storybook/react-vite';
import { features } from '../test/behaviour/plugin.ts';

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../test/behaviour/screens/*.stories.tsx', '../src/ui/**/*.stories.tsx'],
  addons: ['@storybook/addon-a11y', '@storybook/addon-vitest'],
  viteFinal: (vite) => ({ ...vite, plugins: [...(vite.plugins ?? []), features()] }),
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
};

export default config;
