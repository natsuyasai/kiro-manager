import { defineConfig } from 'vite';

/** 管理役、ターミナルの部品、模擬の相手を、それぞれ1つのファイルにまとめる。pnpm installなしで動く */
export default defineConfig({
  // node_modulesのない所でも動くように、使う部品もすべて中に入れる。node-ptyだけは、下の理由で分ける
  // @xterm/headlessの「module」の欄は、ないファイルを指しているので、「main」を使う
  resolve: { mainFields: ['main'] },
  ssr: { noExternal: true, external: ['node-pty'] },
  build: {
    // node-ptyには、Windowsの部品（.node）が付いているので、まとめない。tools/finish-build.ts が、隣に置く
    ssr: true,
    outDir: 'dist',
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rolldownOptions: {
      input: {
        app: 'src/server/app.ts',
        'pty-host': 'src/server/terminal/host.ts',
        'practice-agent': 'src/practice/agent.ts',
        'practice-claude': 'src/practice/claude.ts',
      },
      output: { entryFileNames: '[name].js', chunkFileNames: 'shared.js' },
    },
  },
});
