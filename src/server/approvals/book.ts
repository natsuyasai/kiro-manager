// 利用者が決めた、許可のルールの保存と、ツールの許可の設定（Kiroのpermissions.yaml、Claude Codeのsettings.json）からの取り込み。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NO_RULES, ruleName, ruleProblem, RULES_MAX } from '../../shared/rules.ts';
import { rangeOf } from '../../shared/range.ts';
import type {
  OpResults,
  Ops,
  RuleBody,
  RuleFile,
  RulePreview,
  RuleSet,
  RuleTarget,
} from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad, must } from '../common/errors.ts';
import type { Json } from '../common/json.ts';
import { foldPath, WIN } from '../common/proc.ts';
import { now } from '../common/values.ts';
import { claudeHome } from '../agents/claude/home.ts';
import { kiroHome } from '../agents/kiro/home.ts';
import type { Parts } from '../parts.ts';
import { badPath, homeDir, plainPath } from '../projects/place.ts';
import { readClaudeRules } from './claude-file.ts';
import { readKiroRules } from './kiro-file.ts';
import { AUTO, judge } from './policy.ts';
import type { Verdict } from './policy.ts';
import { literally } from './rules.ts';
import type { Placed } from './rules.ts';

const NAME = 'permissions.yaml';
const MAX_BYTES = 512 * 1024;
const MAX_WORKSPACES = 300;

type Home = string | null;

/** 広すぎる許可で、確認なしに動くようになるものの例 */
export const WIDE_EXAMPLES: readonly [RuleTarget, string][] = [
  ['shell', 'rm -r src'],
  ['shell', 'Remove-Item src -Recurse'],
  ['shell', 'git reset --hard'],
  ['shell', 'npm publish'],
  ['shell', 'npm install left-pad'],
  ['shell', 'curl -O https://example.com/a'],
  ['shell', 'pip install a'],
  ['shell', 'bash up.sh'],
  ['shell', 'pwsh -File up.ps1'],
  ['shell', 'node -e 1'],
  ['shell', 'python -c 1'],
  ['shell', 'cmd /c rd /s /q src'],
  ['shell', 'sh -c "rm -rf src"'],
  ['shell', 'pwsh -Command "Remove-Item src -Recurse"'],
  ['shell', 'pnpm exec rimraf src'],
  ['shell', 'npx rimraf src'],
  ['shell', 'env A=1 rm -r src'],
  ['shell', 'xargs node -e 1'],
  ['shell', 'docker run -v .:/w alpine rm -rf /w'],
  ['fs_write', '.bashrc'],
  ['fs_read', '.ssh/config'],
];

const toolOf = (target: RuleTarget, text: string): Json => {
  if (target === 'fs_read' || target === 'filesystem')
    return { kind: 'read', rawInput: { path: text } };
  if (target === 'fs_write') return { kind: 'edit', rawInput: { path: text } };
  if (target === 'web_fetch') return { kind: 'fetch', rawInput: { url: text } };
  if (target === 'web_search')
    return { _meta: { kiro: { toolName: 'web_search' } }, rawInput: { query: text } };
  return { kind: 'execute', rawInput: { command: text } };
};

const place = (rules: readonly RuleBody[], of: Placed['of']): Placed[] =>
  rules.map((r) => ({ id: '', ...r, of }));

const stampOf = (text: string): string => createHash('sha256').update(text).digest('hex');

function readText(file: string): string | null {
  try {
    const { size } = fs.statSync(file);
    return size > MAX_BYTES ? null : fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

/** Kiroが自分でこのファイルを使った時に、プッシュを確認なしで動かすか */
export function letsPush(text: string): boolean {
  const read = readKiroRules(text);
  if (!read.ok) return false;
  const rules = place(read.rules, 'app');
  const all = read.policies.includes('allow-all');
  return ['git push', 'git push origin main'].some(
    (c) =>
      (all || literally(rules, 'allow', c)) &&
      !literally(rules, 'deny', c) &&
      !literally(rules, 'ask', c),
  );
}

/** Claude Codeの設定ファイルか。名前で見分ける */
const isClaudeFile = (file: string): boolean => /\.json$/i.test(file);

type Parsed =
  | { ok: true; rules: RuleBody[]; unusable: RulePreview['unusable'] }
  | { ok: false; why: string };

/** ファイルの種類に合わせて読む */
function parse(file: string, text: string): Parsed {
  if (!isClaudeFile(file)) return readKiroRules(text);
  const dir = path.dirname(file);
  const user = foldPath(dir) === foldPath(claudeHome());
  return readClaudeRules(text, { where: user ? 'user' : 'folder', dir, windows: WIN });
}

const trim = (list: readonly string[]): string[] => [...new Set(list.map((p) => p.trim()))];

export class RuleBook {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  setOf(project: Home): RuleSet {
    if (project !== null) return this.#core.projectOf(project).ruleSet ?? NO_RULES;
    const { rules, sources } = this.#core.store.get('rules', 'app') ?? NO_RULES;
    return { rules, sources };
  }

  #save(project: Home, set: RuleSet): void {
    must(
      set.rules.length <= RULES_MAX,
      `ルールは${RULES_MAX}件までです。使わないものを消してください。`,
    );
    if (project === null) this.#core.store.put('rules', { id: 'app', ...set });
    else this.#core.setProject(this.#core.projectOf(project), { ruleSet: set });
    this.#core.touch();
  }

  /** この操作に使うルール。プロジェクトのものと、アプリ全体のもの */
  rulesFor(project: Home): Placed[] {
    const own = project === null ? NO_RULES : this.setOf(project);
    return [...place(own.rules, 'project'), ...place(this.setOf(null).rules, 'app')];
  }

  /** 足すと、確認なしで動くようになるものの例 */
  #wide(project: Home, added: readonly RuleBody[], skip: (r: Placed) => boolean): string[] {
    const before = this.rulesFor(project).filter((r) => !skip(r));
    const after = [...place(added, project === null ? 'app' : 'project'), ...before];
    // 今あるファイルに左右されないよう、どのワークスペースでもない所で比べる
    const root = this.#core.options.data;
    const passes = (rules: Placed[], target: RuleTarget, text: string): boolean => {
      const what = target === 'shell' ? text : path.join(homeDir(), text);
      return judge(toolOf(target, what), { root, rules }).auto === 'allow';
    };
    return WIDE_EXAMPLES.filter(
      ([target, text]) => passes(after, target, text) && !passes(before, target, text),
    ).map(([target, text]) =>
      target === 'shell' ? text : `${target === 'fs_write' ? '書き込み' : '読み取り'} ~/${text}`,
    );
  }

  saveRule({ project, id, rule, sure }: Ops['saveRule']): OpResults['saveRule'] {
    const set = this.setOf(project);
    const next: RuleBody = { ...rule, match: trim(rule.match), exclude: trim(rule.exclude) };
    const bad = ruleProblem(next);
    must(bad === null, bad ?? '', 'match');
    const old = id === null ? null : set.rules.find((r) => r.id === id);
    must(old !== undefined, 'このルールは、もうありません。');
    const wide = this.#wide(project, [next], (r) => r.id === id);
    if (wide.length > 0 && !sure) return { saved: false, wide };
    // 書き直したルールは、取り込んだものではなく、自分のルールになる
    if (old !== null)
      this.#save(project, {
        ...set,
        rules: set.rules.map((r) => (r.id === old.id ? { id: old.id, ...next } : r)),
      });
    else if (!set.rules.some((r) => ruleName(r) === ruleName(next)))
      this.#save(project, { ...set, rules: [...set.rules, { id: this.#newId(), ...next }] });
    return { saved: true, wide };
  }

  /** 足すと、確認なしで動くようになるものの例 */
  widensBy(project: Home, rules: readonly RuleBody[]): string[] {
    return this.#wide(project, rules, () => false);
  }
  /** まだないルールだけを足し、足した数を返す */
  add(project: Home, rules: readonly RuleBody[]): number {
    const set = this.setOf(project);
    const fresh = rules
      .map((r) => ({ ...r, match: trim(r.match), exclude: trim(r.exclude) }))
      .filter((r) => !set.rules.some((x) => ruleName(x) === ruleName(r)));
    if (fresh.length > 0)
      this.#save(project, {
        ...set,
        rules: [...set.rules, ...fresh.map((r) => ({ id: this.#newId(), ...r }))],
      });
    return fresh.length;
  }

  #newId(): string {
    return `r${this.#core.store.next('rule')}`;
  }

  dropRule({ project, id }: Ops['dropRule']): void {
    const set = this.setOf(project);
    const rules = set.rules.filter((r) => r.id !== id);
    must(rules.length < set.rules.length, 'このルールは、もうありません。');
    // 1つも残っていない取り込み元は、もう見張らない
    const sources = set.sources.filter((s) => rules.some((r) => r.source === s.file));
    this.#save(project, { rules, sources });
  }

  /** Claude Codeがいつも読む所にあるファイル。利用者全体の設定と、プロジェクトとワークスペースのフォルダの設定 */
  #claudeFiles(project: Home): string[] {
    const real = !this.#core.options.practice || process.env['CLAUDE_CONFIG_DIR'] !== undefined;
    const dirs =
      project === null
        ? []
        : [this.#core.projectOf(project), ...this.#core.placesOf(project)]
            .slice(0, MAX_WORKSPACES)
            .map((x) => path.join(x.dir, '.claude'));
    return [...(real ? [claudeHome()] : []), ...dirs]
      .flatMap((d) => ['settings.json', 'settings.local.json'].map((f) => path.join(d, f)))
      .filter((f) => fs.existsSync(f));
  }

  /** 今使うツールが、いつも読む所にあるファイル */
  #known(project: Home): string[] {
    if (this.#core.toolOf({}) === 'claude') return this.#claudeFiles(project);
    // 練習では、利用者の本物の設定を読まない
    if (this.#core.options.practice && process.env['KIRO_HOME'] === undefined) return [];
    const home = kiroHome();
    const roots = path.join(home, 'workspace-roots');
    let dirs: string[] = [];
    try {
      dirs = fs.readdirSync(roots).slice(0, MAX_WORKSPACES);
    } catch {
      // ワークスペースごとの設定は、まだない
    }
    return [
      path.join(home, 'settings', NAME),
      ...dirs.map((d) => path.join(roots, d, NAME)),
    ].filter((f) => fs.existsSync(f));
  }

  findRules({ project }: Ops['findRules']): OpResults['findRules'] {
    const { sources } = this.setOf(project);
    const known = this.#known(project);
    const more = sources
      .map((s) => s.file)
      .filter((f) => !known.some((k) => foldPath(k) === foldPath(f)));
    return {
      files: [...known, ...more].map((file): RuleFile => {
        const text = readText(file);
        const old = sources.find((s) => foldPath(s.file) === foldPath(file));
        const same = text !== null && old?.stamp === stampOf(text);
        return {
          file,
          state: text === null ? 'gone' : old === undefined ? 'new' : same ? 'same' : 'changed',
          // Claude Codeの操作は、設定で許可されていても、先にこのアプリが判断する
          pushes: text !== null && known.includes(file) && !isClaudeFile(file) && letsPush(text),
        };
      }),
    };
  }

  #read(typed: string): { file: string; text: string } {
    const plain = plainPath(typed);
    const bad = badPath(plain);
    if (bad !== null) throw new Bad(bad, 'file');
    must(
      /\.(ya?ml|json)$/i.test(plain),
      'Kiroのpermissions.yaml（.yaml か .yml）か、Claude Codeのsettings.json（.json）を指定してください。',
      'file',
    );
    const file = path.resolve(plain);
    const text = readText(file);
    if (text === null)
      throw new Bad(
        'ファイルを読めません。パスと、512KBまでの大きさかを確認してください。',
        'file',
      );
    return { file, text };
  }

  readRules({ project, file: typed }: Ops['readRules']): RulePreview {
    const { file, text } = this.#read(typed);
    const read = parse(file, text);
    const mine = (r: { source?: string }): boolean => r.source === file;
    return {
      file,
      stamp: stampOf(text),
      bad: read.ok ? '' : read.why,
      rules: read.ok ? read.rules : [],
      unusable: read.ok ? read.unusable : [],
      wide: read.ok ? this.#wide(project, read.rules, mine) : [],
      replaces: this.setOf(project).rules.filter(mine).length,
    };
  }

  importRules({ project, file: typed, stamp }: Ops['importRules']): OpResults['importRules'] {
    const { file, text } = this.#read(typed);
    if (stampOf(text) !== stamp) return { changed: true };
    const read = parse(file, text);
    if (!read.ok) throw new Bad(`取り込めません。${read.why}。`, 'file');
    const { rules, sources } = this.setOf(project);
    this.#save(project, {
      rules: [
        ...rules.filter((r) => r.source !== file),
        ...read.rules.map((r) => ({ id: this.#newId(), ...r, source: file })),
      ],
      sources: [...sources.filter((s) => s.file !== file), { file, stamp, at: now() }],
    });
    return { changed: false };
  }

  /** 実行せずに、プロジェクトのフォルダで求められた時の答えを出す */
  tryRule({ project, target, text }: Ops['tryRule']): OpResults['tryRule'] {
    must(text.trim() !== '', '試すものを入力してください。', 'text');
    const p = this.#core.projectOf(project);
    const v: Verdict = judge(toolOf(target, text.trim()), {
      root: p.dir,
      cwd: p.dir,
      rules: this.rulesFor(project),
      own: this.#core.options.data,
      auto: this.#parts.permits.autoOn.has(project),
      range: rangeOf(p),
      // プロジェクトのフォルダは、作業用コピーではない。何も変えないコマンドは、本当の求めと同じに通す
      copy: false,
      calm: true,
    });
    if (v.auto === 'reject') return { effect: 'deny', why: [v.note] };
    if (v.auto === 'allow') {
      const plain = v.note === '自動' ? 'フォルダの中の、通常のファイルの操作です' : v.note;
      return { effect: 'allow', why: [plain === AUTO ? '自動承認で許可します' : plain] };
    }
    const known = v.care.some((c) => c.includes('ルール'));
    return { effect: 'ask', why: [...(known ? [] : ['合うルールがありません']), ...v.care] };
  }
}
