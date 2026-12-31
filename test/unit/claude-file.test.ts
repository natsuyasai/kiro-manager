// Claude Codeのsettings.jsonを、このアプリのルールに直す。直す時に、許可が広がらず、拒否が狭くならないことを確かめる。
import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { readClaudeRules } from '../../src/server/approvals/claude-file.ts';
import type { ClaudeSource } from '../../src/server/approvals/claude-file.ts';
import { matchPath, matchText } from '../../src/server/approvals/patterns.ts';
import { ruleName } from '../../src/shared/rules.ts';
import type { RuleBody } from '../../src/shared/types.ts';

const FOLDER: ClaudeSource = { where: 'folder', dir: '/work/app/.claude', windows: false };
const USER: ClaudeSource = { where: 'user', dir: '/home/me/.claude', windows: false };

const file = (permissions: unknown): string => JSON.stringify({ permissions });
function read(permissions: unknown, source = FOLDER): RuleBody[] {
  const got = readClaudeRules(file(permissions), source);
  if (!got.ok) throw new Error(got.why);
  return got.rules;
}
const names = (permissions: unknown, source = FOLDER): string[] =>
  read(permissions, source).map(ruleName);
const skipped = (permissions: unknown): string[] => {
  const got = readClaudeRules(file(permissions), FOLDER);
  return got.ok ? got.unusable.map((u) => u.text) : [];
};

describe('コマンド', () => {
  test('終わりの「 *」と「:*」は、何も続かないコマンドにも合うように直す', () => {
    expect(names({ allow: ['Bash(npm run *)', 'Bash(ls:*)', 'Bash(npm run build)'] })).toEqual([
      '許可 コマンド npm run *、npm run',
      '許可 コマンド ls *、ls',
      '許可 コマンド npm run build',
    ]);
  });
  test('PowerShellのルールも、コマンドのルールになる', () => {
    expect(names({ deny: ['PowerShell(Remove-Item *)'] })).toEqual([
      '拒否 コマンド Remove-Item *、Remove-Item',
    ]);
  });
  test('内容のないルールと「*」は、すべてのコマンド', () => {
    expect(names({ ask: ['Bash'], deny: ['Bash(*)'] })).toEqual([
      '拒否 コマンド すべて',
      '確認 コマンド すべて',
    ]);
  });
  test('拒否、確認、許可の順に並べる', () => {
    const all = { allow: ['Bash(a)'], ask: ['Bash(b)'], deny: ['Bash(c)'] };
    expect(read(all).map((r) => r.effect)).toEqual(['deny', 'ask', 'allow']);
  });
  test('同じルールは、1つにする', () => {
    expect(names({ allow: ['Bash(ls *)', 'Bash(ls:*)'] })).toEqual(['許可 コマンド ls *、ls']);
  });
});

describe('ファイル', () => {
  test('読み取りの拒否は、書き込みも止める。名前だけのルールは、どの深さにも合う', () => {
    expect(names({ deny: ['Read(.env)'], ask: ['Read(.env)'], allow: ['Read(.env)'] })).toEqual([
      '拒否 ファイルの読み書き **/.env',
      '確認 読み取り **/.env',
      '許可 読み取り **/.env',
    ]);
  });
  test('「./」を付けた許可は、始めたフォルダの中だけ。拒否は、どの深さにも当てる', () => {
    expect(names({ deny: ['Read(./.env)'], allow: ['Read(./.env)'] })).toEqual([
      '拒否 ファイルの読み書き .env、**/.env',
      '許可 読み取り .env',
    ]);
  });
  test('フォルダを書いた許可は、そこだけに当て、拒否と確認は、どの深さにも当てる', () => {
    expect(names({ allow: ['Edit(src/**)'], deny: ['Edit(src/**)'] })).toEqual([
      '拒否 書き込み src/**、**/src/**',
      '許可 書き込み src/**',
    ]);
  });
  test('「//」は完全なパス、「~/」はホーム、「/」は設定ファイルのある所から', () => {
    const all = { allow: ['Read(//etc/hosts)', 'Read(~/notes/*.md)', 'Edit(/docs/**)'] };
    expect(names(all)).toEqual([
      '許可 読み取り /etc/hosts',
      '許可 読み取り ~/notes/*.md',
      '許可 書き込み docs/**',
    ]);
    expect(names({ allow: ['Edit(/docs/**)'] }, USER)).toEqual([
      '許可 書き込み /home/me/.claude/docs/**',
    ]);
  });
  test('Windowsでは、「//c/」をドライブの書き方に直す', () => {
    const win = { ...FOLDER, windows: true };
    expect(names({ deny: ['Read(//c/Users/me/secret/**)'] }, win)).toEqual([
      '拒否 ファイルの読み書き C:/Users/me/secret/**',
    ]);
  });
  test('フォルダで終わる書き方は、その中のすべて', () => {
    expect(names({ deny: ['Read(secrets/)'] })).toEqual([
      '拒否 ファイルの読み書き secrets/**、**/secrets/**',
    ]);
  });
  test('内容のない書き込みの道具は、書き込みのすべて', () => {
    expect(names({ ask: ['Write', 'Edit', 'NotebookEdit'] })).toEqual(['確認 書き込み すべて']);
  });
});

describe('Web', () => {
  test('ドメインの許可は、そのホストのページだけ。拒否は、ホストの名前に当てる', () => {
    expect(
      names({ allow: ['WebFetch(domain:example.com)'], deny: ['WebFetch(domain:*.bad.example)'] }),
    ).toEqual([
      '拒否 Webページの取得 *.bad.example',
      '許可 Webページの取得 https://example.com、https://example.com/*、http://example.com、http://example.com/*',
    ]);
  });
  test('「*」を含むドメインの許可は、取り込まない', () => {
    const all = { allow: ['WebFetch(domain:*.example.com)', 'WebSearch'] };
    expect(names(all)).toEqual(['許可 Web検索 すべて']);
    expect(skipped(all)).toEqual(['allow WebFetch(domain:*.example.com)']);
  });
});

describe('取り込まないもの', () => {
  test('このアプリが判断しない道具と、効かない書き方は、理由を付けて見せる', () => {
    const all = {
      allow: ['mcp__github__*', 'Agent(Explore)', 'Skill(deploy)', 'Write(src/**)', 'Glob'],
      deny: ['Read(!keep.env)', 'mcp__*', 'Task(x)'],
      defaultMode: 'acceptEdits',
      additionalDirectories: ['../docs'],
    };
    expect(names(all)).toEqual([]);
    expect(skipped(all)).toEqual([
      'deny Read(!keep.env)',
      'deny mcp__*',
      'deny Task(x)',
      'allow mcp__github__*',
      'allow Agent(Explore)',
      'allow Skill(deploy)',
      'allow Write(src/**)',
      'allow Glob',
      'defaultMode: acceptEdits',
      'additionalDirectories: ["../docs"]',
    ]);
  });
  test.each([
    ['{', 'JSONとして読めません'],
    ['[]', '設定の形になっていません'],
    ['{"model":"opus"}', 'permissionsがありません'],
    ['{"permissions":[]}', 'permissionsは、項目の集まりにしてください'],
    ['{"permissions":{"deny":"Bash"}}', 'denyは、文の一覧にしてください'],
    ['{"permissions":{"allow":[1]}}', 'allowは、文の一覧にしてください'],
    ['{"permissions":{"deny":["Bash(rm *"]}}', 'denyに、読めないルール「Bash(rm *」があります'],
    ['{"permissions":{"ask":["(x)"]}}', 'askに、読めないルール「(x)」があります'],
  ])('読めないファイル %s は、全体を取り込まない', (text, why) => {
    expect(readClaudeRules(text, FOLDER)).toEqual({ ok: false, why });
  });
  test.each(['deny', 'ask'])(
    '長すぎるなど、このアプリで保存できない%sがあれば、全体を取り込まない',
    (effect) => {
      const long = `Bash(rm ${'x'.repeat(600)})`;
      const got = readClaudeRules(file({ [effect]: [long], allow: ['Bash(rm:*)'] }), FOLDER);
      expect(got.ok).toBe(false);
      const lines = readClaudeRules(file({ [effect]: ['Bash(rm\n-rf)'], allow: ['Bash'] }), FOLDER);
      expect(lines.ok).toBe(false);
    },
  );
  test('このアプリで保存できない許可は、落とすだけで、ほかは取り込む', () => {
    const all = { allow: [`Bash(echo ${'x'.repeat(600)})`, 'Bash(node *)'] };
    expect(names(all)).toEqual(['許可 コマンド node *、node']);
  });
  test('形の読めない許可は、落とすだけで、ほかは取り込む', () => {
    const all = { allow: ['Bash(ls *', 'Bash(node *)'] };
    expect(names(all)).toEqual(['許可 コマンド node *、node']);
    expect(skipped(all)).toEqual(['allow Bash(ls *']);
  });
});

const word = fc.stringMatching(/^[a-z][a-z0-9-]{0,6}$/);
const TOOLS = ['Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'WebFetch', 'WebSearch', 'Agent'];
const anyRule = fc.oneof(
  fc.string(),
  fc.tuple(fc.constantFrom(...TOOLS), fc.string()).map(([t, s]) => `${t}(${s})`),
  fc.constantFrom(...TOOLS),
);

/** 内容を書かずに、道具のすべてを指すルール */
const whole = (r: string): boolean => /^\w+$/.test(r.trim()) || /^\w+\(\s*\*?\s*\)$/.test(r.trim());
const pathHits = (r: RuleBody | undefined, p: string): boolean =>
  r?.match.some((m) => matchPath(m, p, false)) ?? false;

describe('どんな書き方でも', () => {
  prop.prop([fc.string()])('読めない文で、落ちない', (text) => {
    expect(typeof readClaudeRules(text, FOLDER).ok).toBe('boolean');
  });
  prop.prop([fc.array(anyRule, { maxLength: 6 }), fc.array(anyRule, { maxLength: 6 })])(
    '内容を書いた許可が、すべてに当たる許可に化けない',
    (allow, deny) => {
      const got = readClaudeRules(file({ allow, deny }), FOLDER);
      if (!got.ok) return;
      if (allow.some(whole)) return;
      for (const r of got.rules) if (r.effect === 'allow') expect(r.match).not.toEqual([]);
    },
  );
  prop.prop([word, word, word])(
    'コマンドの許可は、Claude Codeで合わないコマンドには合わない',
    (program, sub, other) => {
      fc.pre(other !== program && !other.startsWith(program));
      const [rule] = read({ allow: [`Bash(${program} ${sub} *)`] });
      const hits = (command: string): boolean =>
        rule?.match.some((p) => matchText(p, command, false)) ?? false;
      expect(hits(`${program} ${sub}`)).toBe(true);
      expect(hits(`${program} ${sub} --flag x`)).toBe(true);
      expect(hits(`${other} ${sub}`)).toBe(false);
      expect(hits(`${program} ${sub}x`)).toBe(false);
      expect(hits(program)).toBe(false);
    },
  );
  prop.prop([word, word, fc.array(word, { maxLength: 3 })])(
    'フォルダの許可は、別の所にある同じ名前のフォルダには合わず、拒否は合う',
    (dir, name, above) => {
      fc.pre(above.length > 0 && above[0] !== dir);
      const deep = [...above, dir, name].join('/');
      const [allow] = read({ allow: [`Edit(${dir}/**)`] });
      const [deny] = read({ deny: [`Edit(${dir}/**)`] });
      expect(pathHits(allow, `${dir}/${name}`)).toBe(true);
      expect(pathHits(allow, deep)).toBe(false);
      expect(pathHits(deny, deep)).toBe(true);
      expect(pathHits(deny, `${dir}/${name}`)).toBe(true);
    },
  );
});
