import { defineConfig } from 'vite';

/** 管理役と模擬の相手を、それぞれ1つのファイルにまとめる。pnpm installなしで動く */
export default defineConfig({
  build: {
    ssr: true,
    outDir: 'dist',
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rolldownOptions: {
      input: { app: 'src/server/app.ts', 'practice-agent': 'src/practice/agent.ts' },
      output: { entryFileNames: '[name].js', chunkFileNames: 'shared.js' },
    },
  },
});
