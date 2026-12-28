import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { Reply } from './Reply.tsx';
import { Button } from './parts.tsx';

const ALL = `# 注文APIの調査

配送日は **まだ返していません。**直す所は2つです。詳しくは[公式の説明](https://kiro.dev/docs)にあります。

## 直す所

1. \`src/orders.js\` の \`toJson\`
   - 値がなければ \`null\`
   - 日付は \`YYYY-MM-DD\`
2. C:\\work\\frontend\\.kiro\\steering の決まり

| 項目 | 今 | 直した後 | 件数 |
|:--|:--|:--|--:|
| \`deliveryDate\` | なし | 日付か \`null\` | 12 |
| 一覧の列 | 5つ | 6つ<br>（配送日を足す） | 3 |

\`\`\`js
export const toJson = (order) => ({ id: order.id, deliveryDate: order.deliveryDate ?? null });
\`\`\`

- [x] 今の形を調べる
- [ ] テストを足す

> 日付の形は、共通仕様に合わせます。

---

#### 補足

~~古い案~~は使いません。注[^1]も読めます。

[^1]: 注の文です。`;

const meta = {
  title: '部品/返答',
  component: Reply,
  args: { children: ALL, top: 2 },
  decorators: [(Story) => <div style={{ padding: 24, maxWidth: 760 }}>{Story()}</div>],
} satisfies Meta<typeof Reply>;
export default meta;
type Story = StoryObj<typeof meta>;

export const すべての形: Story = {
  play: async ({ canvas, canvasElement }) => {
    const levels = canvas.getAllByRole('heading').map((h) => h.tagName);
    // 見出しは、読み上げの段を飛ばさない
    await expect(levels).toEqual(['H2', 'H3', 'H4']);
    await expect(canvas.getAllByText('null')).toHaveLength(2);
    await expect(canvasElement.textContent).toContain('C:\\work\\frontend\\.kiro\\steering');
    await expect(canvas.getByText('まだ返していません。').tagName).toBe('STRONG');
    await expect(canvas.getByText('古い案').tagName).toBe('DEL');
    // 表の中の<br>だけは、改行として読む
    const cell = canvas.getByRole('cell', { name: /6つ/ });
    await expect(cell.querySelector('br')).not.toBeNull();
    await expect(cell.textContent).not.toContain('<br>');
    // 注は、ページの中のリンクにしない
    await expect(canvas.getAllByRole('link')).toHaveLength(1);
    await expect(canvas.getByText(/注\[1\]も読めます/)).toBeVisible();
    await expect(canvas.getByText(/\[1\] 注の文です/)).toBeVisible();
    await expect(canvas.getByText('済み:', { exact: false })).toBeInTheDocument();
  },
};

/** 返答の見出しが段を飛ばしていても、読み上げでは1段ずつにする。大きさは書かれた深さのまま */
export const 見出しの段を飛ばさない: Story = {
  args: { children: '## 初め\n\n#### 細かい話\n\n### 続き', top: 4 },
  play: async ({ canvas }) => {
    const heads = canvas.getAllByRole('heading').map((h) => [h.tagName, h.className]);
    await expect(heads).toEqual([
      ['H4', 'depth-2'],
      ['H5', 'depth-4'],
      ['H5', 'depth-3'],
    ]);
  },
};

/** 参照の形で書いたリンクと画像も、同じ決まりで扱う */
export const 参照の形のリンク: Story = {
  args: {
    children:
      '[安全][a] と [危険][b] と ![絵][c] と [![中の絵](https://a.example/x.png)](https://b.example/)\n\n[a]: https://a.example/\n[b]: javascript:alert(1)\n[c]: https://c.example/p.png',
  },
  play: async ({ canvas, canvasElement }) => {
    const to = canvas.getAllByRole('link').map((a) => a.getAttribute('href'));
    await expect(to).toEqual([
      'https://a.example/',
      'https://c.example/p.png',
      'https://b.example/',
    ]);
    await expect(canvas.getByText(/危険（javascript:alert\(1\)）/)).toBeVisible();
    await expect(canvasElement.querySelector('img')).toBeNull();
  },
};

/** 書きかけの返答。1文字ずつ増える */
function Typing(): ReactNode {
  const [text, setText] = useState('```sh\nnpm ci');
  return (
    <>
      <Button onClick={() => setText((t) => `${t}\nnpm test`)}>続きが届く</Button>
      <Reply top={2}>{text}</Reply>
    </>
  );
}
export const 続きが届いてもコピーの知らせは消えない: Story = {
  render: () => <Typing />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'コードをコピー' }));
    const told = await canvas.findByText(/^コピー(?:しました|できませんでした)/);
    await userEvent.click(canvas.getByRole('button', { name: '続きが届く' }));
    await expect(canvas.getByText(/npm test/)).toBeVisible();
    await expect(told).toBeInTheDocument();
  },
};

/** 引用を深く重ねた文。形にできなければ、もとの文を出す。会話は止まらない */
const DEEP = '>'.repeat(4000);
export const 形にできない返答は_文のまま出す: Story = {
  args: { children: `${DEEP} 深い引用`, top: 2 },
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/深い引用/)).toBeInTheDocument();
  },
};

const NASTY = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<iframe src="https://evil.example"></iframe>',
  '<a href="javascript:alert(1)">x</a>',
  '<svg onload=alert(1)>',
  '<style>*{display:none}</style>',
  '<form action="https://evil.example"><input name="a"></form>',
  '[x](javascript:alert(1))',
  '[x](JaVaScRiPt:alert(1))',
  '[x](&#106;avascript:alert(1))',
  '[x](data:text/html;base64,AAAA)',
  '[x](//evil.example)',
  '[x](#k=1)',
  '![x](https://evil.example/a.png)',
  '![x](javascript:alert(1))',
  '<javascript:alert(1)>',
  '[a]: javascript:alert(1)',
  '[a]',
  '![a][a]',
  '```',
  '`',
  '**',
  '> ',
  '| ',
  '|---|---|',
  '\n',
  '\n\n',
  '- ',
  '[^1]',
  '[^1]: ',
  'www.evil.example',
  '\\',
  '文です。',
];
/** 2つずつ、すべての組み合わせ */
const SAMPLES = NASTY.flatMap((a) => NASTY.map((b) => `${a}${b}${a}`));

/** 悪意のある文をどう混ぜても、動くもの、読みに行くもの、怪しい行き先は作らない */
export const どう混ぜても動くものを作らない: Story = {
  render: () => (
    <>
      {SAMPLES.map((s, i) => (
        <Reply key={i} top={2}>
          {s}
        </Reply>
      ))}
    </>
  ),
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvasElement }) => {
    const known =
      'div p span strong em del ul ol li table thead tbody tr th td a svg path blockquote hr br h2 h3 h4 h5 h6 pre code output button wbr';
    const tags = new Set([...canvasElement.querySelectorAll('*')].map((e) => e.localName));
    await expect([...tags].filter((t) => !known.split(' ').includes(t))).toEqual([]);
    for (const e of canvasElement.querySelectorAll('*')) {
      const names = e.getAttributeNames();
      await expect(names.filter((n) => n.startsWith('on') || n === 'src' || n === 'id')).toEqual(
        [],
      );
    }
    for (const a of canvasElement.querySelectorAll('a')) {
      await expect(a.getAttribute('href')).toMatch(/^https?:\/\//);
      await expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    }
    await expect(within(canvasElement).getAllByText(/<script>/).length).toBeGreaterThan(0);
  },
};
