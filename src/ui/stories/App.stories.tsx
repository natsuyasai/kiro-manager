import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test';
import type { Message, ProjectView, View } from '../../shared/types.ts';
import { App } from '../App.tsx';
import { ClientContext } from '../client.ts';
import {
  ago,
  ask,
  calls,
  check,
  FakeClient,
  place,
  project,
  task,
  turn,
  view,
} from './fixtures.tsx';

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
const COMPOSER = 'メインセッションに依頼や指示を入力';
type Canvas = Parameters<NonNullable<Story['play']>>[0]['canvas'];

const openProject = async (canvas: Canvas): Promise<void> => {
  const list = within(await canvas.findByRole('region', { name: 'プロジェクト' }));
  await userEvent.click(list.getByRole('button', { name: /^ECサイト/ }));
  await canvas.findByRole('region', { name: 'メインセッション' });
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
    const heading = canvas.getByRole('heading', { name: /backend: コマンドの実行を許可しますか/ });
    await waitFor(() => expect(heading).toHaveFocus());
    // すぐ続けて押しても、次の求めは許可されない
    const again = canvas.getByRole('button', { name: '今回だけ許可' });
    await expect(again).toBeDisabled();
    await userEvent.click(again, { pointerEventsCheck: 0 });
    await expect(calls).toHaveBeenCalledTimes(1);
  },
};

export const F6で確認が必要なものへ移る: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    await userEvent.click(canvas.getByLabelText(COMPOSER));
    await userEvent.keyboard('{F6}');
    await expect(
      canvas.getByRole('heading', { name: /backend: コマンドの実行を許可しますか/ }),
    ).toHaveFocus();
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
    await expect(canvas.getByText(/3分20秒、Kiroから応答がありません/)).toBeVisible();
    // 開いているもののほかに、対応待ちがあることを伝える
    await expect(canvas.getByRole('button', { name: /確認が必要なものを開く/ })).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '停止' }));
    await expect(calls).toHaveBeenCalledWith('stop', { id: 't2' });
  },
};

export const 入力中の文は残る: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    const box = canvas.getByLabelText(COMPOSER);
    const send = canvas.getByRole('button', { name: '送信' });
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
    await userEvent.type(canvas.getByLabelText(COMPOSER), '書きかけ');
    client.lost = true;
    client.change((v) => v);
    await expect(await canvas.findByText(/接続が切れました/)).toBeVisible();
    await expect(canvas.getByLabelText(COMPOSER)).toHaveValue('書きかけ');
    client.lost = false;
    await userEvent.click(canvas.getByRole('button', { name: '再接続' }));
    await waitFor(() => expect(canvas.queryByText(/接続が切れました/)).toBeNull());
    await expect(canvas.getByLabelText(COMPOSER)).toHaveValue('書きかけ');
  },
};

export const 作業を中止する: Story = {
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
    await userEvent.click(await canvas.findByRole('button', { name: 'この作業を中止' }));
    const dialog = within(await canvas.findByRole('dialog'));
    await expect(dialog.getByText(/ブランチに残ります/)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: '作業を中止' }));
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
    await expect(canvas.getByText('確認が必要なものはありません')).toBeVisible();
    // 済んだ依頼は閉じている。開くと、中の作業が見える
    await expect(canvas.queryByRole('treeitem', { name: /注文APIに/ })).toBeNull();
    await userEvent.click(canvas.getByRole('treeitem', { name: /注文に配送日を足して/ }));
    await userEvent.click(canvas.getByRole('treeitem', { name: /注文APIに/ }));
    await expect(await canvas.findByText(/id: 整数/)).toBeVisible();
  },
};

export const サンプルから始める: Story = {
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
    await expect(canvas.getByText('練習モード: Kiroは使いません')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: /1つのまとめにして/ }));
    await expect(canvas.getByLabelText(COMPOSER)).toHaveValue(
      '「D:\\資料」のメモを、1つのまとめにして。',
    );
  },
};

export const 終了する: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'アプリを終了' }));
    const dialog = within(await canvas.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'キャンセル' }));
    await expect(canvas.queryByRole('dialog')).toBeNull();
    // 閉じたら、開いたボタンへ戻る
    await expect(canvas.getByRole('button', { name: 'アプリを終了' })).toHaveFocus();
    await userEvent.click(canvas.getByRole('button', { name: 'アプリを終了' }));
    await userEvent.click(await canvas.findByRole('button', { name: '終了する' }));
    await expect(calls).toHaveBeenCalledWith('quit', {});
    await expect(
      await canvas.findByRole('heading', { name: 'アプリを終了しました' }),
    ).toBeVisible();
  },
};

export const テーマの切り替え: Story = {
  play: async ({ canvas, globals }) => {
    const colors = { light: 'rgb(255, 255, 255)', dark: 'rgb(23, 25, 30)' };
    const dark = globals['theme'] === 'dark';
    await expect(shade(document.body)).toBe(dark ? colors.dark : colors.light);
    const box = await canvas.findByRole('combobox', { name: 'テーマ' });
    await userEvent.selectOptions(box, dark ? 'ライト' : 'ダーク');
    const theme = dark ? 'light' : 'dark';
    await expect(calls).toHaveBeenLastCalledWith('setTheme', { theme });
    // 選んだものは記録され、次に開いた時も同じになる
    client.change((v) => ({ ...v, settings: { ...v.settings, theme } }));
    await waitFor(() => expect(shade(document.body)).toBe(dark ? colors.light : colors.dark));
    await expect(box).toHaveDisplayValue(dark ? 'ライト' : 'ダーク');
    document.documentElement.dataset['theme'] = dark ? 'dark' : 'light';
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
  // 狭い画面では、左の欄をボタンで開く
  if (window.innerWidth < 720) {
    await userEvent.click(canvas.getByRole('button', { name: 'プロジェクト一覧' }));
  }
  const [first] = canvas.getAllByRole('treeitem', { name: /注文APIに/ });
  if (first !== undefined) await userEvent.click(first);
  await canvas.findByRole('button', { name: '修正を依頼' });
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
  await expect(canvas.getByRole('button', { name: '送信' })).toBeVisible();
};

export const 低い窓でも区画ごとにスクロールする: Story = {
  beforeEach: manyLines,
  globals: { viewport: { value: 'low', isRotated: false } },
  play: eachPaneScrolls,
};

export const 高い窓でも区画ごとにスクロールする: Story = {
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

const quiet = (o: Partial<View> = {}): (() => void) => {
  return () => {
    client = new FakeClient({ view: view(o) });
  };
};
const writing = async (canvas: Canvas): Promise<HTMLElement> => {
  await openProject(canvas);
  return canvas.getByLabelText(COMPOSER);
};
const said = (text: string): [string, unknown] => ['say', { project: 'j1', text }];

export const Enterで送信する: Story = {
  beforeEach: quiet(),
  play: async ({ canvas }) => {
    const box = await writing(canvas);
    await expect(canvas.getByText(/Enterで送信、Shift\+Enterで改行/)).toBeVisible();
    // 何も入力していない時は、送信も改行もしない
    await userEvent.type(box, '{Enter}');
    await expect(box).toHaveValue('');
    await userEvent.type(box, '1行目{Shift>}{Enter}{/Shift}2行目');
    await expect(box).toHaveValue('1行目\n2行目');
    await expect(calls).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    await expect(calls).toHaveBeenCalledExactlyOnceWith(...said('1行目\n2行目'));
    await waitFor(() => expect(box).toHaveValue(''));
  },
};

export const CtrlとEnterで送信する設定: Story = {
  beforeEach: quiet({ settings: { ...view().settings, sendKey: 'ctrl-enter' } }),
  play: async ({ canvas }) => {
    const box = await writing(canvas);
    await expect(canvas.getByText(/Ctrl\+Enterで送信、Enterで改行/)).toBeVisible();
    await userEvent.type(box, '1行目{Enter}2行目');
    await expect(box).toHaveValue('1行目\n2行目');
    await expect(calls).not.toHaveBeenCalled();
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect(calls).toHaveBeenCalledExactlyOnceWith(...said('1行目\n2行目'));
  },
};

/** 変換の途中と、確定のEnter。ブラウザーによって届き方が違うので、どちらも試す */
const composeIn = async (canvas: Canvas, more: KeyboardEventInit): Promise<void> => {
  const box = await writing(canvas);
  await userEvent.type(box, '配送日');
  const press = async (init: KeyboardEventInit): Promise<void> => {
    const base = { key: 'Enter', bubbles: true, cancelable: true, ...more };
    await fireEvent(box, new KeyboardEvent('keydown', { ...base, ...init }));
  };
  await fireEvent.compositionStart(box);
  await press({ isComposing: true, keyCode: 229 });
  await fireEvent.compositionEnd(box, { data: '配送日' });
  // 確定の後に、変換に使ったEnterが届くブラウザーがある
  await press({ isComposing: false, keyCode: 229 });
  await expect(calls).not.toHaveBeenCalled();
  await expect(box).toHaveValue('配送日');
  await press({ keyCode: 13 });
  await waitFor(() => expect(calls).toHaveBeenCalledExactlyOnceWith(...said('配送日')));
};

export const 変換を確定するEnterでは送信しない: Story = {
  beforeEach: quiet(),
  play: async ({ canvas }) => await composeIn(canvas, {}),
};

export const 変換を確定するCtrlとEnterでも送信しない: Story = {
  beforeEach: quiet({ settings: { ...view().settings, sendKey: 'ctrl-enter' } }),
  play: async ({ canvas }) => await composeIn(canvas, { ctrlKey: true }),
};

export const 送信のキーで許可はしない: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    const yes = await canvas.findByRole('button', { name: '今回だけ許可' });
    await waitFor(() => expect(yes).toBeEnabled(), { timeout: 3000 });
    await userEvent.type(canvas.getByLabelText(COMPOSER), 'よろしく{Enter}');
    await userEvent.keyboard('{Enter}{Control>}{Enter}{/Control}');
    await expect(calls.mock.calls.map(([op]) => op)).toEqual(['say']);
  },
};

export const 新しい依頼はどこからでも書ける: Story = {
  beforeEach: quiet(),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'アプリ設定' }));
    await userEvent.click(canvas.getByRole('button', { name: '新しい依頼' }));
    await expect(await canvas.findByLabelText(COMPOSER)).toHaveFocus();
    await expect(canvas.getByText(/新しい依頼として送信します/)).toBeVisible();
    // 進行中の依頼があれば、その続きになることを、送る前に伝える
    client.change((v) => ({ ...v, projects: [project({ main: 'running' })] }));
    await expect(
      await canvas.findByText(/進行中の依頼「注文に配送日を足して」への指示として送信します/),
    ).toBeVisible();
  },
};

export const 左の欄からプロジェクトとセッションを足す: Story = {
  beforeEach: quiet(),
  play: async ({ canvas }) => {
    // 設定を開いていても、同じ場所にある
    await userEvent.click(await canvas.findByRole('button', { name: 'アプリ設定' }));
    const add = canvas.getByRole('button', { name: '新しいプロジェクト' });
    await userEvent.click(add);
    const first = await canvas.findByRole('dialog', { name: '新しいプロジェクト' });
    await expect(within(first).getByLabelText('表示名')).toHaveFocus();
    first.dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull());
    await expect(add).toHaveFocus();
    await userEvent.click(canvas.getByRole('button', { name: 'ECサイトに新しいセッションを追加' }));
    await canvas.findByRole('dialog', { name: '「ECサイト」に新しいセッションを追加' });
    await userEvent.click(canvas.getByRole('button', { name: 'キャンセル' }));
    await userEvent.click(canvas.getByRole('button', { name: 'ECサイトのメニューを開く' }));
    await userEvent.click(canvas.getByRole('menuitem', { name: '表示名を変更' }));
    const rename = within(await canvas.findByRole('dialog'));
    await userEvent.type(rename.getByLabelText('表示名'), '2');
    await userEvent.click(rename.getByRole('button', { name: '表示名を変更' }));
    await expect(calls).toHaveBeenLastCalledWith('renameProject', { id: 'j1', name: 'ECサイト2' });
    await userEvent.click(canvas.getByRole('button', { name: 'ECサイトのメニューを開く' }));
    await userEvent.click(canvas.getByRole('menuitem', { name: 'プロジェクト設定を開く' }));
    await expect(
      await canvas.findByRole('heading', { name: 'プロジェクト設定: ECサイト' }),
    ).toBeVisible();
  },
};

export const 作業からプロジェクトへ戻る: Story = {
  play: async ({ canvas }) => {
    await openProject(canvas);
    await userEvent.click(await canvas.findByRole('button', { name: 'ECサイト' }));
    await expect(
      await canvas.findByRole('heading', { name: /確認が必要なものはありません/ }),
    ).toBeVisible();
  },
};

const auto = (on: boolean, o: Partial<ProjectView> = {}): Partial<View> => ({
  projects: [project({ auto: on, ...o }), project({ id: 'j2', name: '調べもの' })],
});

export const 自動承認をオンにする: Story = {
  beforeEach: quiet({ ...auto(false), places: [place()] }),
  play: async ({ canvas }) => {
    await openProject(canvas);
    const toggle = canvas.getByRole('switch', { name: /自動承認/ });
    await expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    const dialog = within(await canvas.findByRole('dialog'));
    await expect(dialog.getByText(/事前に確認できません/)).toBeVisible();
    await expect(dialog.queryByText(/Gitのないワークスペース/)).toBeNull();
    // 押し間違いでオンにならないよう、初めは「キャンセル」に置く
    await expect(dialog.getByRole('button', { name: 'キャンセル' })).toHaveFocus();
    await expect(calls).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: 'オンにする' }));
    await expect(calls).toHaveBeenCalledExactlyOnceWith('setAuto', { project: 'j1', on: true });
    client.change((v) => ({ ...v, ...auto(true, { autoTold: 'git' }) }));
    await waitFor(() => expect(toggle).toBeChecked());
    // オンの間は、どのページでも帯が出ていて、1回でオフにできる
    await userEvent.click(canvas.getByRole('button', { name: 'アプリ設定' }));
    await expect(canvas.getByText('自動承認がオンです。')).toBeVisible();
    await expect(canvas.queryByRole('button', { name: /調べもの.*オフにする/ })).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: '「ECサイト」をオフにする' }));
    await expect(calls).toHaveBeenLastCalledWith('setAuto', { project: 'j1', on: false });
  },
};

export const Gitのないワークスペースが増えたらもう一度伝える: Story = {
  beforeEach: quiet(auto(false, { autoTold: 'git' })),
  play: async ({ canvas }) => {
    await openProject(canvas);
    await userEvent.click(canvas.getByRole('switch'));
    const dialog = within(await canvas.findByRole('dialog'));
    await expect(dialog.getByText(/Gitのないワークスペースがあります/)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'キャンセル' }));
    client.change((v) => ({ ...v, ...auto(false, { autoTold: 'plain' }) }));
    // 一度伝えた後は、すぐに切り替わる
    await waitFor(async () => {
      await userEvent.click(canvas.getByRole('switch'));
      await expect(canvas.queryByRole('dialog')).toBeNull();
    });
    await expect(calls).toHaveBeenCalledWith('setAuto', { project: 'j1', on: true });
  },
};

export const 自動承認でも確認が残るものと途中でオフにした時: Story = {
  beforeEach: () => {
    const care = ['自動承認の対象外です。ファイルやフォルダを削除するコマンドです'];
    client = new FakeClient({
      view: {
        ...busy(),
        ...auto(true, { autoTold: 'plain' }),
        asks: [ask({ command: 'rm -r build', care, canRemember: false })],
      },
    });
  },
  play: async ({ canvas }) => {
    await openProject(canvas);
    await expect(await canvas.findByText(/自動承認の対象外です/)).toBeVisible();
    await userEvent.click(canvas.getByRole('switch'));
    await expect(calls).toHaveBeenCalledExactlyOnceWith('setAuto', { project: 'j1', on: false });
    client.change((v) => ({ ...v, ...auto(false) }));
    // オフにしても、待っている確認は許可されずに残る
    await waitFor(() => expect(canvas.queryByText('自動承認がオンです。')).toBeNull());
    await expect(canvas.getByRole('button', { name: '今回だけ許可' })).toBeVisible();
  },
};
