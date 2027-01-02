// Claude Codeの言葉の訳し方と、始め方。ツールの選び方。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fc, test as prop } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { argsFor } from '../../src/server/agents/claude/tool.ts';
import {
  breakdownIn,
  failureOf,
  guarded,
  handedBack,
  isDelegate,
  modelsIn,
  resultText,
  stopOf,
  toolOf,
} from '../../src/server/agents/claude/translate.ts';
import { filesOf, isCommand, judge } from '../../src/server/approvals/policy.ts';
import type { Placed } from '../../src/server/approvals/rules.ts';
import { asJson, parseJson } from '../../src/server/common/json.ts';
import { WIN } from '../../src/server/common/proc.ts';
import { FIRST_TOOL, hooksOn, isTool, TOOL_IDS, toolFor, TOOLS } from '../../src/shared/tools.ts';
import { costText, totalCost } from '../../src/shared/usage.ts';
import { relPath } from './arbitraries.ts';

const root = path.resolve('/work/here');
const none = { root, cwd: root, exists: (): boolean => false };
const KNOWN = [
  'Bash',
  'PowerShell',
  'Read',
  'Glob',
  'Grep',
  'Write',
  'Edit',
  'NotebookEdit',
  'WebFetch',
  'WebSearch',
  'Skill',
];

const web = (toolName: string): object => ({ _meta: { kiro: { toolName } } });
const said = (name: string, input: object): object => toolOf(name, asJson(input), none);

describe('操作の訳し方', () => {
  prop.prop([relPath, fc.constantFrom('Write', 'Edit', 'NotebookEdit')])(
    '書き込むファイルは、相対でも絶対でも、判断に同じ場所で届く',
    (rel, name) => {
      const full = path.join(root, rel);
      const key = name === 'NotebookEdit' ? 'notebook_path' : 'file_path';
      for (const p of [rel, full]) {
        const tool = toolOf(name, { [key]: p }, none);
        expect(tool['kind']).toBe('edit');
        expect(filesOf(tool)).toEqual([full]);
      }
    },
  );
  prop.prop([fc.string(), fc.dictionary(fc.string(), fc.jsonValue())])(
    '知らない道具は、種類の分からない操作になり、必ず確認する',
    (name, input) => {
      fc.pre(!KNOWN.includes(name));
      const tool = toolOf(name, asJson(input), none);
      expect(tool['kind']).toBe('other');
      expect(judge(tool, { root, calm: true, auto: true, edits: 'free' }).auto).toBeNull();
    },
  );
  prop.prop([fc.constantFrom('Bash', 'PowerShell'), fc.string()])(
    'コマンドは、渡された文のまま判断に届く',
    (name, command) => {
      const tool = toolOf(name, { command, dangerouslyDisableSandbox: true }, none);
      expect(isCommand(tool)).toBe(true);
      expect(tool['rawInput']).toEqual({ command, dangerouslyDisableSandbox: true });
    },
  );
  test('決まった道具は、判断が使う形にそのまま訳す', () => {
    const at = path.join(root, 'src', 'a.ts');
    const edit = { oldText: 'x', newText: 'y' };
    expect(said('Read', { file_path: at })).toEqual({
      title: '読む a.ts',
      kind: 'read',
      rawInput: { path: at },
    });
    for (const name of ['Glob', 'Grep']) {
      expect(said(name, { pattern: '*.ts' })).toEqual({
        title: '探す *.ts',
        kind: 'search',
        rawInput: { pattern: '*.ts', path: root },
      });
      expect(filesOf(asJson(said(name, { pattern: 'x', path: '../out' })))).toEqual([
        path.resolve(root, '../out'),
      ]);
    }
    expect(said('Edit', { file_path: at, old_string: 'x', new_string: 'y' })).toEqual({
      title: '編集 a.ts',
      kind: 'edit',
      rawInput: { path: at },
      content: [{ type: 'diff', path: at, ...edit }],
    });
    expect(said('Write', { file_path: at, content: 'y' })).toEqual({
      title: '編集 a.ts',
      kind: 'edit',
      rawInput: { path: at },
      content: [{ type: 'diff', path: at, oldText: null, newText: 'y' }],
    });
    expect(said('NotebookEdit', { notebook_path: at, new_source: 'y' })).toEqual(
      said('Write', { file_path: at, content: 'y' }),
    );
    const url = 'https://example.com/';
    expect(said('WebFetch', { url })).toEqual({
      title: 'Webのページを読む',
      kind: 'fetch',
      rawInput: { url },
      ...web('web_fetch'),
    });
    expect(said('WebSearch', { query: 'q' })).toEqual({
      title: 'Webで探す',
      kind: 'fetch',
      rawInput: { query: 'q' },
      ...web('web_search'),
    });
    expect(said('Bash', { command: 'ls' })).toEqual({
      title: 'ls',
      kind: 'execute',
      rawInput: { command: 'ls' },
    });
  });
  const place = fs.mkdtempSync(path.join(os.tmpdir(), 'search-'));
  fs.mkdirSync(path.join(place, 'src'));
  const looks = (name: string, input: object, rules: Placed[] = []): boolean =>
    judge(toolOf(name, asJson(input), { ...none, root: place, cwd: place }), { root: place, rules })
      .auto === 'allow';
  prop.prop([relPath, fc.constantFrom('**', '*.ts', '{a,b}/*', 'x/**/y', '[ab]*', 'a..b*')])(
    '中を探すだけなら、聞かない。始める場所を書かなくても同じ',
    (rel, tail) => {
      expect(looks('Glob', { pattern: tail })).toBe(true);
      expect(looks('Glob', { pattern: `${rel}/${tail}` })).toBe(true);
      expect(looks('Glob', { pattern: tail, path: 'src' })).toBe(true);
      expect(looks('Grep', { pattern: '../x' })).toBe(true);
    },
  );
  prop.prop([
    fc.constantFrom(
      '/etc',
      '..',
      '../..',
      'a/../..',
      '~',
      '~/.ssh',
      WIN ? 'C:/Users' : '/home',
      '..\\..',
      '//pc/x',
    ),
    fc.constantFrom('', '/**', '/*.pem', '/{a,b}/*'),
    fc.constantFrom('', '**/', '{', 'src/{a,'),
  ])('外を探す文は、どこに書いても確認する', (out, tail, head) => {
    const end = head.includes('{') ? '}' : '';
    // 途中に書いた「/etc」は、中のフォルダの名前になる
    fc.pre(head !== '**/' || /^(\.\.|a|~)/.test(out));
    expect(looks('Glob', { pattern: `${head}${out}${end}${tail}`, path: '.' })).toBe(false);
  });
  test('「~」は、ホームのフォルダとして見る', () => {
    expect(looks('Grep', { pattern: 'x', path: '~/.ssh' })).toBe(false);
    expect(filesOf(asJson(said('Read', { file_path: '~/a' })))).toEqual([
      path.join(os.homedir(), 'a'),
    ]);
    expect(looks('Read', { file_path: '~$a.docx' })).toBe(true);
  });
  test('読むのを断るルールがあれば、フォルダ全体を探す時は確認する', () => {
    const rule: Placed = {
      id: 'r1',
      capability: 'fs_read',
      match: ['secret/**'],
      exclude: [],
      effect: 'deny',
      of: 'app',
    };
    expect(looks('Grep', { pattern: 'x' }, [rule])).toBe(false);
  });
  test('ファイルの場所がない操作は、中のファイルとして扱わない', () => {
    for (const name of ['Read', 'Write', 'Edit']) {
      const v = judge(toolOf(name, {}, none), { root, auto: true, edits: 'free', calm: true });
      expect(v.auto).toBeNull();
    }
  });
  test('前のコマンドの cd で変わった場所も、判断に届く', () => {
    const cwd = path.join(root, 'sub');
    const rm = toolOf('Bash', { command: 'ls' }, { ...none, cwd });
    expect(rm['rawInput']).toEqual({ command: 'ls', cwd });
    expect(filesOf(toolOf('Write', { file_path: '../a' }, { ...none, cwd }))).toEqual([
      path.join(root, 'a'),
    ]);
  });
  test('スキルは、フォルダにあるものだけを、読む操作として扱う', () => {
    const has = { ...none, exists: (): boolean => true };
    expect(toolOf('Skill', { skill: 'deploy' }, has)['kind']).toBe('read');
    expect(toolOf('Skill', { skill: '../x' }, has)['kind']).toBe('other');
    expect(toolOf('Skill', { skill: 'deploy' }, none)['kind']).toBe('other');
  });
  test('任せる道具は、2つの名前のどちらでも分かる', () => {
    expect(['Task', 'Agent', 'Bash', ''].map(isDelegate)).toEqual([true, true, false, false]);
  });
});

describe('設定フォルダと、何も変えないコマンド', () => {
  test('.claudeの中への書き込みは、自動承認でも確認する', () => {
    const tool = toolOf('Write', { file_path: '.claude/settings.json' }, none);
    expect(judge(tool, { root, auto: true, edits: 'free' }).auto).toBeNull();
  });
  test.each(['ls', 'git status', 'git diff'])('%s は、聞かずに動かす', (command) => {
    const tool = toolOf('Bash', { command }, none);
    expect(judge(tool, { root, calm: true })).toEqual({
      auto: 'allow',
      note: '何も変えないコマンド',
    });
    expect(judge(tool, { root }).auto).toBeNull();
  });
  test.each([
    'npm test',
    'node a.mjs',
    'rm a',
    'cat ../x',
    'cat ~/.ssh/id_rsa',
    'ls > a',
    'ls; curl http://example.com',
    'cat .claude/settings.json > b',
    'echo $(rm a)',
    'git checkout .',
  ])('%s は、確認する', (command) => {
    expect(judge(toolOf('Bash', { command }, none), { root, calm: true }).auto).toBeNull();
  });
  test('プッシュは断る。確認のルールは、何も変えないコマンドにも効く', () => {
    const push = toolOf('Bash', { command: 'git push' }, none);
    expect(judge(push, { root, calm: true }).auto).toBe('reject');
  });
});

describe('返事の訳し方', () => {
  test('結果の文', () => {
    expect(resultText('a')).toBe('a');
    expect(resultText([{ type: 'text', text: 'a' }, { type: 'image' }, { text: 'b' }])).toBe(
      'a\nb',
    );
    expect(resultText(undefined)).toBe('');
  });
  test('任せた相手の答えから、付いてくる説明を除く', () => {
    const own = { tool_use_result: { content: [{ type: 'text', text: '答え' }] } };
    expect(handedBack(own, '枠')).toBe('答え');
    expect(handedBack({}, 'x\nThe report follows:\n  答え\n  続き\nagentId: a1\n')).toBe(
      '答え\n続き',
    );
    expect(handedBack({}, 'そのまま')).toBe('そのまま');
  });
  test('応答の終わり方', () => {
    expect(stopOf({ terminal_reason: 'aborted_tools', stop_reason: 'end_turn' })).toBe('cancelled');
    expect(stopOf({ subtype: 'error_max_turns' })).toBe('max_turn_requests');
    expect(stopOf({ stop_reason: 'max_tokens' })).toBe('max_tokens');
    expect(stopOf({ stop_reason: 'refusal' })).toBe('refusal');
    expect(stopOf({ stop_reason: 'tool_use' })).toBe('end_turn');
  });
  test('エラーは、利用者が次にすることの分かる理由にする', () => {
    expect(failureOf('authentication_failed', '').kind).toContain('サインイン');
    expect(failureOf('', 'Please run /login').kind).toContain('サインイン');
    expect(failureOf('rate_limit', '').kind).toContain('利用上限');
    expect(failureOf('', '5-hour limit reached ∙ resets 3pm').kind).toContain('利用上限');
    // Kiroと同じ順で見分ける。利用上限の文にサインインの案内があっても、利用上限
    expect(failureOf('', 'Usage limit reached. Sign in to upgrade.').kind).toContain('利用上限');
    for (const text of ['Error while logging', 'Unknown author', 'Context limit reached'])
      expect(failureOf('', text).kind).toBe('Claude Codeがエラーを返した');
    expect(failureOf('', 'boom')).toMatchObject({
      kind: 'Claude Codeがエラーを返した',
      message: 'boom',
    });
  });
  test('守りを2つとも使えると答えた時だけ、始める', () => {
    expect(guarded({ hooks_applied: true, hook_on_failure_supported: true })).toBe(true);
    for (const r of [{}, null, { hooks_applied: true }, { hook_on_failure_supported: true }])
      expect(guarded(r)).toBe(false);
  });
  test('モデルの一覧。番号のないものは使わない', () => {
    const [one, ...rest] = modelsIn([
      { value: 'opus', displayName: 'Opus', supportedEffortLevels: ['low', 1], resolvedModel: 'x' },
      { displayName: '番号なし' },
    ]);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ id: 'opus', name: 'Opus', levels: ['low'], real: 'x', rate: null });
    expect(modelsIn(undefined)).toEqual([]);
  });
});

test('始め方。hooksとMCPを使わせず、許可を飛ばす指定は渡さない', () => {
  const args = argsFor('s1', { A: '1' });
  const settings = asJson(parseJson(args[args.indexOf('--settings') + 1] ?? ''));
  expect(settings).toMatchObject({
    disableAllHooks: true,
    disableSkillShellExecution: true,
    env: { A: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },
  });
  expect(args).toContain('--strict-mcp-config');
  expect(args.join(' ')).not.toMatch(/--mcp-config|dangerously|bypass|--allowedTools/);
});

test('始め方。hooksは、選んだ時だけ動かす。スキルの文のコマンドと、MCPは、その時も使わせない', () => {
  const args = argsFor('s1', {}, true);
  const settings = asJson(parseJson(args[args.indexOf('--settings') + 1] ?? ''));
  expect(settings).toMatchObject({ disableAllHooks: false, disableSkillShellExecution: true });
  expect(args).toContain('--strict-mcp-config');
});

test('hooksを使うかは、ツールごとに別に持つ。Claude Codeは、選ぶまで使わない', () => {
  expect(hooksOn('kiro', { hooks: true })).toBe(true);
  expect(hooksOn('claude', { hooks: true })).toBe(false);
  expect(hooksOn('claude', { hooks: false, claudeHooks: true })).toBe(true);
  expect(hooksOn('kiro', { hooks: false, claudeHooks: true })).toBe(false);
});

describe('ツールの選び方', () => {
  const here = fc.subarray([...TOOL_IDS]);
  prop.prop([fc.option(fc.constantFrom(...TOOL_IDS), { nil: undefined }), here])(
    '選んだものを、黙って別のものに変えない。選んでいなければ、あればKiro',
    (chosen, found) => {
      const tool = toolFor(chosen, found);
      if (chosen !== undefined) expect(tool).toBe(chosen);
      else if (found.length === 0 || found.includes(FIRST_TOOL)) expect(tool).toBe(FIRST_TOOL);
      else expect(found).toContain(tool);
    },
  );
  test('Kiroにできることは今までどおりで、Claude Codeでは、同じことができるものだけを出す', () => {
    expect(Object.values(TOOLS.kiro.can).every(Boolean)).toBe(true);
    const able = Object.entries(TOOLS.claude.can).filter(([, can]) => can === true);
    expect(able.map(([key]) => key)).toEqual(['agents', 'hooks']);
  });
  test('番号と名前', () => {
    expect(TOOL_IDS.map((t) => TOOLS[t].name)).toEqual(['Kiro', 'Claude Code']);
    expect(['kiro', 'claude', 'x', 1, null].map(isTool)).toEqual([true, true, false, false, false]);
  });
});

test('API料金での目安は、届いたものだけを足す', () => {
  expect(totalCost([undefined, { id: 'a', filled: null }])).toBeNull();
  const sum = totalCost([
    { id: 'a', filled: null, cost: 0.5 },
    { id: 'b', filled: 1, cost: 0.25 },
  ]);
  expect(sum).toBeCloseTo(0.75);
  expect(costText(0.75)).toContain('0.75');
});

describe('コンテキスト使用量の内訳', () => {
  test('Claude Codeの分け方を、共通の分け方に寄せて、割合にする', () => {
    const usage = {
      maxTokens: 1000,
      categories: [
        { id: 'system_prompt', tokens: 50, kind: 'used' },
        { id: 'custom_agents', tokens: 50, kind: 'used' },
        { id: 'system_tools', tokens: 100, kind: 'used' },
        { id: 'skills', tokens: 20, kind: 'used' },
        { id: 'memory_files', tokens: 30, kind: 'used' },
        { id: 'messages', tokens: 200, kind: 'used' },
        { id: 'free_space', tokens: 550, kind: 'free' },
        { id: 'new_kind', tokens: 5, kind: 'used' },
      ],
    };
    expect(breakdownIn(usage)).toEqual({
      contextFiles: { percent: 13 },
      tools: { percent: 12 },
      kiroResponses: { percent: 20 },
    });
  });
  test.each([[null], [{}], [{ maxTokens: 0, categories: [{ id: 'messages', tokens: 1 }] }]])(
    '形が違う時（%j）は、内訳を出さない',
    (usage) => {
      expect(breakdownIn(usage)).toEqual({});
    },
  );
});
