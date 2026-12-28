import { test as prop, fc } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import {
  destinationOf,
  isHeavy,
  keepPaths,
  splitUrl,
  tailOf,
  tellsHost,
  withoutHalf,
} from '../../src/shared/replies.ts';

const lines = (...all: string[]): string => all.join('\n');
const words = fc.stringMatching(/^[a-zあ-ん0-9]{1,8}$/);

describe('長い返答の終わりだけを残す', () => {
  test('収まるなら、そのまま', () => {
    expect(tailOf('abc', 3)).toBe('abc');
  });
  test('改行のない文は、文字の数で切る', () => {
    expect(tailOf('abcdef', 4)).toBe('cdef');
  });
  test('行の途中では始めない', () => {
    expect(tailOf(lines('1234567', 'abc', 'def'), 9)).toBe(lines('abc', 'def'));
  });
  test('表の途中を避けて、空の行の次から始める', () => {
    expect(
      tailOf(lines('| a |', '|---|', '| b |', '| c |', '', '次の文です。長めの文です。'), 22),
    ).toBe('次の文です。長めの文です。');
  });
  test('空の行が遠ければ、行の始まりから', () => {
    expect(tailOf(lines('0000000', 'aaaa', 'bbbb', 'cccc', 'dddd', '', 'e'), 23)).toBe(
      lines('aaaa', 'bbbb', 'cccc', 'dddd', '', 'e'),
    );
  });
  test.each([
    ['```ts', '```'],
    ['~~~~', '~~~~'],
    ['- ```sh', '- ```sh'],
  ])('囲み %s の途中から始まる時は、囲みを補う', (open) => {
    const inside = lines('const a = 1;', '', 'const b = 2;');
    const kept = tailOf(lines(open, 'x'.repeat(10), inside), inside.length);
    expect(kept.endsWith(lines('const b = 2;'))).toBe(true);
    expect(kept.split('\n')[0]?.includes(open)).toBe(open !== '- ```sh');
  });
  test('閉じた囲みの後なら、補わない', () => {
    const text = lines('```ts', 'a', '```', 'あとの文です');
    expect(tailOf(text, 7)).toBe('あとの文です');
  });
  test('短い印や、言葉の付いた印では、囲みは閉じない', () => {
    const text = lines('````md', '```', '~~~~', '```` x', '中の文です');
    expect(tailOf(text, 6)).toBe(lines('````md', '中の文です'));
  });
  test('後ろに空白のある印でも、囲みは閉じる', () => {
    expect(tailOf(lines('  ```ts', 'a', '```  ', 'あとの文です'), 7)).toBe('あとの文です');
  });
  test('後の囲みの中から始まる時は、その囲みを補う', () => {
    const text = lines('```', 'a', '```', '~~~~~ md', '~~~', '中の文です');
    expect(tailOf(text, 6)).toBe(lines('~~~~~ md', '中の文です'));
  });
  test('1行に収まる印は、囲みの始まりではない', () => {
    expect(tailOf(lines('```a```', 'xxxxxx', 'あとの文'), 5)).toBe('あとの文');
  });
  prop.prop([fc.array(fc.constantFrom('```', '~~~', 'abc', '', '| a |', '- b')), fc.nat(40)])(
    '残した分は、もとの文の終わりと同じ',
    (all, max) => {
      const text = all.join('\n');
      const kept = tailOf(text, max);
      const body = text.endsWith(kept) ? kept : kept.slice(kept.indexOf('\n') + 1);
      expect(text.endsWith(body)).toBe(true);
      // 補う囲みは、もとの文の1行分
      expect(kept.length).toBeLessThanOrEqual(max + 4);
    },
  );
});

describe('書きかけの最後', () => {
  test.each([
    ['終わりました。\n\n```', '終わりました。\n'],
    ['終わりました。\n```mana', '終わりました。'],
    ['終わりました。\n  ``', '終わりました。'],
    ['```repor', ''],
  ])('%j は、アプリが読む枠かもしれないので出さない', (live, shown) => {
    expect(withoutHalf(live)).toBe(shown);
  });
  test.each(['```ts', '```managers', '文の中の `code`', '`a` と `', '```\nabc'])(
    '%j は、そのまま出す',
    (live) => {
      expect(withoutHalf(live)).toBe(live);
    },
  );
});

describe('Windowsのパス', () => {
  test.each([
    ['C:\\work\\.kiro\\steering', 'C:\\work.kiro\\steering'],
    ['D:\\資料\\_古い', 'D:\\資料_古い'],
    ['\\\\server\\share', '\\server\\share'],
    ['.\\.kiro', '..kiro'],
    ['..\\.kiro', '...kiro'],
    ['C:\\_a', 'C:_a'],
    ['src\\_old\\a.ts', 'src_old\\a.ts'],
  ])('%s の記号を戻す', (path, shown) => {
    expect(keepPaths(`${path} を読む`, `${shown} を読む`)).toBe(`${path} を読む`);
  });
  test('同じ文に2つあっても、それぞれの所に戻す', () => {
    expect(keepPaths('C:\\a\\.b と C:\\a\\.b', 'C:\\a.b と C:\\a.b')).toBe(
      'C:\\a\\.b と C:\\a\\.b',
    );
  });
  test.each([
    ['1\\. これは、\\*強調\\*ではない', '1. これは、*強調*ではない'],
    ['snake\\_case', 'snake_case'],
  ])('パスでない %s は、Markdownの決まりのまま', (raw, shown) => {
    expect(keepPaths(raw, shown)).toBe(shown);
  });
  prop.prop([fc.array(fc.tuple(fc.constantFrom('', '.', '_', '-', '#'), words), { minLength: 1 })])(
    'ドライブから始まるパスは、必ずもとの形になる',
    (parts) => {
      const path = `C:${parts.map(([mark, name]) => `\\${mark}${name}`).join('')}`;
      const shown = path.replaceAll(/\\([._#-])/g, '$1');
      expect(keepPaths(`前 ${path} 後`, `前 ${shown} 後`)).toBe(`前 ${path} 後`);
    },
  );
});

describe('リンクの行き先', () => {
  test.each([
    ['https://kiro.dev/docs', 'https://kiro.dev/docs', 'kiro.dev'],
    ['HTTP://127.0.0.1:3000', 'http://127.0.0.1:3000/', '127.0.0.1:3000'],
    ['https://kiro.dev@evil.example/a', 'https://kiro.dev@evil.example/a', 'evil.example'],
    ['https://例え.jp/', 'https://xn--r8jz45g.jp/', 'xn--r8jz45g.jp'],
  ])('%s は押せて、サイトが分かる', (url, href, host) => {
    expect(destinationOf(url)).toEqual({ href, host });
  });
  test.each([
    'javascript:alert(1)',
    ' https://a.b',
    'java\nscript:alert(1)',
    'data:text/html,x',
    'file:///C:/a.txt',
    'vscode://file/a',
    'mailto:a@b.c',
    '//evil.example',
    '/api/x',
    '#k=abc',
    'src/a.ts',
    'https:evil.example',
    'https://',
    '',
  ])('%j は押せない', (url) => {
    expect(destinationOf(url)).toBeNull();
  });
  test.each([
    ['https://kiro.dev/docs', 'https://kiro.dev/docs', true],
    ['https://kiro.dev', 'https://kiro.dev/', true],
    [' https://kiro.dev ', 'https://kiro.dev/', true],
    ['公式', 'https://kiro.dev/', false],
    ['kiro.dev', 'https://kiro.dev/', false],
    ['https://kiro.dev', 'https://evil.example/', false],
    ['https://kiro.dev@evil.example/', 'https://kiro.dev@evil.example/', false],
  ])('文「%s」と行き先 %s が同じなら、サイトの名前は要らない: %s', (said, url, same) => {
    expect(tellsHost(said, destinationOf(url) ?? { href: '', host: '' })).toBe(same);
  });
  test('囲まずに書いたURLは、日本語の前まで', () => {
    expect(splitUrl('https://a.b/cを参照')).toEqual({ url: 'https://a.b/c', rest: 'を参照' });
    expect(splitUrl('https://a.b/c')).toEqual({ url: 'https://a.b/c', rest: '' });
  });
});

describe('形にするのに時間がかかりすぎる返答', () => {
  test.each([
    ['長いだけの報告', '長い文です。\n\n'.repeat(5000), false],
    ['長すぎる文', 'あ'.repeat(60_001), true],
    ['ちょうどの長さ', 'あ'.repeat(60_000), false],
    ['重ねた引用', '>'.repeat(5001), true],
    ['ちょうどの数の記号', '*'.repeat(5000), false],
    ['段落に分かれた記号', `${'*'.repeat(3000)}\n \n${'*'.repeat(3000)}`, false],
    ['ほかの文に混ぜた記号', '*a_ '.repeat(2501), true],
  ])('%s', (_name, text, heavy) => {
    expect(isHeavy(text)).toBe(heavy);
  });
});
