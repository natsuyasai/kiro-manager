// 自動で通してよいオプションの一覧。ここにないものは、すべて確認する。
// 別のプログラムやファイルを読み込ませるもの、出力先を消すもの、外と通信するものは載せない。
// 「名前=a|b」は、書いてある値の時だけ通す。値にファイルやパッケージの名前も書けるため。
import type { Word } from './shell.ts';

type Spec = ReadonlyMap<string, ReadonlySet<string> | null>;

const spec = (text: string): Spec =>
  new Map(
    text
      .trim()
      .split(/\s+/)
      .map((one) => {
        const [name = '', values] = one.split('=');
        return [name, values === undefined ? null : new Set(values.split('|'))];
      }),
  );

const RUNNER = `--bail --coverage --no-coverage --silent --passWithNoTests --maxWorkers --shard
  --testNamePattern --update --version --verbose --color --no-color -t -u -v`;

const OPTIONS: Readonly<Record<string, Spec>> = {
  tsc: spec(`-p --project -b --build --noEmit --pretty --strict --version -v --incremental
    --skipLibCheck --outDir --declaration --sourceMap --target --module --listFiles
    --noEmitOnError --emitDeclarationOnly -w --watch`),
  eslint: spec(`--fix --fix-dry-run --ext --quiet --max-warnings --cache --ignore-pattern
    --no-error-on-unmatched-pattern --report-unused-disable-directives --color --no-color
    --version -v -f=stylish|json|html --format=stylish|json|html`),
  prettier: spec(`--check -c --write -w -l --list-different --ignore-unknown -u --cache
    --log-level --no-error-on-unmatched-pattern --single-quote --no-semi --tab-width
    --print-width --trailing-comma --no-config --version`),
  vitest: spec(`${RUNNER} --run --globals --changed --retry --testTimeout --hideSkippedTests
    --project --no-file-parallelism --typecheck --coverage.enabled --watch=false|true
    --reporter=default|dot|verbose|json|tap|junit|basic|tree|github-actions
    --environment=node|jsdom|happy-dom`),
  jest: spec(`${RUNNER} --testPathPattern --testPathPatterns --ci --runInBand -i -b --watchAll
    --onlyChanged -o -w --updateSnapshot --no-cache --forceExit --detectOpenHandles --json
    --findRelatedTests --listTests`),
  mocha: spec(`-g --grep -f --fgrep -b --bail -t --timeout --recursive -i --invert --exit
    -c --color --no-color --retries --parallel -j --jobs --check-leaks --version -V
    -R=spec|dot|min|json|tap|list --reporter=spec|dot|min|json|tap|list`),
  oxlint: spec(`--fix -D -W -A --deny --warn --allow --quiet --deny-warnings --max-warnings
    --type-aware --type-check --threads --version -V --tsconfig
    -f=default|json|unix|github|stylish --format=default|json|unix|github|stylish`),
  oxfmt: spec(`--check --write --list-different --threads --no-error-on-unmatched-pattern
    --version -V`),
  biome: spec(`--write --fix --unsafe --max-diagnostics --staged --changed --error-on-warnings
    --diagnostic-level --formatter-enabled --linter-enabled --verbose`),
  pytest: spec(`-q -v -x -s -l -k -m --maxfail --tb --lf --last-failed --ff --failed-first --sw
    --stepwise --durations --collect-only --co --no-header --no-summary --color --cov
    --cov-branch --cov-fail-under --disable-warnings --version -V --exitfirst --verbose
    --quiet -n -ra -rA -rf -rs -rx`),
  unittest: spec('-v --verbose -q --quiet -f --failfast -b --buffer -k -s -p -t --locals'),
  ruff: spec(`--fix --diff --check --select --ignore --extend-select --line-length -q --quiet
    -v --verbose --unsafe-fixes --no-cache --preview --output-format --show-files
    --statistics -e --exit-zero --exclude --target-version`),
  mypy: spec(`--strict --ignore-missing-imports -p --package -m --module -v --no-incremental
    --show-error-codes --pretty --python-version --follow-imports --check-untyped-defs
    --disallow-untyped-defs --warn-unused-ignores --no-error-summary --version`),
  black: spec(`--check --diff -l --line-length -q --quiet -v --verbose -t --target-version -S
    --skip-string-normalization --fast --safe --include --exclude --version`),
  rspec: spec(`-e --example --fail-fast --only-failures --next-failure -b --backtrace -t --tag
    --seed --order --color --no-color --dry-run -v --version -fd -fp
    -f=progress|documentation|json|failures|p|d|j --format=progress|documentation|json|failures|p|d|j`),
  phpunit: spec(`--filter --testsuite --group --exclude-group --testdox --colors
    --stop-on-failure --stop-on-error --stop-on-defect --no-coverage --list-tests -v --verbose
    --debug --version --order-by`),
  ctest: spec(`-R -E -L -LE -V -VV -N -j --parallel --output-on-failure --test-dir -C
    --build-config --timeout --rerun-failed --progress --stop-on-failure -Q --quiet
    --version --repeat`),
  dotnet: spec(`-c --configuration -f --framework -v --verbosity --no-restore --no-build
    --filter --nologo -r --runtime --blame --list-tests --project --logger=trx|console|html
    --verify-no-changes --include --exclude --severity --version`),
  cargo: spec(`--all --workspace --release -r --all-targets --all-features --features -F
    --no-default-features -p --package --bin --lib --bins --tests --test --example --examples
    --benches --doc --no-run --no-fail-fast --locked --offline --frozen -q --quiet -v -vv
    --verbose -j --jobs --message-format --check --exclude --keep-going --fix --allow-dirty
    --allow-staged --version --profile --manifest-path --nocapture --test-threads --ignored
    --include-ignored --exact --show-output --skip -D -W -A -Dwarnings`),
  go: spec(`-v -run -count -race -cover -short -timeout -bench -benchmem -parallel -failfast
    -json -p -tags -o -n -x -a -trimpath -coverprofile -covermode -shuffle -list -skip -cpu
    -mod=mod|vendor|readonly`),
  mvn: spec(`-q --quiet -B --batch-mode -e --errors -X --debug -o --offline -ntp
    --no-transfer-progress -am -fae -ff -DskipTests -Dtest -v --version`),
  gradle: spec(`-q --quiet -i --info -s --stacktrace -S -d --debug --offline --no-daemon
    --daemon --parallel --console --continue --warning-mode --build-cache --rerun-tasks -x
    --tests -v --version`),
  make: spec(`-j -k --keep-going -s --silent --quiet -n --dry-run -B --always-make --version`),
  /** スクリプトの先で、どの道具に渡るか分からないもの。どの道具でも害のないものだけ */
  script: spec(`--bail --silent --verbose --run --fix --check --write --quiet --coverage
    --no-coverage --testNamePattern --testPathPattern --testPathPatterns --grep --filter
    --runInBand --updateSnapshot --update --ci --passWithNoTests --maxWorkers --shard
    --max-warnings --timeout --color --no-color --project --mode --noEmit --release --version
    --help -t -u -v -q --watch=false --reporter=default|dot|verbose|json|spec|list|line`),
};

/** 「-xvs」のように、まとめて書ける文字 */
const JOINED: Readonly<Record<string, RegExp>> = {
  pytest: /^-[qvxsl]+$/,
  unittest: /^-[vqfb]+$/,
  black: /^-[qvS]+$/,
};
const COUNT: ReadonlySet<string> = new Set(['make', 'cargo', 'ctest', 'pytest']);

/** すべてのオプションが、一覧にあるものか */
export function knownOptions(tool: string, words: readonly Word[]): boolean {
  const list = OPTIONS[tool];
  if (list === undefined) return false;
  return words.every(({ text }, i) => {
    if (!text.startsWith('-') || text === '-' || text === '--') return true;
    const eq = text.indexOf('=');
    const written = eq === -1 ? text : text.slice(0, eq);
    // goは「--run」も「-run」と同じに読む
    const name = tool === 'go' ? written.replace(/^--/, '-') : written;
    const values = list.get(name);
    if (values === null) return true;
    if (values !== undefined) {
      return values.has((eq === -1 ? words[i + 1]?.text : text.slice(eq + 1)) ?? '');
    }
    return JOINED[tool]?.test(text) === true || (COUNT.has(tool) && /^-[jn]\d+$/.test(text));
  });
}

/** 省略した書き方も含めて、避けたい長いオプションか。GitやGNUの道具は「--output」を「--outp」とも読む */
export function mayBe(text: string, names: readonly string[]): boolean {
  if (!/^--[^=]/.test(text)) return false;
  const [name = ''] = text.split('=');
  return names.some((n) => n.startsWith(name) || name.startsWith(n));
}
