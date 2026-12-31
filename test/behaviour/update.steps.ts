// @更新 のシナリオの手順。文は features/ にあり、ここには、その動かし方と確かめ方だけを書く。
import fs from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import { git } from '../support/boot.ts';
import type { Steps } from './steps.ts';
import type { UpdateWorld } from './update-world.ts';

/** シナリオの文は、Windowsでの呼び方で書いてある。ほかのOSでは、そのOSでの呼び方に読み替える */
const hereText = (text: string): string =>
  process.platform === 'win32'
    ? text
    : text
        .replaceAll(/\b(start|update|back)\.cmd を開くと/g, './$1.sh を実行すると')
        .replaceAll(/\b(start|update|back)\.cmd\b/g, './$1.sh');

const mine = (w: UpdateWorld, file: string): string => path.join(w.mine, file);

/** 新しい版に問題がある。原因を取り除くと、直った版が出る */
const badRelease =
  (o: Parameters<UpdateWorld['release']>[1]) =>
  (w: UpdateWorld): void => {
    w.release('1.1.0', o);
    w.repair = () => {
      w.release('1.1.0');
    };
  };

export const updateSteps: Steps<UpdateWorld> = {
  'GitHubから取得した「{}」を、ビルドして使っている': (w, version) => {
    expect(w.read('dist/app.js')).toContain(version);
  },
  'GitHubに「{}」がある': (w, version) => {
    w.release(version);
  },
  'update.cmd で更新してある': async (w) => {
    await w.run('update');
    expect(w.output).toContain('に更新しました');
  },
  '自分で git pull だけをしてある': (w) => {
    git(w.mine, 'pull', '--quiet', '--ff-only');
  },
  まだ一度もビルドしていない: (w) => {
    fs.rmSync(mine(w, 'dist'), { recursive: true });
  },
  アプリを起動している: async (w) => {
    await w.startApp();
  },
  アプリを終了する: async (w) => {
    await w.quitApp();
    await w.finish();
  },

  ネットワークにつながらない: (w) => {
    git(w.mine, 'remote', 'set-url', 'origin', path.join(w.base, 'ない'));
    w.repair = () => git(w.mine, 'remote', 'set-url', 'origin', w.theirs);
  },
  パッケージを取得できない: badRelease({ missing: true }),
  許可していない処理を持つ部品が加わる: badRelease({ script: true }),
  '許可していない処理は、動いていない': (w) => {
    expect(w.output).toContain('part');
    expect(fs.existsSync(w.scripts)).toBe(false);
  },
  pnpmが入っていない: (w) => {
    w.release('1.1.0');
    w.hidePnpm();
    w.repair = () => {
      w.env = {};
    };
  },
  'pnpmの版が違い、合う版も取得できない': (w) => {
    w.release('1.1.0');
    w.oldPnpm('9.0.0');
    w.repair = () => {
      w.env = {};
    };
  },
  '前の更新で、npmが用意したパッケージが残っている': (w) => {
    fs.mkdirSync(mine(w, '.update/work/node_modules/old'), { recursive: true });
    fs.writeFileSync(mine(w, '.update/work/node_modules/.package-lock.json'), '{}');
    fs.writeFileSync(mine(w, '.update/work/node_modules/old/package.json'), '{}');
    fs.writeFileSync(mine(w, '.update/packages.txt'), '前の一覧の印');
  },
  'npmが用意したパッケージは、残っていない': (w) => {
    expect(fs.existsSync(mine(w, '.update/work/node_modules/old'))).toBe(false);
  },
  新しい版のビルドが失敗する: badRelease({ broken: 'build' }),
  '新しい版をビルドしても、起動できない': badRelease({ broken: 'app' }),
  '今より新しいNode.jsが必要になる': badRelease({ node: '>=99' }),
  ビルドに時間がかかる: badRelease({ slow: true }),
  '手元で README.md を変更している': (w) => {
    fs.writeFileSync(mine(w, 'README.md'), '自分で書いた説明\n');
    w.repair = () => git(w.mine, 'restore', '--staged', '--worktree', 'README.md');
  },
  手元だけのコミットがある: (w) => {
    w.commit(w.mine, '手元だけ');
    w.repair = () => git(w.mine, 'reset', '--quiet', '--keep', 'HEAD~1');
  },
  別のブランチを開いている: (w) => {
    git(w.mine, 'switch', '--quiet', '--create', '試し');
    w.repair = () => git(w.mine, 'switch', '--quiet', 'main');
  },
  '新しい版が足すファイルが、手元にある': (w) => {
    fs.writeFileSync(mine(w, '足したファイル.txt'), '自分のもの');
    w.repair = () => {
      expect(w.read('足したファイル.txt')).toBe('自分のもの');
      fs.rmSync(mine(w, '足したファイル.txt'));
    };
  },
  ほかのウィンドウで更新している: async (w) => {
    await w.hold();
    w.repair = () => {
      w.letGo();
    };
  },
  Gitの操作が途中で止まっている: (w) => {
    fs.writeFileSync(mine(w, '.git/index.lock'), '');
    w.repair = () => {
      fs.rmSync(mine(w, '.git/index.lock'));
    };
  },
  '手元に「{}」を足している': (w, file) => {
    fs.writeFileSync(mine(w, file), '自分のもの');
  },
  'Node.jsが「{}」である': (w, version) => {
    w.pretendNode(version);
  },
  zipで取得したフォルダを使っている: (w) => {
    fs.rmSync(mine(w, '.git'), { recursive: true, force: true });
    // 外側に、関係のないリポジトリがある
    git(w.base, 'init', '--quiet');
    w.commit(w.base, '関係のないもの', false);
  },
  '入れ替えの途中で止まり、dist がなくなっている': (w) => {
    fs.mkdirSync(mine(w, '.update'));
    fs.renameSync(mine(w, 'dist'), mine(w, '.update/previous'));
  },

  'このPCでは、ターミナルの部品をビルドできない': (w) => {
    w.env = { ...w.env, KM_NO_TERMINAL: '1' };
  },
  'ビルドに要るものを入れて、もう一度 update.cmd を開く': async (w) => {
    w.env = { ...w.env, KM_NO_TERMINAL: '' };
    await w.run('update');
  },
  'update.cmd を開く': async (w) => {
    await w.run('update');
  },
  'back.cmd を開く': async (w) => {
    await w.run('back');
  },
  'update.cmd を開いたままにする': (w) => {
    w.open('update');
  },
  更新のウィンドウを閉じる: async (w) => {
    await w.closeWindow();
  },
  '原因を取り除いて、もう一度 update.cmd を開く': async (w) => {
    await w.repair();
    await w.run('update');
  },

  '「{}」と表示される': async (w, text) => {
    await w.shows(hereText(text));
  },
  '「{}」が起動する': (w, version) => {
    expect(w.output).toContain(`起動した版: ${version}`);
  },
  何も起動しない: (w) => {
    expect(w.output).not.toContain('起動した版');
  },
  'ソースは「{}」になっている': (w, version) => {
    expect(JSON.parse(w.read('package.json'))).toMatchObject({ version });
    expect(git(w.mine, 'status', '--porcelain')).toBe('');
  },
  ビルドはしていない: (w) => {
    expect(w.built).toBe(0);
  },
  'アプリは動いたままで、「{}」のファイルも変わっていない': (w, version) => {
    expect(w.appAlive).toBe(true);
    expect(w.state()).toBe(w.before);
    expect(w.read('dist/app.js')).toContain(version);
  },
  '「{}」のまま使える': (w, version) => {
    if (w.before !== '') expect(w.state()).toBe(w.before);
    expect(w.read('dist/app.js')).toContain(version);
  },
  '変更した README.md は、そのまま残っている': (w) => {
    expect(w.read('README.md')).toBe('自分で書いた説明\n');
  },
  '「{}」は、そのまま残っている': (w, file) => {
    expect(w.read(file)).toBe('自分のもの');
  },
};
