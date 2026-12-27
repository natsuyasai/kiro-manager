import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** 画面を1つのJavaScriptと1つのCSSにまとめる */
export default defineConfig({
  root: 'src/ui',
  plugins: [react()],
  build: {
    outDir: '../../dist/pages',
    emptyOutDir: true,
    target: 'es2023',
    modulePreload: false,
    rolldownOptions: {
      output: { entryFileNames: 'app.js', assetFileNames: 'app[extname]', codeSplitting: false },
    },
  },
});
