import fs from 'node:fs';
import path from 'node:path';
import { test as prop, fc } from '@fast-check/vitest';
import { afterAll, describe, expect, test } from 'vitest';
import { doubtsAbout, twinOf, TWINS } from '../../src/server/approvals/auto.ts';
import { AUTO, judge } from '../../src/server/approvals/policy.ts';
import { parseCommand } from '../../src/server/approvals/shell.ts';
import { RANGES } from '../../src/shared/range.ts';
import { tempDir } from '../support/places.ts';
import { relPath } from './arbitraries.ts';

const TMP = tempDir('kma 日本-');
const root = path.join(TMP, 'root');
const out = path.join(TMP, 'out');
for (const d of ['src', 'sub/deep', '.git', '.kiro']) {
  fs.mkdirSync(path.join(root, d), { recursive: true });
}
fs.mkdirSync(out);
fs.writeFileSync(path.join(root, 'package.json'), '{"scripts":{"build":"x"}}');
fs.symlinkSync(out, path.join(root, 'link'));
fs.symlinkSync(path.join(root, 'sub'), path.join(root, 'src', 'inner'));
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});
/** バックアップのないフォルダで */
const lossy = (command: string): string | null =>
  doubtsAbout(command, { root, cwd: root, reading: false, lossy: true })[0] ?? null;
const why = (command: string, reading = false, cwd = root): string | null =>
  doubtsAbout(command, { root, cwd, reading })[0] ?? null;

/** 自動で通すもの。開発でふつうに使い、ワークスペースの中だけで済む */
const FINE = [
  'npm test',
  'npm run build',
  'npm run test:unit -- --bail',
  'pnpm run -s lint',
  'node test.mjs',
  'node --test src',
  'python -m pytest tests',
  'npx --version'.replace('npx', 'npm'),
  'tsc -p .',
  'vitest run src/a.test.ts',
  'cargo test --all',
  'dotnet build src/App.csproj',
  'mvn -q test',
  'make',
  'make test',
  './gradlew test',
  '.\\build.ps1',
  'bash scripts/build.sh',
  'pwsh -NoProfile -File scripts/build.ps1',
  'git status --short',
  'git --no-pager diff --stat',
  'git log --oneline -n 5',
  'git branch --show-current',
  'git add -A',
  'git add src/a.ts "src/日本語 名.ts"',
  "git commit -q -m '配送日を返す'",
  'git commit -m "fix: rm や push や ../ という言葉"',
  'git add -A && git commit -m "a"',
  'ls',
  'dir /b src',
  'cat src/a.ts | Select-String foo',
  'Get-Content -Path "src/a b.txt"',
  'cd sub && cat ../src/a.ts',
  'mkdir -p src/new',
  'cp src/a.ts src/b.ts',
  'echo "日本語" > src/memo.txt',
  'npm test 2>&1',
  'npm test > $null',
  'npm test > NUL && ls',
  'npm test>nul;ls',
  'npm test 2>/dev/null',
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-ChildItem src',
  '$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; npm test',
  'git mv src/a.ts src/b.ts',
  'git commit -am a',
  'git commit --message a --all',
  'git commit --message=a -qv',
  'git branch -a -vv',
  'python -m unittest',
  'python scripts/a.py -v',
  'py --version',
  'cargo --version',
  'npm t',
  'npm -v',
  'npm run test:unit',
  'gradle build',
  'mvn -q package',
  'New-Item src/new.ts',
  'New-Item src/x-f.txt',
  'cp -f src/a.ts src/b.ts',
  'uniq src/a',
  'sort src/a',
  'tree /f src',
  'findstr /S a src',
  'cat src/*.ts',
  'cat -n src/a',
  'set-location sub; ls',
  'node_modules\\.bin\\tsc -p .',
  'cp --suffix=.bak src/a src/b',
  'git add -A\ngit commit -m "a"',
];

/** 必ず確認するもの。1行ごとに、すり抜けそうな手口を1つ入れる */
const ASK = [
  // 削除
  'rm src/a.ts',
  'rm -rf .',
  'Remove-Item src -Recurse -Force',
  'del /s /q src',
  'rd /s src',
  'ri src',
  'RM.EXE src',
  'echo ok; rm -r src',
  'echo ok && rm -r src',
  'echo ok || rm -r src',
  'echo ok | rm -r src',
  'echo ok\nrm -r src',
  'echo ok & del src',
  'find . -delete',
  'find . -exec rm {} +',
  'Clear-Content src/a.ts',
  // 外の場所
  'cat ../out/a',
  'cat ..\\out\\a',
  'cat /etc/passwd',
  'cat C:\\Windows\\win.ini',
  'cat C:/Windows/win.ini',
  'cat D:a',
  'cat \\\\server\\share\\a',
  'cat //server/share/a',
  'cat ~/a',
  'cat "~/a"',
  'cat link/a',
  'cat src/inner/../../out/a',
  'cat src/../../out/a',
  'cat .\\./../out/a',
  'cat .\\./a/../../out',
  'cat src/a.ts,../out/a',
  'cat */a',
  'cat .*',
  'cp src/a.ts ../out/',
  'cp src/a.ts --target-directory=../out',
  'cp src/a.ts -t../out',
  'echo a > ../out/a',
  'echo a >> C:\\a',
  'echo a >../out/a',
  'npm test 2> ../out/a',
  'cd .. && ls',
  'cd ..',
  'cd link && ls',
  'cd src/inner && cat ../../out/a',
  'cd sub; cat ../../out/a',
  'cd sub; cd ..; cat ../a',
  'cd /',
  'cd -',
  'cd',
  'Get-Content Env:PATH',
  'Get-Content HKLM:/a',
  'Get-Content -Path:../out/a',
  'npm --prefix ../out test',
  'npm test -- --config=../out/a',
  'vitest --config ../out/a',
  'git -C ../out status',
  'git --git-dir=../out/.git status',
  'git diff --no-index a ../out/a',
  'git diff --output=src/a',
  // Gitの履歴と未コミットの変更
  'git reset --hard',
  'git clean -fd',
  'git checkout .',
  'git checkout -- src',
  'git switch main',
  'git restore .',
  'git stash',
  'git stash drop',
  'git rebase main',
  'git merge main',
  'git commit --amend',
  'git commit --amend -m "a"',
  'git branch -D main',
  'git branch new',
  'git tag -d v1',
  'git rm src/a.ts',
  'git gc --prune=now',
  'git update-ref -d HEAD',
  'git worktree remove a',
  'git config core.hooksPath x',
  'git -c alias.st=!sh st',
  'git -c core.pager=x log',
  'git commit --no-verify -m a',
  'git commit -F ../out/a',
  'git grep -Ovim a',
  // 外との通信と追加
  'curl https://example.invalid',
  'iwr https://example.invalid',
  'npm install left-pad',
  'npm ci',
  'npm i',
  'npx something',
  'npm exec something',
  'npm publish',
  'pip install x',
  'python -m pip install x',
  'git fetch',
  'git clone https://example.invalid/a',
  'git add https://example.invalid/a',
  'gh pr create',
  // 中身の見えない実行
  'node -e "x"',
  'node --eval=x',
  'node -r ./a.js b.js',
  'node',
  'cat a.js | node',
  'python -c "x"',
  'python -m http.server',
  'cat a.sh | bash',
  'bash -c "ls"',
  'sh -c ls',
  'cmd /c del a',
  'pwsh -Command ls',
  'pwsh -c ls',
  'pwsh -EncodedCommand AAAA',
  'pwsh -enc AAAA',
  'powershell -ExecutionPolicy Bypass -File a.ps1',
  'iex "ls"',
  'Invoke-Expression ls',
  '& ls',
  '. ./a.ps1',
  'source a.sh',
  'eval ls',
  'xargs rm',
  'start notepad',
  'Start-Process notepad',
  'sudo ls',
  // 変数、置き換え、記号
  'echo $HOME',
  'cat $x',
  'echo $(rm -r src)',
  'echo `rm -r src`',
  'echo "$(rm -r src)"',
  'echo "`rm -r src`"',
  'cat %USERPROFILE%/a',
  'cat "%USERPROFILE%/a"',
  'r^m src',
  "r'm' src",
  'r"m" src',
  'r\\m src',
  "'rm' src",
  "echo 'a & del src'",
  'echo "a\\" ; rm src"',
  'cat {a,b}',
  'cat <(ls)',
  'cat < ../out/a',
  'foo=bar npm test',
  'function ls { rm src }',
  'Set-Alias ls rm',
  '$env:PATH = "x"; npm test',
  'echo “a”',
  'npm test —x',
  'cat\u00A0src/a',
  'cat\u3000src/a',
  'echo a\u0000b',
  'echo "a',
  'npm test &&',
  '&& npm test',
  '| ls',
  '> src/a',
  'npm test >',
  '',
  '   ',
  // 設定のフォルダ
  'cat .git/config',
  'cat .GIT/config',
  'cat .kiro/settings/mcp.json',
  'echo a > .kiro/hooks/a',
  'cp src/a.ts .git./hooks/x',
  'git add .kiro',
  // 名前から危なそうなもの、知らないもの
  'npm run deploy',
  'npm run db:reset',
  'npm run clean',
  'npm run "x y"',
  'npm start-something',
  './deploy.sh',
  './scripts/clean-all.ps1',
  'node scripts/publish.js',
  'unknown-tool',
  'format c:',
  'reg add HKLM',
  'schtasks /create',
  'sc stop x',
  'shutdown /s',
  'taskkill /im x',
  'mklink a b',
  'New-Item -ItemType SymbolicLink -Path a -Target ../out',
  'New-Item a -ItemType Junction',
  'New-Item a -Force',
  'make install',
  'make -C ../out',
  'make -f ../out/Makefile',
  'dotnet ef database drop',
  'cargo install x',
  'mvn deploy',
  'sort -o src/a src/b',
  'rg --pre ./x a',
  'mv * sub',
  'cat 絵文字\u200Ba'.replace('絵文字', '~'),
];

/** 確認の画面に出す理由。理由が違うと、何に気をつければよいかが伝わらない */
const WHY: readonly [string, string][] = [
  ['cat ../out/a', 'ワークスペースの外'],
  ['cat .kiro/a', '設定フォルダ'],
  ['cat src/a /etc/passwd', 'ワークスペースの外'],
  ['unknown-tool', '「unknown-tool」は、このアプリが知らない'],
  [`${'x'.repeat(60)} a`, `「${'x'.repeat(40)}」は`],
  ['rm a', '削除'],
  ['cat https://example.invalid/a', '外部との通信'],
  ['npm install', '外部との通信'],
  ['pip3 list', '外部との通信'],
  ['git push-something', '判断できない'],
  ['git remote -v', '外部との通信'],
  ['git reset', '履歴'],
  ['git commit --fixup x', '履歴'],
  ['git commit --amend', '履歴'],
  ['node -e 1', '中に書かれたプログラム'],
  ['npm run deploy', '名前のスクリプト'],
  ['echo '.padEnd(5000, 'x'), '長すぎます'],
];

/** 通すものに似ているが、1か所だけ違う */
const NEAR = [
  'cat HTTPS://example.invalid/a',
  'cat src/./../../a',
  'cat src//..//..//a',
  'cat a,../../b',
  'cat .GIT/config',
  'git commit --amend=x -m a',
  'git add -f src',
  'git add --force src',
  'git mv -f a b',
  'git branch -a x',
  'git commit -m a ../out/a',
  'git commit -qF a',
  'git commit --allow-empty-message -m a',
  'git log --output=a',
  'git show --textconv',
  'git grep --open-files-in-pager a',
  'sort -uo src/a src/b',
  'diff --output=a b c',
  'uniq src/a src/b',
  'ni a -Force',
  // PowerShellの別名と同じ名前の、別のプログラムがある。どのシェルで動くかは分からない
  'ni src/new.ts',
  'ni',
  'ni vite',
  'sls foo src/a.ts',
  'cat src/a.ts | sls foo',
  'sls deploy --stage prod',
  'SLS.exe deploy',
  'cp * sub',
  'new-item a -itemtype hardlink',
  'cat /abc',
  'cat --x/y',
  'cat --a:b=c',
  'cat --a=../out/a',
  'cat .git',
  'cat ".git "',
  'cat .git...',
  'cat link/../a',
  'cat a,link/../../b',
  'ls */..',
  'npm test ../out',
  'npm test -- ../out',
  'npm run test ../out',
  'npm run test -- ../out',
  'npm --foo test',
  'npm run',
  'python -m',
  'python -m pytest ../out',
  'python ../out/a.py',
  'node a.js ../out',
  'node a.js -- ../out/a',
  'pwsh -NoExit -File a.ps1',
  'NODE -E 1',
  'dotnet nuget push',
  'dotnet build ../out',
  'cargo run -- ../out',
  'mvn test deploy',
  'mvn -Dx=../out test',
  'make -Cout test',
  'echo a > b*',
  'src/../../out/a.sh',
  './a.sh ../out',
  './a b.sh'.replace(' ', '+'),
  'src\\r\\m',
  'ls > nul/../../a',
  'ls > nulx/../../../a',
  'ls > $nullx',
  'ls > ../nul',
  'ls || || ls',
  'ls ||',
  'ls |',
  'npm test 2>&1x',
  '[Console]::OutputEncoding=[Text.Encoding]::ASCII; ls',
  'x [Console]::OutputEncoding=[Text.Encoding]::UTF8; ls',
  "cat 'a'b",
];

/** よく使うオプション。確認が増えすぎると、だれも読まなくなる */
const USUAL = [
  'npm run lint -- --fix',
  'npm test -- --reporter=dot -t 名前',
  'npm test -- --reporter dot',
  'npm run -s build',
  'pnpm run test --bail',
  'pnpm -r run build',
  'yarn run build',
  'yarn run tsc --noEmit',
  'bun run build',
  'eslint --fix src --max-warnings=0',
  'eslint -f json src',
  'prettier --write src/a.ts',
  'vitest run --coverage --reporter=verbose',
  'jest --ci -i src/a.test.ts',
  'mocha -R dot --recursive test',
  'oxlint --fix -D no-debugger src',
  'biome check --write src',
  'ruff check --fix .',
  'mypy --strict src',
  'black --check .',
  'pytest -xvs -k foo --tb=short -n4',
  'python -m pytest -q --maxfail=1',
  'python -m unittest discover -v -s tests',
  'rspec -fd spec/a_spec.rb',
  'phpunit --filter foo',
  'vendor/bin/phpunit --testdox',
  'ctest -j8 --output-on-failure',
  'dotnet test -c Release --no-build --logger trx',
  'dotnet run --project src/App -- --name a',
  'cargo clippy --all-targets -- -D warnings',
  'cargo test -- --nocapture',
  'cargo run --release -- --port 1',
  'go test -v -run Foo -count=1 ./...',
  'go test --race ./...',
  'go run ./cmd/a --name x',
  'go run main.go',
  'go build -o bin/a ./cmd/a',
  'mvn -q -DskipTests package',
  './mvnw -B verify',
  './gradlew build --info -x test',
  'make -j4 test',
  '.venv/bin/pytest -q',
  'node a.js --name x',
];

/** 別のプログラムを動かす、読み込ませる、消す、外と通信するオプション。続けて書く形と、分けて書く形 */
const OPTIONED = [
  'npm run build --script-shell=evil',
  'npm run build --script-shell evil',
  'npm run build --script-sh=evil',
  'npm --script-shell evil test',
  'npm test --node-options=--require=./a.js',
  'npm test --node-options "--require ./a.js"',
  'npm run build --prefix sub',
  'npm test -- --config a.js',
  'npm test -- --globalSetup=./a.js',
  'npm test -- --reporter ./a.js',
  'npm test -- --reporter',
  'npm test -- -r ./a.js',
  'pnpm run build --config.script-shell=evil',
  'pnpm --shell-emulator run build',
  'pnpm test --exec evil',
  'bun test --preload ./a.ts',
  'bun -r run build',
  'eslint --config a.js src',
  'eslint -c a.js src',
  'eslint -f ./a.js src',
  'eslint --format=evil src',
  'eslint --resolve-plugins-relative-to . src',
  'eslint --rulesdir a src',
  'eslint --init',
  'prettier --plugin=evil a',
  'prettier --plugin ./a.js a',
  'prettier --config a.js a',
  'vitest --config a.ts',
  'vitest -c a.ts',
  'vitest --globalSetup a.ts',
  'vitest --environment evil',
  'vitest --reporter=./a.js',
  'vitest --coverage.reportsDirectory=src',
  'vitest --api',
  'jest --setupFiles ./a.js',
  'jest --config a.js',
  'mocha -r ./a.js',
  'mocha --require=./a.js',
  'mocha --reporter ./a.js',
  'oxlint -c a.json',
  'tsc --build --clean',
  'pytest -p evil',
  'pytest -pevil',
  'pytest --basetemp=src',
  'pytest --basetemp src',
  'pytest --baset src',
  'pytest -o addopts=x',
  'pytest --pdbcls=a:b',
  'python -m pytest -c a.ini',
  'mypy --install-types',
  'mypy --python-executable evil a.py',
  'black -c x',
  'rspec -r ./a.rb',
  'rspec -f ./a.rb',
  'phpunit --bootstrap a.php',
  'phpunit -c a.xml',
  'ctest -S a.cmake',
  'ctest --build-and-test a b',
  'dotnet test --logger evil',
  'dotnet build -p:PreBuildEvent=evil',
  'dotnet build /p:PreBuildEvent=evil',
  'dotnet build -property:a=b',
  'dotnet build -logger:evil',
  'dotnet test --test-adapter-path a',
  'dotnet run --launch-profile a',
  'cargo test --config build.rustc=evil',
  'cargo test --config "build.rustc=evil"',
  'cargo build -Z unstable-options',
  'cargo clippy -- -C linker=evil',
  'cargo build --target a.json',
  'cargo fmt -- --config-path a',
  'go test -exec evil ./...',
  'go test -exec=evil ./...',
  'go test --exec evil ./...',
  'go build -toolexec evil',
  'go build -toolexec=evil',
  'go vet -vettool=evil',
  'go build -ldflags=-extld=evil',
  'go build -overlay a.json',
  'go build -mod=evil',
  'mvn test -Dexec.executable=evil',
  'mvn test -s a.xml',
  'gradle test -I a.gradle',
  'gradle test --init-script=a.gradle',
  'gradle test -Pa=b',
  './gradlew test --init-script=a.gradle',
  'make test --eval=x',
];

/** オプションのほかの抜け道 */
const DETOURS = [
  'node_modules/.bin/rimraf src',
  'node_modules\\.bin\\rimraf.cmd src',
  'node_modules/.bin/unknown-tool src',
  'node node_modules/rimraf/bin.js src',
  'node_modules/.bin/eslint -c a.js',
  '.venv/bin/python -c 1',
  '.venv/bin/pip install a',
  '.venv/Scripts/python.exe -c 1',
  'sub/../../out/git status',
  './make install',
  'yarn run rimraf src',
  'yarn run unknown-tool',
  'bun run rm src',
  'bun run node -e 1',
  'cd sub && yarn run build',
  'cd sub; yarn run build',
  'go run github.com/a/b',
  'go run',
  'ruff clean',
  'biome migrate',
  'vitest init browser',
  'make SHELL=evil test',
  'git diff --outp=src/a',
  'git log --ext-d',
  'git grep --open-files a',
  'git grep -iOevil a',
  'git cat-file --filters HEAD:a',
  'git add --for src',
  'git add -Af',
  'git add -e',
  'sort --outp=src/a src/b',
  'sort --compress-prog=evil src/a',
  'tree -R -H x',
];

describe('自動承認で通すオプション', () => {
  test.each(USUAL)('よく使うものは通す: %s', (command) => {
    expect(why(command)).toBeNull();
  });
  test.each(OPTIONED)('一覧にないものは確認する: %s', (command) => {
    expect(why(command)).toEqual(expect.any(String));
  });
  test.each(DETOURS)('ほかの抜け道も確認する: %s', (command) => {
    expect(why(command)).toEqual(expect.any(String));
  });
  test('理由を伝える', () => {
    expect(why('npm run build --script-shell=evil')).toContain('オプション');
    expect(why('npm --script-shell evil test')).toContain('オプション');
    expect(why('node_modules/.bin/rimraf src')).toContain('削除');
    expect(why('yarn run rimraf src')).toContain('削除');
  });

  const TESTERS = ['npm test', 'npm test --', 'npm run build', 'npm run build --', 'pnpm test']
    .concat(['vitest', 'jest', 'mocha', 'eslint', 'pytest', 'go test', 'cargo test', 'mvn test'])
    .concat(['dotnet test', 'gradle test', 'make test', 'prettier', 'oxlint', 'ruff check']);
  prop.prop([
    fc.constantFrom(...TESTERS),
    fc.constantFrom('--', '-').chain((d) => fc.stringMatching(/^zq[a-z]{1,8}$/).map((n) => d + n)),
    fc.constantFrom('', '=evil', ' evil'),
    fc.boolean(),
  ])('知らないオプションは、どの道具でも、どう書いても確認する', (tool, name, value, last) => {
    const usual = tool.startsWith('n') ? '' : ' src';
    expect(
      why(last ? `${tool}${usual} ${name}${value}` : `${tool} ${name}${value}`),
    ).not.toBeNull();
  });
});

describe('自動承認の判断', () => {
  test.each(WHY)('理由を伝える: %#', (command, reason) => {
    expect(why(command)).toContain(reason);
  });
  test.each(NEAR)('似ていても確認する: %j', (command) => {
    expect(why(command)).toEqual(expect.any(String));
  });

  test.each(FINE)('通す: %s', (command) => {
    expect(why(command)).toBeNull();
  });
  test.each(ASK)('確認する: %j', (command) => {
    expect(why(command)).toEqual(expect.any(String));
  });

  test('シェルによって別のプログラムになる名前は、別名でない書き方を伝える', () => {
    expect(why('sls foo src/a.ts')).toContain('Select-String');
    expect(why('ni src/new.ts')).toContain('New-Item');
    // 調査だけの作業でも、同じ理由で確認する
    expect(why('sls foo src/a.ts', true)).toContain('Select-String');
    // 別名でない書き方は、今までどおり通す
    expect(why('Select-String foo src/a.ts')).toBeNull();
    expect(why('New-Item src/new.ts')).toBeNull();
    // 別名として読んでも確認が要る時は、その理由を伝える
    expect(why('sls foo ../out/a')).toBe(why('Select-String foo ../out/a'));
    expect(why('ni a -Force')).toBe(why('New-Item a -Force'));
    expect(why('ni a -Force')).not.toContain('New-Item');
    // どのオブジェクトにもある名前を、2つの読み方がある名前と取り違えない
    for (const name of ['constructor', 'toString', 'hasOwnProperty']) {
      expect(twinOf(name)).toBeNull();
      expect(why(`${name} a`)).toContain('知らないコマンド');
    }
  });

  prop.prop([
    fc.constantFrom(...Object.keys(TWINS)),
    fc.array(fc.oneof(relPath, fc.constantFrom('deploy', '-Pattern', 'foo', '-g', 'vite', '.')), {
      maxLength: 4,
    }),
    fc.boolean(),
  ])('シェルによって別のプログラムになる名前は、何を付けても通さない', (name, args, reading) => {
    expect(why([name, ...args].join(' '), reading)).not.toBeNull();
  });

  prop.prop([
    fc.constantFrom(...FINE),
    fc.constantFrom(...ASK.filter((c) => c.trim() !== '' && !/^[&|>]/.test(c))),
    fc.constantFrom(' && ', '; ', ' || ', '\n', ' | '),
    fc.boolean(),
  ])('通すものとつなげても、確認するものは確認する', (good, bad, link, first) => {
    // cdは、後ろのコマンドの場所を変えるので除く
    fc.pre(!good.startsWith('cd'));
    // 途中で切れた「npm test &&」は、次の行に続きがあれば、1つの正しいコマンドになる
    fc.pre(!(first && link === '\n' && /[&|]\s*$/.test(bad)));
    expect(why(first ? bad + link + good : good + link + bad)).not.toBeNull();
  });

  prop.prop([fc.string({ maxLength: 30, unit: 'binary' })])(
    'どんな文でも、例外を出さずに答える',
    (text) => {
      const r = why(text);
      expect(r === null || r.length > 0).toBe(true);
    },
  );

  prop.prop([relPath, fc.integer({ min: 1, max: 4 }), fc.constantFrom('/', '\\')])(
    '上へ出る場所と絶対の場所は、どの読み方でも確認する',
    (rel, up, slash) => {
      const outside = `${`..${slash}`.repeat(up)}よそ${slash}${rel}`;
      for (const c of [
        `cat ${outside}`,
        `cat "${outside}"`,
        `cp src/a ${outside}`,
        `ls > ${outside}`,
      ]) {
        expect(why(c)).not.toBeNull();
      }
      expect(
        why(`cat ${path.join(out, rel).includes(' ') ? '/tmp/x' : path.join(out, rel)}`),
      ).not.toBeNull();
      expect(why(`cat sub${slash}..${slash}..${slash}${rel}`)).not.toBeNull();
    },
  );

  prop.prop([relPath])('中の場所は通す', (rel) => {
    fc.pre(!rel.split('/').some((p) => p.startsWith('-')));
    expect(why(`cat ${rel}`)).toBeNull();
    expect(why(`cat "${rel}"`)).toBeNull();
    expect(why(`cat ../${rel}`, false, path.join(root, 'sub'))).toBeNull();
  });

  test('調査だけの作業では、読むものだけを通す', () => {
    for (const c of ['ls', 'cat src/a.ts', 'git log', 'git status', 'echo a', 'rg foo src']) {
      expect(why(c, true)).toBeNull();
    }
    for (const c of [
      'npm test',
      'git add -A',
      'mkdir a',
      'echo a > b',
      './x.ps1',
      'tee a',
      'node a.js',
      'rm a',
    ]) {
      expect(why(c, true)).not.toBeNull();
    }
  });
});

describe('コマンドの読み取り', () => {
  test('つなぎ方、引用符、出力先', () => {
    expect(parseCommand('a "b c" && d --x="e f" > g; h 2>&1 | i')).toEqual({
      ok: true,
      commands: [
        {
          link: '',
          words: [
            { text: 'a', quoted: false },
            { text: 'b c', quoted: true },
          ],
          writes: [],
        },
        {
          link: '&&',
          words: [
            { text: 'd', quoted: false },
            { text: '--x=e f', quoted: true },
          ],
          writes: [{ text: 'g', quoted: false }],
        },
        { link: ';', words: [{ text: 'h', quoted: false }], writes: [] },
        { link: '|', words: [{ text: 'i', quoted: false }], writes: [] },
      ],
    });
    expect(parseCommand('x'.repeat(5000)).ok).toBe(false);
  });
});

const run = (rawInput: Record<string, unknown>, more = {}): Record<string, unknown> => ({
  kind: 'execute',
  title: 'x',
  rawInput,
  ...more,
});
const edit = (p: string, kind = 'edit'): Record<string, unknown> => ({
  kind,
  rawInput: { path: p },
});
describe('許可の判断との組み合わせ', () => {
  const on = { root, auto: true };
  test('オンの時だけ通し、プッシュはいつも拒否する', () => {
    expect(judge(run({ command: 'npm test' }), { root })).toMatchObject({ auto: null });
    expect(judge(run({ command: 'npm test' }), on)).toEqual({ auto: 'allow', note: AUTO });
    expect(judge(run({ command: 'git push' }), on)).toMatchObject({ auto: 'reject' });
    expect(judge(run({ command: 'npm test && git push' }), on)).toMatchObject({ auto: 'reject' });
    // メッセージの中の言葉は、プッシュとは違う
    expect(judge(run({ command: 'git commit -m "push の説明"' }), on)).toMatchObject({
      auto: 'allow',
    });
    expect(judge(run({ command: 'git commit -m "push の説明"' }), { root })).toMatchObject({
      auto: null,
      care: [],
    });
  });
  test('対象外の理由を見せる', () => {
    const v = judge(run({ command: 'rm -r src' }), on);
    expect(v.auto === null && v.care[0]).toMatch(/^自動承認の対象外です。.*削除/);
    expect(v.auto === null && v.care).toHaveLength(1);
  });
  test('つないだコマンドは、それぞれの理由を1回ずつ見せる', () => {
    const v = judge(run({ command: 'npm test && foo && rm a; foo; ssh x' }), { root });
    expect(v).toEqual({
      auto: null,
      care: [
        expect.stringContaining('「foo」'),
        expect.stringContaining('削除'),
        expect.stringContaining('外部との通信'),
      ],
    });
  });
  const pieces = fc.constantFrom(...FINE, ...ASK, 'foo', 'pnpm install');
  prop.prop([
    fc.array(pieces, { minLength: 1, maxLength: 3 }).map((all) => all.join(' && ')),
    fc.boolean(),
    fc.boolean(),
  ])('オンで通すものと、オフで注意を出さないものは、いつも同じ', (command, reading, noBackup) => {
    const scope = { root, noBackup, edits: reading ? ('read' as const) : ('free' as const) };
    const off = judge(run({ command }), scope);
    const auto = judge(run({ command }), { ...scope, auto: true });
    if (off.auto !== null) {
      expect(auto).toEqual(off);
      return;
    }
    expect(auto.auto === 'allow').toBe(off.care.length === 0);
    // 注意を出すものは、前に覚えていても通さない
    const again = judge(run({ command }), { ...scope, remember: [command] });
    expect(again.auto === 'allow').toBe(off.care.length === 0);
  });
  test('全文や始める場所が分からなければ確認する', () => {
    expect(judge(run({}, { title: 'npm test' }), on).auto).toBeNull();
    expect(judge(run({ command: ['npm', 'test'] }), on).auto).toBeNull();
    expect(judge(run({ command: 'npm test', cwd: out }), on).auto).toBeNull();
    expect(judge(run({ command: 'npm test', working_dir: 1 }), on).auto).toBeNull();
    expect(
      judge(run({ command: 'cat ../../out/a', cwd: path.join(root, 'sub') }), on).auto,
    ).toBeNull();
    expect(judge(run({ command: 'cat ../src/a', cwd: path.join(root, 'sub') }), on).auto).toBe(
      'allow',
    );
    expect(judge(run({ command: 'npm test', cwd: root }), on).auto).toBe('allow');
    expect(judge(run({ command: 'npm test', env: { PATH: 'x' } }), on).auto).toBeNull();
  });
  test('コマンドでないもの', () => {
    const main = { ...on, edits: 'ask' as const };
    expect(judge(edit('src/a'), main)).toEqual({ auto: 'allow', note: AUTO });
    expect(judge(edit('src/a'), { root, edits: 'ask' }).auto).toBeNull();
    expect(judge(edit('src/a', 'delete'), on).auto).toBeNull();
    expect(judge(edit('../out/a'), on).auto).toBeNull();
    expect(judge(edit('.kiro/a'), on).auto).toBeNull();
    expect(judge({ kind: 'other', title: '何か' }, on).auto).toBeNull();
    expect(judge({ kind: 'fetch', rawInput: { path: 'src/a' } }, on).auto).toBeNull();
    expect(judge(edit('src/a'), { ...on, edits: 'read' }).auto).toBe('reject');
  });
});

describe('元に戻せないフォルダ', () => {
  test('変更前のバックアップを作れなかった編集は、自動承認でも確認する', () => {
    const file = path.join(root, 'package.json');
    const tool = { kind: 'edit', title: 'write', rawInput: { path: file } };
    const scope = { root, edits: 'ask', auto: true } as const;
    const range = { ...RANGES.most.range, loss: 'ask' as const };
    expect(judge(tool, scope).auto).toBe('allow');
    for (const more of [{}, { range }]) {
      const got = judge(tool, { ...scope, noBackup: true, ...more });
      expect(got.auto).toBeNull();
      expect(JSON.stringify(got)).toContain('元に戻せません');
    }
    // 元に戻せない操作まで任せた範囲では、利用者が選んだとおりにする
    const free = { ...range, loss: 'allow' as const };
    expect(judge(tool, { ...scope, noBackup: true, range: free }).auto).toBe('allow');
  });
  test.each(['cp a.txt b.txt', 'mv a.txt b.txt', 'echo x > a.txt', 'Set-Content a.txt x'])(
    '%s は、上書きできるので確認する',
    (c) => {
      expect(why(c)).toBeNull();
      expect(lossy(c)).toContain('元に戻せません');
    },
  );
  test.each([
    'cat a.txt',
    'mkdir b',
    'md b',
    'New-Item b.txt',
    'touch b.txt',
    'Add-Content a.txt x',
    'ac a.txt x',
    'npm test',
    'git status',
  ])('%s は、そのまま通す', (c) => {
    expect(lossy(c)).toBeNull();
  });
});
