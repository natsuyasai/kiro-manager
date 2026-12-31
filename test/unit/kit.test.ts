// フォルダの .kiro から読む、エージェント、スキル、保存した指示
import fs from 'node:fs';
import path from 'node:path';
import { fc, test as prop } from '@fast-check/vitest';
import { afterAll, describe, expect, test } from 'vitest';
import { kitIn, matter } from '../../src/server/projects/kit.ts';
import { added, textOf } from '../../src/shared/kit.ts';
import type { KitItem } from '../../src/shared/kit.ts';
import { tempDir } from '../support/places.ts';

const TMP = tempDir('kit 日本-');
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});
let count = 0;
const folder = (files: Record<string, string>): string => {
  const dir = path.join(TMP, String(++count));
  fs.mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
};
const read = (files: Record<string, string>): KitItem[] => kitIn(folder(files), null, '');

const agent = (more: object): KitItem | undefined =>
  read({ '.kiro/agents/a.json': JSON.stringify({ name: 'a', ...more }) })[0];
const skill = (about: string): string => `---\nname: s\ndescription: ${about}\n---\n`;

describe('見出し', () => {
  const word = fc.stringMatching(/^[a-zあ-ん]{1,12}$/);
  prop.prop([word, word, word])('名前と説明と本文を、分けて読む', (name, about, body) => {
    const { head, body: rest } = matter(
      `---\nname: ${name}\ndescription: "${about}"\n---\n\n${body}\n`,
    );
    expect([head.get('name'), head.get('description'), rest]).toEqual([name, about, body]);
  });
  prop.prop([fc.string()])('どんな文でも、止まらない', (text) => {
    expect(() => matter(text)).not.toThrow();
    expect(() => matter(`---\n${text}\n---\n${text}`)).not.toThrow();
  });
  test('何行にも続く説明を、1つの文にする', () => {
    const { head } = matter('---\nname: a\ndescription: >-\n  1行目\n  2行目\n---\n本文');
    expect(head.get('description')).toBe('1行目 2行目');
  });
  test('見出しがなければ、全部が本文', () => {
    expect(matter('本文だけ\n').body).toBe('本文だけ');
  });
});

describe('エージェント', () => {
  test('MCPの登録があるもの、読めないものは、理由を付けて使えないとする', () => {
    expect(agent({ mcpServers: { x: { command: 'y' } } })?.bad).toContain('MCP');
    expect(read({ '.kiro/agents/a.json': '{' })[0]?.bad).toContain('読めません');
    expect(
      read({ '.kiro/agents/a.md': '---\nname: b\nmcpServers: {}\n---\n文' })[0]?.bad,
    ).toContain('MCP');
  });
  test('無効にしたMCPの登録だけなら、使える', () => {
    expect(agent({ mcpServers: { x: { command: 'y', disabled: true } } })?.bad).toBe('');
  });
  test('確認なしで使える操作の指定があれば、選ぶ前に分かる', () => {
    expect(agent({ allowedTools: ['shell'] })?.care).not.toBe('');
    expect(agent({ allowedTools: [] })?.care).toBe('');
    expect(agent({})?.care).toBe('');
  });
});

describe('スキルと保存した指示', () => {
  test('同じ名前なら、.kiroのほうを使う', () => {
    const all = read({
      '.agents/skills/s/SKILL.md': skill('後'),
      '.kiro/skills/s/SKILL.md': skill('先'),
    });
    expect(all.map((i) => i.about)).toEqual(['先']);
  });
  test('大きすぎるファイル、空の指示、関係のないファイルは出さない', () => {
    const all = read({
      '.kiro/prompts/big.md': 'あ'.repeat(30_000),
      '.kiro/prompts/empty.md': '---\ndescription: x\n---\n',
      '.kiro/prompts/note.txt': '文',
      '.kiro/skills/none/README.md': '文',
    });
    expect(all).toEqual([]);
  });
  test('説明のない指示は、1行目を説明にする', () => {
    expect(read({ '.kiro/prompts/p.md': '# 見直し\n本文' })[0]?.about).toBe('見直し');
  });
  test.skipIf(process.platform === 'win32')('フォルダの外を指すリンクは読まない', () => {
    const out = path.join(folder({ 'secret.md': '外の文' }), 'secret.md');
    const dir = folder({ '.kiro/prompts/ok.md': '中の文' });
    fs.symlinkSync(out, path.join(dir, '.kiro/prompts/link.md'));
    expect(kitIn(dir, null, '').map((i) => i.name)).toEqual(['ok']);
  });
  prop.prop([fc.string(), fc.string({ minLength: 1 })])(
    '入力欄に入れても、書きかけの文は消えない',
    (now, more) => {
      const next = added(now, more);
      expect(next.startsWith(now.trim() === '' ? '' : now.trimEnd())).toBe(true);
      expect(next.endsWith(more)).toBe(true);
    },
  );
  test('ワークスペースのスキルは、どこにあるかも書く', () => {
    const item = read({ '.kiro/skills/s/SKILL.md': '手順' })[0];
    if (item === undefined) throw new Error('ありません');
    expect(textOf(item)).toBe('スキル「s」を使って、');
    expect(textOf({ ...item, place: 'l1', where: 'api' })).toContain('ワークスペース「api」');
  });
});

describe('Claude Codeの置き場所', () => {
  const files = {
    '.claude/agents/planner.md': '---\nname: planner\ndescription: 計画する\n---\n進め方',
    '.claude/agents/old.json': JSON.stringify({ name: 'old' }),
    '.claude/agents/outside.md': '---\nname: outside\nmcpServers:\n  - x\n---\n',
    '.claude/commands/review.md': '---\ndescription: 見直し\n---\n変更を見直す $ARGUMENTS',
    '.claude/skills/deploy/SKILL.md': skill('出す手順'),
    '.kiro/agents/kiro-only.json': JSON.stringify({ name: 'kiro-only' }),
    '.kiro/prompts/kiro-only.md': 'Kiroの指示',
    '.agents/skills/shared/SKILL.md': skill('共有'),
  };
  test('Claude Codeでは、.claude の中だけを読み、エージェントはMarkdownだけ', () => {
    const all = kitIn(folder(files), null, '', 'claude');
    expect(all.map((i) => [i.kind, i.name, i.bad === ''])).toEqual([
      ['agent', 'outside', false],
      ['agent', 'planner', true],
      ['prompt', 'review', true],
      ['skill', 's', true],
    ]);
    expect(all.find((i) => i.kind === 'prompt')?.text).toBe('変更を見直す $ARGUMENTS');
  });
  test('Kiroでは、今までどおり、.kiro と .agents の中だけを読む', () => {
    const all = kitIn(folder(files), null, '', 'kiro');
    expect(all.map((i) => [i.kind, i.name])).toEqual([
      ['agent', 'kiro-only'],
      ['prompt', 'kiro-only'],
      ['skill', 's'],
    ]);
  });
});
