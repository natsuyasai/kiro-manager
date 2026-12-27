import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { Message, View } from '../../shared/types.ts';
import { App } from '../App.tsx';
import { ClientContext } from '../client.ts';
import { ago, ask, calls, check, FakeClient, project, task, turn, view } from './fixtures.tsx';

const report = {
  status: 'done',
  summary: '注文の行に配送日を出しました。',
  question: '',
  options: [],
} as const;
const running = task({
  id: 't2',
  title: '注文の行に配送日を出す',
  asking: false,
  since: ago(30),
  act: {
    live: '一覧の行を直しています。\n```report\n{ "v": 1',
    tools: [{ id: 'c1', title: 'node test.mjs', status: 'in_progress' }],
    quiet: 200,
    flow: false,
  },
});
const first = ask();
const busy = (): View =>
  view({
    projects: [project({ live: 2 }), project({ id: 'j2', name: '調べもの' })],
    asks: [first],
    tasks: [task({ asking: true }), running],
    turns: [turn({ id: 'a1', label: '許可待ち', title: 'backend: git add -A' })],
  });

const shade = (e: Element): string => getComputedStyle(e).backgroundColor;

let client = new FakeClient();

const meta = {
  title: '画面/全体',
  component: App,
  render: () => (
    <ClientContext value={client}>
      <App />
    </ClientContext>
  ),
  beforeEach: () => {
    client = new FakeClient({ view: busy() });
  },
} satisfies Meta<typeof App>;
export default meta;
type Story = StoryObj<typeof meta>;
type Canvas = Parameters<NonNullable<Story['play']>>[0]['canvas'];

const openProject = async (canvas: Canvas): Promise<void> => {
  const list = within(await canvas.findByRole('region', { name: 'プロジェクト' }));
  await userEvent.click(list.getByRole('button', { name: /^ECサイト/ }));
  await canvas.findByRole('navigation', { name: '作業の一覧' });
};

export const 許可を続けて答える: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    // いちばん長く待っているものが、初めから中央に開いている
    const yes = await canvas.findByRole('button', { name: '今回だけ許可' });
    await waitFor(() => expect(yes).toBeEnabled(), { timeout: 3000 });
    await userEvent.click(yes);
    const next = ask({ id: 'a2', command: "git commit -m '配送日'", at: ago(0) });
    client.change((v) => ({ ...v, asks: [next], turns: [turn({ id: 'a2', label: '許可待ち' })] }));
    await expect(await canvas.findByText("git commit -m '配送日'")).toBeVisible();
    // 答えた後は、次の見出しに移る。ボタンの上には置かない
    const heading = canvas.getByRole('heading', { name: /backendで、このコマンド/ });
    await waitFor(() => expect(heading).toHaveFocus());
    // すぐ続けて押しても、次の求めは許可されない
    const again = canvas.getByRole('button', { name: '今回だけ許可' });
    await expect(again).toBeDisabled();
    await userEvent.click(again, { pointerEventsCheck: 0 });
    await expect(calls).toHaveBeenCalledTimes(1);
  },
};

export const F6であなたの番へ移る: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    await userEvent.click(canvas.getByLabelText('メインに伝える'));
    await userEvent.keyboard('{F6}');
    await expect(canvas.getByRole('heading', { name: /backendで、このコマンド/ })).toHaveFocus();
    const yes = canvas.getByRole('button', { name: '今回だけ許可' });
    await waitFor(() => expect(yes).toBeEnabled(), { timeout: 3000 });
    // 見出しから、覚える印、許可の順にTabで届く
    await userEvent.tab();
    await userEvent.tab();
    await expect(yes).toHaveFocus();
  },
};

export const 動いている作業: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    await userEvent.click(canvas.getByRole('treeitem', { name: /配送日を出す/ }));
    await expect(await canvas.findByText('一覧の行を直しています。')).toBeVisible();
    await expect(canvas.getByText(/3分20秒、動きがありません/)).toBeVisible();
    // 開いているもののほかに、あなたの番があることを伝える
    await expect(canvas.getByRole('button', { name: /次のあなたの番を開く/ })).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '停止する' }));
    await expect(calls).toHaveBeenCalledWith('stop', { id: 't2' });
  },
};

export const メインに伝える: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    const box = canvas.getByLabelText('メインに伝える');
    const send = canvas.getByRole('button', { name: '送る' });
    await expect(send).toBeDisabled();
    await userEvent.type(box, '曜日も付けて');
    // 知らせが届いて画面が変わっても、書きかけの文は残る
    client.change((v) => ({ ...v, asks: [], turns: [] }));
    await waitFor(() => expect(canvas.queryByRole('button', { name: '今回だけ許可' })).toBeNull());
    await expect(box).toHaveValue('曜日も付けて');
    await userEvent.click(send);
    await expect(calls).toHaveBeenCalledWith('say', { project: 'j1', text: '曜日も付けて' });
    await waitFor(() => expect(box).toHaveValue(''));
  },
};

export const つながらない: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    await userEvent.type(canvas.getByLabelText('メインに伝える'), '書きかけ');
    client.lost = true;
    client.change((v) => v);
    await expect(await canvas.findByText(/道具とつながりません/)).toBeVisible();
    await expect(canvas.getByLabelText('メインに伝える')).toHaveValue('書きかけ');
    client.lost = false;
    await userEvent.click(canvas.getByRole('button', { name: 'つなぎ直す' }));
    await waitFor(() => expect(canvas.queryByText(/道具とつながりません/)).toBeNull());
    await expect(canvas.getByLabelText('メインに伝える')).toHaveValue('書きかけ');
  },
};

export const 作業を取り下げる: Story = {
  beforeEach: () => {
    client = new FakeClient({
      view: view({
        tasks: [
          task({
            state: 'check',
            report: { ...report, options: [] },
            check: check({ notes: ['気になる点'] }),
          }),
        ],
        turns: [turn()],
      }),
    });
  },
  play: async ({ canvas }) => {
    await openProject(canvas);
    await userEvent.click(await canvas.findByRole('button', { name: 'この作業を取り下げる' }));
    const dialog = within(await canvas.findByRole('dialog'));
    await expect(dialog.getByText(/ブランチに残ります/)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: '取り下げる' }));
    await expect(calls).toHaveBeenCalledWith('dropTask', { id: 't1' });
  },
};

export const 調べた結果: Story = {
  beforeEach: () => {
    client = new FakeClient({
      view: view({
        tasks: [
          task({
            kind: 'research',
            state: 'done',
            area: 'f9',
            result: '次の2つを返します。\n- id: 整数',
          }),
        ],
      }),
    });
  },
  play: async ({ canvas }) => {
    await openProject(canvas);
    await expect(canvas.getByText('いま、あなたの番のものはありません')).toBeVisible();
    // 済んだ頼みごとは閉じている。開くと、中の作業が見える
    await expect(canvas.queryByRole('treeitem', { name: /注文APIに/ })).toBeNull();
    await userEvent.click(canvas.getByRole('treeitem', { name: /注文に配送日を足して/ }));
    await userEvent.click(canvas.getByRole('treeitem', { name: /注文APIに/ }));
    await expect(await canvas.findByText(/id: 整数/)).toBeVisible();
  },
};

export const 見本から始める: Story = {
  beforeEach: () => {
    client = new FakeClient({
      view: view({
        practice: true,
        sample: true,
        msgs: [],
        places: [],
        examples: ['「D:\\資料」のメモを、1つのまとめにして。'],
      }),
    });
  },
  play: async ({ canvas }) => {
    await openProject(canvas);
    await expect(canvas.getByText('練習: Kiroは使いません')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: /1つのまとめにして/ }));
    await expect(canvas.getByLabelText('メインに伝える')).toHaveValue(
      '「D:\\資料」のメモを、1つのまとめにして。',
    );
  },
};

export const 終了する: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: '終了' }));
    const dialog = within(await canvas.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'やめる' }));
    await expect(canvas.queryByRole('dialog')).toBeNull();
    // 閉じたら、開いたボタンへ戻る
    await expect(canvas.getByRole('button', { name: '終了' })).toHaveFocus();
    await userEvent.click(canvas.getByRole('button', { name: '終了' }));
    await userEvent.click(await canvas.findByRole('button', { name: '終わる' }));
    await expect(calls).toHaveBeenCalledWith('quit', {});
    await expect(await canvas.findByRole('heading', { name: '終わりました' })).toBeVisible();
  },
};

export const 明暗の切り替え: Story = {
  play: async ({ canvas, globals }) => {
    const colors = { light: 'rgb(255, 255, 255)', dark: 'rgb(23, 25, 30)' };
    const dark = globals['theme'] === 'dark';
    await expect(shade(document.body)).toBe(dark ? colors.dark : colors.light);
    await userEvent.click(await canvas.findByRole('button', { name: '明暗' }));
    await expect(shade(document.body)).toBe(dark ? colors.light : colors.dark);
    await userEvent.click(canvas.getByRole('button', { name: '明暗' }));
  },
};

export const 狭い画面: Story = {
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas }) => {
    await openProject(canvas);
    await canvas.findByRole('button', { name: '今回だけ許可' });
    const page = document.documentElement;
    await expect(page.scrollWidth).toBeLessThanOrEqual(page.clientWidth);
    // 押すものは、指でも押せる大きさにする
    for (const b of canvas.getAllByRole('button')) {
      await expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    }
  },
};

/** 長い差分、長い原文、長い会話。開くものは全部開く */
const long = (): View => {
  const text = Array.from({ length: 60 }, (_, i) => `${i + 1}行目の文です。`).join('\n');
  const msgs = Array.from({ length: 40 }, (_, i): Message => {
    const [who, to] = i % 2 === 0 ? ['main', 'user'] : ['t1', 'manager'];
    return { id: `m${i}`, project: 'j1', who, to, text, bad: '', at: ago(600 - i) };
  });
  const files = ['a.js', 'b.js', 'c.js'].map((file) => ({
    file,
    add: 1,
    del: 1,
    origin: 'kiro' as const,
    undone: false,
  }));
  const jobs = Array.from({ length: 30 }, (_, i) => ({ id: `k${i + 1}`, title: `${i + 1}つ目` }));
  const work = jobs.map((j, i) =>
    task({ id: `t${i + 1}`, job: j.id, state: 'check', check: check({ files }), result: text }),
  );
  return view({ msgs, tasks: work, projects: [project({ jobs })], turns: [turn()] });
};
const LONG_DIFF = `@@ -1,80 +1,80 @@\n${Array.from({ length: 80 }, (_, i) => `${i % 2 === 0 ? '-' : '+'}行 ${i}`).join('\n')}\n`;

const openAll = async (canvas: Canvas): Promise<HTMLElement> => {
  await openProject(canvas);
  await userEvent.click(canvas.getByRole('treeitem', { name: /ECサイト/ }));
  const [first] = canvas.getAllByRole('treeitem', { name: /注文APIに/ });
  if (first !== undefined) await userEvent.click(first);
  await canvas.findByRole('button', { name: '差し戻す' });
  for (const d of document.querySelectorAll('details')) d.open = true;
  await waitFor(() => expect(canvas.getAllByRole('table')).toHaveLength(3));
  const app = document.querySelector<HTMLElement>('.app');
  if (app === null) throw new Error('画面がありません');
  return app;
};

const manyLines = (): void => {
  client = new FakeClient({ view: long(), diff: LONG_DIFF });
};

const eachPaneScrolls: Story['play'] = async ({ canvas }) => {
  const app = await openAll(canvas);
  const page = document.documentElement;
  await expect(app.getBoundingClientRect().height).toBe(window.innerHeight);
  await expect(page.scrollHeight).toBe(page.clientHeight);
  // 区画の中は、それぞれ終わりまで送れる
  for (const name of ['.list', '.stage', '.messages']) {
    const pane = document.querySelector<HTMLElement>(name);
    if (pane === null) throw new Error(`${name}がありません`);
    await expect(pane.scrollHeight).toBeGreaterThan(pane.clientHeight);
    pane.scrollTop = pane.scrollHeight;
    await waitFor(() => expect(pane.scrollTop).toBeGreaterThan(0));
    // 終わりの余白は、最後の中身の下の分だけにする
    const [last] = [...pane.children].slice(-1);
    const gap = pane.getBoundingClientRect().bottom - (last?.getBoundingClientRect().bottom ?? 0);
    await expect(gap).toBeLessThan(40);
  }
  await expect(page.scrollTop).toBe(0);
  await expect(canvas.getByRole('button', { name: '送る' })).toBeVisible();
};

export const 低い窓でも区画ごとに送る: Story = {
  beforeEach: manyLines,
  globals: { viewport: { value: 'low', isRotated: false } },
  play: eachPaneScrolls,
};

export const 高い窓でも区画ごとに送る: Story = {
  beforeEach: manyLines,
  globals: { viewport: { value: 'tall', isRotated: false } },
  play: eachPaneScrolls,
};

/** 狭い画面では全体を送る。中身より下に余白を作らない */
const pageScrolls: Story['play'] = async ({ canvas }) => {
  const app = await openAll(canvas);
  const page = document.documentElement;
  await expect(page.scrollHeight).toBeGreaterThan(page.clientHeight);
  await expect(Math.abs(page.scrollHeight - app.getBoundingClientRect().height)).toBeLessThan(2);
};

export const 中くらいの窓は中身で終わる: Story = {
  beforeEach: manyLines,
  globals: { viewport: { value: 'middle', isRotated: false } },
  play: pageScrolls,
};

export const 狭い画面は中身で終わる: Story = {
  beforeEach: manyLines,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: pageScrolls,
};
