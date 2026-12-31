import type { Decorator, Preview } from '@storybook/react-vite';
import { useEffect } from 'react';
import { MINIMAL_VIEWPORTS } from 'storybook/viewport';
import { dig } from '../src/server/common/json.ts';
import { noteHost } from '../src/ui/common/host.ts';
import '../src/ui/app.css';

// 見本は、動かすOSによらず、Windowsで動いている時の案内にそろえる。ほかのOSの案内は、見本ごとに切り替える
noteHost(true);

// テストでは、同じ見本を明るい画面と暗い画面の両方で動かす
const theme = dig(import.meta.env, 'VITE_KM_THEME') ?? 'light';

const WithTheme: Decorator = (Story, context) => {
  const now = String(context.globals['theme']);
  useEffect(() => {
    document.documentElement.dataset['theme'] = now;
  }, [now]);
  return <Story />;
};

const preview: Preview = {
  parameters: {
    layout: 'fullscreen',
    viewport: {
      options: {
        ...MINIMAL_VIEWPORTS,
        low: { name: '低い窓', styles: { width: '1280px', height: '560px' }, type: 'desktop' },
        tall: { name: '高い窓', styles: { width: '1440px', height: '1000px' }, type: 'desktop' },
        laptop: {
          name: '文字を大きくしたノートパソコン',
          styles: { width: '1024px', height: '640px' },
          type: 'desktop',
        },
        tiny: {
          name: '文字をとても大きくした窓',
          styles: { width: '640px', height: '360px' },
          type: 'desktop',
        },
        middle: {
          name: '中くらいの窓',
          styles: { width: '900px', height: '700px' },
          type: 'tablet',
        },
      },
    },
    a11y: {
      test: 'error',
      // 部品だけの見本には、画面全体の見出しや区画がない
      config: { rules: [{ id: 'region', enabled: false }] },
    },
  },
  initialGlobals: { theme },
  globalTypes: {
    theme: {
      description: '明るい画面と暗い画面',
      toolbar: { icon: 'circlehollow', items: ['light', 'dark'], dynamicTitle: true },
    },
  },
  decorators: [WithTheme],
};

export default preview;
