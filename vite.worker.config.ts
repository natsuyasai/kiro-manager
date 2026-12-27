import { defineConfig } from 'vite';

/** サービスワーカーと、アプリが止まっている時の画面。それぞれ1つのファイルにする */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist/pages',
    emptyOutDir: false,
    target: 'es2023',
    modulePreload: false,
    rolldownOptions: {
      input: { sw: 'src/ui/sw.ts', offline: 'src/ui/offline.ts' },
      output: { entryFileNames: '[name].js' },
    },
  },
});
