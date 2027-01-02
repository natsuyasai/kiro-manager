import fs from 'node:fs';
import path from 'node:path';
import { fc, test as prop } from '@fast-check/vitest';
import { afterAll, describe, expect, test } from 'vitest';
import { kindsOf } from '../../src/server/approvals/kinds.ts';
import { judge } from '../../src/server/approvals/policy.ts';
import { PushStop } from '../../src/server/approvals/push-stop.ts';
import type { Scope } from '../../src/server/approvals/policy.ts';
import {
  KIND_LIST,
  KINDS,
  kindsFor,
  kindText,
  loosened,
  pushEffect,
  pushNow,
  RANGE_NAMES,
  rangeName,
  rangeOf,
  rangeProblem,
  RANGES,
  readRange,
} from '../../src/shared/range.ts';
import { TOOL_IDS, TOOLS } from '../../src/shared/tools.ts';
import type { AutoRange, OpKind } from '../../src/shared/types.ts';
import { tempDir } from '../support/places.ts';

const TMP = tempDir('kmk 日本-');
const root = path.join(TMP, 'w');
const own = path.join(TMP, 'own');
const write = (name: string, text: string): void => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
fs.mkdirSync(own);
write('src/a.txt', 'a');
write(
  'package.json',
  JSON.stringify({
    scripts: {
      test: 'node t.mjs',
      clean: 'rimraf dist',
      ship: 'npm test && git push',
      deep: 'npm run ship',
      build: 'bash tools/b.sh',
      deploy: 'node t.mjs',
      loop: 'npm run loop',
    },
  }),
);
write('t.mjs', 'const git = []; git.push(1); console.log(git)');
write('up.mjs', "spawnSync('git', ['push'])");
write('big.sh', `# ${'x'.repeat(400_000)}`);
write(
  'tools/b.sh',
  '#!/bin/bash\n# git push は使わない\ncd "$(dirname "$0")/.."\nif true; then rm -rf ~/x; fi\n',
);
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

const field = { root, cwd: root, reading: false, copy: true, own };
const kinds = (command: string, more: object = {}): OpKind[] => {
  const found = new Set(kindsOf(command, { ...field, ...more }).map((f) => f.kind));
  return KIND_LIST.filter((k) => found.has(k));
};

/** コマンドと、当てはまる種類 */
const TABLE: readonly [string, string][] = [
  ['npm test', ''],
  ['git add -A', ''],
  ['rm -f a.txt', 'delete'],
  ['Remove-Item src -Recurse', 'delete'],
  ['find . -name x -delete', 'delete'],
  ['npx rimraf src', 'delete install'],
  ['rm -rf ../x', 'delete outside'],
  ['cd .. && rm x', 'delete outside'],
  ['cd src && rm ../a', 'delete'],
  ['rm -rf .', 'delete loss'],
  ['rm -rf *', 'delete loss'],
  ['git reset --hard', 'history'],
  ['git commit --amend', 'history'],
  ['git branch -D main', 'history loss'],
  ['git stash clear', 'history loss'],
  ['git tag -d v1', 'history loss'],
  ['git fetch', 'network'],
  ['git push', 'push'],
  ['git -C . push', 'push'],
  ['git -c alias.p=push p', 'unknown guard'],
  ['git config user.name x', 'unknown guard'],
  ['git remote add o x', 'network guard'],
  ['git config --global user.name x', 'system guard'],
  ['npm install left-pad', 'install'],
  ['npm install -g left-pad', 'install system'],
  ['npm publish', 'publish'],
  ['npm run deploy', 'publish'],
  ['docker push a', 'publish'],
  ['gh pr create', 'push'],
  ['gh pr view 1', 'network'],
  ['curl https://example.com', 'network'],
  ['sudo rm x', 'delete system'],
  ['taskkill /F /IM node.exe', 'system'],
  ['setx A b', 'system'],
  ['kiro-cli settings x', 'unknown guard'],
  ['frobnicate --all', 'unknown'],
  ['frobnicate && npm publish', 'unknown publish'],
  ['frobnicate ../x', 'unknown outside'],
  ['cp src/a.txt ../b', 'outside'],
  ['mkdir /newdir', 'outside'],
  ['psql -c "drop table x"', 'unknown loss'],
  ['bash -c "git push"', 'unknown push'],
  ['powershell -c "rm -r x"', 'delete unknown'],
  ['find . -name x | xargs rm', 'delete unknown loss'],
  ['echo $(date)', 'unknown'],
  ['echo $(git push)', 'unknown push'],
  ['echo $(cat .kiro/x.json)', 'unknown guard'],
  ['for f in *; do rm $f; done', 'delete unknown loss'],
  ['Get-ChildItem | ForEach-Object { Remove-Item $_ }', 'delete unknown loss'],
  ['find . -delete', 'delete loss'],
  ['find src -name x -delete', 'delete'],
  ['if exist x del x', 'delete'],
  ['$env:GIT_CONFIG_COUNT=0; git status', 'unknown guard'],
  ['& $x foo', 'unknown system'],
  ["& ('r'+'m') foo", 'unknown system'],
  ['node -e "fs.rmSync(1)"', 'delete unknown'],
  // 探す文の書き方は、場所とみなさない
  ['grep "/no-such-dir/" src', 'unknown'],
  ["awk '/no-such-dir/ {print $1}' f", 'unknown'],
];

const rule = (effect: 'allow' | 'ask' | 'deny', pattern: string) => ({
  id: '',
  of: 'app' as const,
  capability: 'shell' as const,
  match: [pattern],
  exclude: [],
  effect,
});
const tool = (more: object) => ({ kind: 'execute', rawInput: { command: 'ls', ...more } });
const withMore = (more: object) =>
  judge(tool(more), { root, auto: true, range: RANGES.most.range }).auto;

describe('コマンドの種類', () => {
  test.each(TABLE)('%s → %s', (command, expected) => {
    expect(kinds(command).join(' ')).toBe(expected);
  });

  test('直接動かすスクリプトは、呼び出した先まで読む', () => {
    expect(kinds('npm run clean')).toEqual(['delete']);
    expect(kinds('npm run ship')).toEqual(['push']);
    expect(kinds('npm run deep')).toEqual(['push']);
    expect(kinds('node up.mjs')).toEqual(['push']);
    expect(kinds('bash tools/b.sh')).toEqual(['delete', 'outside']);
    expect(kinds('npm run build')).toEqual(['delete', 'outside']);
    expect(kinds('bash big.sh')).toEqual(['unknown']);
    // 自分を呼ぶスクリプトでも終わる
    expect(kinds('npm run loop')).toEqual([]);
  });

  test('シェルによって別のプログラムになる名前は、厳しいほうの種類として扱う', () => {
    expect(kinds('sls foo src/a.txt')).toEqual(['publish']);
    expect(kinds('sls deploy --stage prod')).toEqual(['publish']);
    expect(kinds('cat src/a.txt | sls foo')).toEqual(['publish']);
    expect(kinds('ni src/new.txt')).toEqual(['install']);
    expect(kinds('ni vite')).toEqual(['install']);
    // 理由は、種類の名前だけでなく、別名でない書き方が分かる文にする
    expect(kindsOf('sls foo src/a.txt', field)[0]?.why).toContain('Select-String');
    expect(kindsOf('ni src/new.txt', field)[0]?.why).toContain('New-Item');
    // 別名でない書き方は、種類に当たらない
    expect(kinds('Select-String foo src/a.txt')).toEqual([]);
    expect(kinds('New-Item src/new.txt')).toEqual([]);
    // 禁止した操作のほかは任せる範囲でも、確認なしでは通らない
    expect(run('sls deploy --stage prod', RANGES.most.range)).not.toBe('allow');
    expect(run('sls deploy --stage prod', RANGES.known.range)).not.toBe('allow');
    expect(run('ni vite', RANGES.known.range)).not.toBe('allow');
  });

  test('安全とみなしているコマンドの中で見つけた分は、区別できる', () => {
    expect(kindsOf('npm run ship', field).every((f) => f.within)).toBe(true);
    expect(kindsOf('git push', field).some((f) => f.within)).toBe(false);
  });

  test('作業用コピーでない所のやり直しは、元に戻せない', () => {
    for (const c of ['git reset --hard', 'git clean -fd', 'git restore .', 'git checkout -- a'])
      expect(kinds(c, { copy: false })).toContain('loss');
    expect(kinds('git reset --soft abc123', { copy: false })).toEqual(['history']);
  });

  test('バックアップのない所の削除と上書きは、元に戻せない', () => {
    expect(kinds('rm a', { lossy: true })).toEqual(['delete', 'loss']);
    expect(kinds('cp src/a.txt b', { lossy: true })).toEqual(['loss']);
  });

  test('このアプリの記録は、書き方にかかわらず見つける', () => {
    expect(kinds(`frobnicate "${path.join(own, 'db').replaceAll('\\', '/')}"`)).toContain('guard');
  });

  prop.prop([
    fc.constantFrom(...TABLE.map(([c]) => c).filter((c) => !c.startsWith('cd '))),
    fc.constantFrom(...TABLE.map(([c]) => c).filter((c) => !c.startsWith('cd '))),
    fc.constantFrom(' && ', '; ', ' || ', ' | ', '\n'),
  ])('つないでも、それぞれの種類を見落とさない', (a, b, link) => {
    const all = kinds(a + link + b);
    for (const k of [...kinds(a), ...kinds(b)]) expect(all).toContain(k);
  });

  prop.prop([
    fc.constantFrom('rm -rf ~/x', 'git push', 'npm publish', 'taskkill /IM a', 'cat .kiro/a'),
    fc.constantFrom(
      (c: string) => `bash -c "${c}"`,
      (c: string) => `echo $(${c})`,
      (c: string) => `& { ${c} }`,
      (c: string) => `sudo ${c}`,
      (c: string) => `if (1) { ${c} }`,
      (c: string) => `true && (${c})`,
    ),
  ])('包んだ書き方でも、禁止する種類が残る', (command, wrap) => {
    const inner = kinds(command).filter((k) => k !== 'unknown');
    for (const k of inner) expect(kinds(wrap(command))).toContain(k);
  });
});

const run = (command: string, range: AutoRange, more: Partial<Scope> = {}): string =>
  String(
    judge(
      { kind: 'execute', rawInput: { command } },
      { root, own, copy: true, auto: true, range, ...more },
    ).auto,
  );
const most = RANGES.most.range;

describe('範囲での判断', () => {
  test('任せる範囲では、確認で止まらない', () => {
    for (const [command] of TABLE) expect(run(command, most), command).not.toBe('null');
  });
  test('許可と拒否', () => {
    for (const c of ['rm -f a', 'frobnicate', 'echo $(date)', 'git reset --hard', 'curl x.y'])
      expect(run(c, most), c).toBe('allow');
    for (const c of ['rm ../a', 'git push', 'node up.mjs', 'npm publish', 'cat .kiro/a', 'rm -r .'])
      expect(run(c, most), c).toBe('reject');
  });
  test('拒否する理由と種類を、Kiroに伝える文に入れる', () => {
    const v = judge(
      { kind: 'execute', rawInput: { command: 'rm ../a' } },
      { root, auto: true, range: most },
    );
    expect(v).toMatchObject({
      auto: 'reject',
      kinds: ['outside'],
      tell: expect.stringContaining('ワークスペースの外'),
    });
  });
  test('自動承認がオフなら、範囲は効かない。プッシュだけは拒否する', () => {
    expect(run('rm -f a', most, { auto: false })).toBe('null');
    expect(run('git push', most, { auto: false })).toBe('reject');
    expect(run('git push', { ...most, push: 'allow' }, { auto: false })).toBe('null');
  });
  test('プッシュを許可にすると、オンの間は通す', () => {
    expect(run('git push', { ...most, push: 'allow' })).toBe('allow');
    expect(run('git push', { ...most, push: 'ask' })).toBe('null');
  });
  test('前と同じ範囲では、2.31と同じ判断になる', () => {
    for (const [command] of TABLE)
      expect(run(command, RANGES.known.range), command).toBe(
        String(
          judge({ kind: 'execute', rawInput: { command } }, { root, own, copy: true, auto: true })
            .auto,
        ),
      );
  });
  test('開発の範囲は、前より確認が増えない', () => {
    const before = TABLE.filter(([c]) => run(c, RANGES.known.range) === 'allow');
    expect(before.length).toBeGreaterThan(0);
    for (const [command] of before) expect(run(command, RANGES.work.range), command).toBe('allow');
  });
  test('調査だけの作業では、任せていても変更するコマンドを通さない', () => {
    expect(run('rm a', most, { edits: 'read' })).toBe('reject');
    expect(run('frobnicate', most, { edits: 'read' })).toBe('reject');
    expect(run('ls', most, { edits: 'read' })).toBe('allow');
  });
  test('移動先の分からない「cd」の後ろは、ワークスペースの外で動くものとして扱う', () => {
    const lost = [
      'cd && rm -rf Documents',
      'cd ; echo x > .bashrc',
      'cd && cat .ssh/id_rsa',
      'cd - ; rm -rf x',
      'cd src/* && rm x',
      'cd a b && rm x',
      'cd -P . && rm x',
      'Set-Location; rm x',
      'cd $X && rm x',
      'sh -c "cd && rm -rf Documents"',
    ];
    for (const c of lost) {
      expect(run(c, most), c).toBe('reject');
      expect(run(c, RANGES.work.range), c).toBe('null');
      expect(kinds(c), c).toContain('outside');
    }
    // 中のフォルダへの移動は、今までどおり追う
    for (const c of ['cd src && rm a.txt', 'cd src; ls']) expect(run(c, most), c).toBe('allow');
    // 移動するコマンドの書き出し先も、確かめる
    expect(run('cd src > .git/config', most)).toBe('reject');
  });
  prop.prop([
    fc.constantFrom('', '-', '-P .', 'a b', 's*', '$X', '~x'),
    fc.constantFrom('&&', ';'),
  ])('移動先を決められない「cd」をつないだ削除は、広い範囲でも許可にならない', (to, link) => {
    const c = `cd ${to} ${link} rm -rf x`;
    expect(run(c, most), c).toBe('reject');
    expect(run(c, RANGES.work.range), c).not.toBe('allow');
  });
  test('ワイルドカードを広げると設定のフォルダを指す書き方は、設定と記録として扱う', () => {
    const hidden = [
      'echo x > .gi?/config',
      'cp a.txt .cl?ude/settings.json',
      'tee .gi?/config',
      'curl -o .gi?/config https://x.y',
      'rm -rf .gi?',
      'rm -r .kir?',
      'find .gi? -type f -delete',
      'rm -rf .g*',
      'rm -rf ?git',
      'rm -rf .{git,kiro}',
      String.raw`rm -rf .gi\t`,
    ];
    for (const c of hidden) {
      expect(run(c, most), c).toBe('reject');
      expect(run(c, RANGES.work.range), c).toBe('null');
      expect(kinds(c), c).toContain('guard');
    }
    // 設定のフォルダの名前に合わないワイルドカードは、今までどおり
    for (const c of ['rm *.log', 'rm -rf src/*', 'rm -rf dist/**/*.js', 'rm src/a.t?'])
      expect(run(c, most), c).toBe('allow');
    // 閉じていない「[」は、ただの文字。プログラムの文の中の配列を、ワイルドカードとは読まない
    expect(kinds(`node -e "spawnSync('git',['status'])"`)).not.toContain('guard');
    // 許可のルールがあっても、確認する
    const rules = [rule('allow', 'cp *')];
    expect(run('cp a.txt .cl?ude/settings.json', RANGES.known.range, { rules })).toBe('null');
  });
  prop.prop([
    fc.constantFrom('.git', '.kiro', '.claude'),
    fc.nat({ max: 6 }),
    fc.constantFrom('?', '*', '[!0]'),
    fc.constantFrom('rm -rf ', 'cat ', 'echo x > '),
  ])(
    '設定のフォルダの名前の1文字をワイルドカードにしても、広い範囲で許可にならない',
    (name, at, wild, head) => {
      const i = at % name.length;
      const c = `${head}${name.slice(0, i)}${wild}${name.slice(i + 1)}/config`;
      expect(run(c, most), c).toBe('reject');
      expect(run(c, RANGES.work.range), c).not.toBe('allow');
    },
  );
  test('調査だけの作業では、通信を任せていても、ファイルに書く通信は通さない', () => {
    const writes = [
      'git pull',
      'git fetch',
      'git clone https://x.y/z',
      'git submodule update',
      'curl https://x.y > a.txt',
      'curl -o a.txt https://x.y',
      'curl -O https://x.y/a',
      'wget https://x.y',
      'gh repo clone a/b',
      'gh pr view 1 > a.txt',
      'git ls-remote --upload-pack=x origin',
    ];
    for (const c of writes) {
      expect(run(c, most, { edits: 'read' }), c).toBe('reject');
      expect(run(c, RANGES.work.range, { edits: 'read' }), c).toBe('null');
      // 調査でなければ、今までどおり通信として通る
      expect(run(c, most), c).toBe('allow');
    }
    // 読むだけの通信は、今までどおり通信の種類に従う
    for (const c of [
      'curl https://x.y',
      'curl -sSL x.y',
      'git ls-remote',
      'gh pr list',
      'ping x.y',
    ])
      expect(run(c, most, { edits: 'read' }), c).toBe('allow');
  });
  prop.prop([
    fc.constantFrom(
      'curl',
      'wget',
      'git pull',
      'git clone',
      'scp',
      'npx',
      'pip install',
      'docker pull',
    ),
    fc.constantFrom('', '-o a.txt', '> a.txt', '-O', '--output=a.txt', '-K a.cfg', '-D h.txt'),
  ])('調査だけの作業で、書き込む指定の付いた通信は、どの範囲でも許可にならない', (head, more) => {
    fc.pre(more !== '' || !head.startsWith('curl'));
    const c = `${head} https://x.y/a ${more}`.trim();
    expect(run(c, most, { edits: 'read' }), c).not.toBe('allow');
    expect(run(c, { ...most, unknown: 'ask' }, { edits: 'read' }), c).not.toBe('allow');
  });
  test('ルールは、拒否、確認、許可の順に強い', () => {
    expect(run('rm a', most, { rules: [rule('deny', 'rm *')] })).toBe('reject');
    expect(run('rm a', most, { rules: [rule('ask', 'rm *')] })).toBe('null');
    const asks = { ...most, delete: 'ask' as const };
    expect(run('rm a', asks)).toBe('null');
    expect(run('rm a', asks, { rules: [rule('allow', 'rm *')] })).toBe('allow');
    // 範囲の拒否は、許可のルールより強い
    expect(run('npm publish', most, { rules: [rule('allow', 'npm *')] })).toBe('reject');
  });
  test('環境変数や実行するフォルダでも、拒否する種類を見つける', () => {
    expect(withMore({ env: { GIT_CONFIG_COUNT: '0' } })).toBe('reject');
    expect(withMore({ env: { CI: '1' } })).toBe('allow');
    expect(withMore({ cwd: TMP })).toBe('reject');
  });
  test('ファイルの操作', () => {
    const file = (kind: string, p: string, range = most) =>
      judge({ kind, rawInput: { path: p } }, { root, own, auto: true, range }).auto;
    expect(file('edit', 'src/a.txt')).toBe('allow');
    expect(file('delete', 'src/a.txt')).toBe('allow');
    expect(file('delete', 'src/a.txt', RANGES.known.range)).toBe(null);
    expect(file('edit', '../x')).toBe('reject');
    expect(file('delete', '../x')).toBe('reject');
    expect(file('read', '../x')).toBe('reject');
    expect(file('edit', '.kiro/x.json')).toBe('reject');
    expect(file('edit', path.join(own, 'db'), { ...most, outside: 'allow' })).toBe('reject');
    expect(judge({ kind: 'other' }, { root, auto: true, range: most }).auto).toBe('allow');
    expect(
      judge({ kind: 'fetch', rawInput: { url: 'https://a.b' } }, { root, auto: true, range: most })
        .auto,
    ).toBe('allow');
  });
});

describe('範囲の値', () => {
  const anyRange = fc.record(
    Object.fromEntries(KIND_LIST.map((k) => [k, fc.constantFrom('allow', 'ask', 'deny')])),
  ) as fc.Arbitrary<AutoRange>;
  test('用意した範囲は、どれも保存でき、名前に戻せる', () => {
    for (const n of RANGE_NAMES) {
      expect(rangeProblem(RANGES[n].range)).toBeNull();
      expect(rangeName(RANGES[n].range)).toBe(n);
    }
  });
  test('決めていない種類は、今までと同じになる', () => {
    expect(rangeName(rangeOf({}))).toBe('known');
    expect(rangeOf({ range: { delete: 'allow' } }).network).toBe('ask');
  });
  prop.prop([anyRange, anyRange])('緩くなる種類がなければ、許可は増えない', (a, b) => {
    const loose = loosened(a, b);
    for (const k of KIND_LIST)
      if (!loose.includes(k) && b[k] === 'allow') expect(a[k]).toBe('allow');
    expect(loosened(a, a)).toEqual([]);
  });
  prop.prop([anyRange])('設定と記録を許可にした範囲は、保存できない', (range) => {
    expect(rangeProblem({ ...range, guard: 'allow' })).toContain('許可にはできません');
  });
  prop.prop([anyRange])('形の違う値は、読まない', (range) => {
    expect(readRange({ ...range })).toEqual(range);
    expect(readRange({ ...range, other: 'ask' })).toBeNull();
    expect(readRange({ ...range, push: 'yes' })).toBeNull();
    const { push: _, ...less } = range;
    expect(readRange(less)).toBeNull();
  });
  test('例に出すコマンドは、その種類に当たる', () => {
    const commands = KIND_LIST.filter((k) => KINDS[k].flow !== true);
    expect(commands.length).toBeGreaterThan(0);
    for (const k of commands) expect(kinds(KINDS[k].sample), k).toContain(k);
  });
  test('画面に出す例も、どのツールでも、その種類に当たる', () => {
    for (const tool of TOOL_IDS) {
      for (const k of KIND_LIST.filter((x) => KINDS[x].flow !== true))
        expect(kinds(kindText(k, tool).sample), `${tool} ${k}`).toContain(k);
      expect(kindText('guard', tool).sample).toContain(TOOLS[tool].folder);
      for (const k of KIND_LIST) expect(kindText(k, tool).about, k).not.toContain('ツール');
    }
    expect(kindText('guard', 'claude').about).toContain('Claude Codeが自分の許可を広げられます');
  });
  test('ワークフローのないツールでは、ワークフローの開始だけを出さない', () => {
    expect(kindsFor(TOOLS.kiro.can)).toEqual(KIND_LIST);
    expect(TOOLS.claude.can.flows).toBe(false);
    expect(kindsFor(TOOLS.claude.can)).toEqual(KIND_LIST.filter((k) => k !== 'flow'));
    // 計画にない作業の追加は、どのツールでも起こる。隠すと、広げた時に知らないまま任せることになる
    expect(kindsFor(TOOLS.claude.can)).toContain('extra');
  });
  test('プッシュの今の扱いは、拒否がオフの時も効くことと、許可がオンの間だけのことを書く', () => {
    const range = rangeOf({});
    expect(pushNow(range)).toBe('プッシュ: 拒否（自動承認がオフの時も効きます）。');
    expect(pushEffect(range)).toBe('拒否（自動承認がオフの時も）');
    expect(pushNow({ ...range, push: 'ask' })).toBe('プッシュ: 確認（自動承認がオフの時も）。');
    expect(pushNow({ ...range, push: 'allow' })).toContain('オンの間だけ');
  });
});

test('プッシュを止める環境変数は、利用者の設定の後ろに足す', () => {
  const stop = new PushStop(TMP);
  expect(stop.env('j1', {})).toMatchObject({ GIT_CONFIG_COUNT: '1' });
  const more = stop.env('j1', { GIT_CONFIG_COUNT: '2' });
  expect(more).toMatchObject({ GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_2: 'include.path' });
  stop.set('j1', true);
  const file = more['GIT_CONFIG_VALUE_2'] ?? '';
  expect(fs.readFileSync(file, 'utf8')).toContain('pushInsteadOf');
  stop.set('j1', false);
  expect(fs.readFileSync(file, 'utf8')).not.toContain('pushInsteadOf');
});
