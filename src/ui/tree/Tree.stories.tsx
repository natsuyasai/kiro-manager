import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { expect, fn, userEvent } from 'storybook/test';
import type { View } from '../../shared/types.ts';
import { Tree } from './Tree.tsx';
import { Field } from '../common/parts.tsx';
import { place, plainPlace, project, task, turn, view } from '../../../test/support/fixtures.tsx';

const onOpen = fn();
const onAct = fn();
const shape = view({
  projects: [
    project({
      jobs: [
        { id: 'k0', title: '在庫の警告を直して' },
        { id: 'k1', title: '注文に配送日を足して' },
      ],
    }),
    project({ id: 'j2', name: '社内ツール', jobs: [{ id: 'k9', title: '手順書をまとめて' }] }),
    project({ id: 'j3', name: '調べもの', jobs: [], main: 'running' }),
  ],
  tasks: [
    task({ id: 't0', job: 'k0', title: '警告の条件を直す', state: 'done' }),
    task({ id: 't1', job: 'k1', title: 'API契約を決める', state: 'done' }),
    task({ id: 't2', job: 'k1', title: 'APIに項目を足す', state: 'running' }),
    task({ id: 't3', job: 'k1', title: '画面に配送日を出す', state: 'running', asking: true }),
    task({
      id: 't9',
      project: 'j2',
      place: 'l9',
      job: 'k9',
      title: '1つにする',
      state: 'question',
    }),
  ],
  places: [place(), plainPlace(), place({ id: 'l9', project: 'j2', name: '手順書' })],
  turns: [
    turn({ id: 'a1', task: 't3', label: '許可待ち' }),
    turn({ id: 't9', project: 'j2', task: 't9', label: '回答待ち' }),
  ],
});

function Sample({ data, start = 't3' }: { data: View; start?: string }): ReactNode {
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [find, setFind] = useState('');
  const [now, setNow] = useState({ project: 'j1', task: start });
  return (
    <div style={{ width: 288 }}>
      <Field label="検索" value={find} onChange={setFind} />
      <Tree
        view={data}
        find={find}
        onAct={onAct}
        project={now.project}
        now={now.task}
        toggled={toggled}
        onToggle={(id, open) => setToggled((m) => new Map(m).set(id, open))}
        onOpen={(id, picked) => {
          onOpen(id, picked);
          setNow({ project: id, task: picked ?? 't9' });
        }}
      />
    </div>
  );
}

const meta = {
  title: '部品/ツリー',
  component: Sample,
  args: { data: shape },
  beforeEach: () => {
    onOpen.mockClear();
    onAct.mockClear();
  },
} satisfies Meta<typeof Sample>;
export default meta;
type Story = StoryObj<typeof meta>;
type Canvas = Parameters<NonNullable<Story['play']>>[0]['canvas'];

const names = (canvas: Canvas): (string | null)[] =>
  canvas.getAllByRole('treeitem').map((n) => n.querySelector('.title')?.textContent ?? null);

export const ワークスペースごとに並ぶ: Story = {
  play: async ({ canvas }) => {
    // 完了した作業と、開いていないプロジェクトは閉じている
    await expect(names(canvas)).toEqual([
      'ECサイト',
      'メインセッション',
      'backend',
      '画面に配送日を出す',
      'APIに項目を足す',
      '完了した作業',
      '打ち合わせメモ',
      'ワークスペースを追加',
      '社内ツール',
      '調べもの',
    ]);
    const row = canvas.getByRole('treeitem', { name: /画面に配送日/ });
    await expect(row).toHaveAttribute('aria-level', '3');
    await expect(row).toHaveAttribute('aria-selected', 'true');
    await expect(row).toHaveAccessibleName(/許可待ち/);
    // 飾りを増やさず、どの行も同じ高さの1行にする
    const heights = canvas.getAllByRole('treeitem').map((n) => n.getBoundingClientRect().height);
    await expect(new Set(heights)).toEqual(new Set([32]));
  },
};

export const 閉じていても待ちが分かる: Story = {
  play: async ({ canvas }) => {
    const other = canvas.getByRole('treeitem', { name: /社内ツール/ });
    await expect(other).toHaveAttribute('aria-expanded', 'false');
    await expect(other).toHaveAccessibleName(/1件の確認が必要/);
    await expect(other.querySelector('.mark.you')).toBeVisible();
    // 自分で閉じても、中の待ちが上の行に出る
    const top = canvas.getByRole('treeitem', { name: /ECサイト/ });
    const twist = top.querySelector('.twist');
    if (twist === null) throw new Error('開け閉めの印がない');
    await userEvent.click(twist);
    await expect(top).toHaveAccessibleName(/1件の確認が必要/);
    await expect(canvas.queryByRole('treeitem', { name: /画面に配送日/ })).toBeNull();
    // 開け閉めだけでは、中央の画面は変わらない
    await expect(onOpen).not.toHaveBeenCalled();
  },
};

export const キーボードで動ける: Story = {
  play: async ({ canvas }) => {
    const at = (name: RegExp): HTMLElement => canvas.getByRole('treeitem', { name });
    await userEvent.tab();
    await userEvent.tab();
    // 開いている作業から始まり、Tabで止まるのは1か所だけ
    await expect(at(/画面に配送日/)).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(at(/APIに項目/)).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(at(/^backend/)).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(at(/^backend/)).toHaveAttribute('aria-expanded', 'false');
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    await expect(at(/画面に配送日/)).toHaveFocus();
    await userEvent.keyboard('{End}');
    await expect(at(/調べもの/)).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{Home}');
    await expect(at(/ECサイト/)).toHaveFocus();
    await userEvent.keyboard('社');
    await expect(at(/社内ツール/)).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    // ほかのプロジェクトは、いちばん待っているものから開く
    await expect(onOpen).toHaveBeenCalledExactlyOnceWith('j2', null);
    await expect(at(/社内ツール/)).toHaveFocus();
    // 行のボタンにもTabで届き、その次でツリーの外へ出る
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: '社内ツールのメニューを開く' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('tree').contains(document.activeElement)).toBe(false);
  },
};

export const 押すと開く: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('treeitem', { name: /APIに項目/ }));
    await expect(onOpen).toHaveBeenLastCalledWith('j1', 't2');
    await userEvent.click(canvas.getByRole('treeitem', { name: /ECサイト/ }));
    await expect(onOpen).toHaveBeenLastCalledWith('j1', 'main');
    await userEvent.click(canvas.getByRole('treeitem', { name: /^メインセッション/ }));
    await expect(onOpen).toHaveBeenLastCalledWith('j1', 'main');
    await userEvent.click(canvas.getByRole('treeitem', { name: /^打ち合わせメモ/ }));
    await expect(onOpen).toHaveBeenLastCalledWith('j1', 'l2');
    // 完了した作業は、押すと開くだけ
    await userEvent.click(canvas.getByRole('treeitem', { name: /^完了した作業/ }));
    await expect(canvas.getByRole('treeitem', { name: /警告の条件/ })).toBeVisible();
    await expect(onOpen).toHaveBeenCalledTimes(4);
    await userEvent.click(canvas.getByRole('treeitem', { name: 'ワークスペースを追加' }));
    await expect(onAct).toHaveBeenLastCalledWith('j1', 'place');
  },
};

export const 長い名前は1行に収める: Story = {
  args: {
    data: view({
      projects: [project({ name: 'とても長い名前の、横には入りきらないプロジェクト' })],
      tasks: [task({ title: '横には入りきらない、とても長い題名の作業です', state: 'proposed' })],
      turns: [turn({ label: '開始の確認待ち' })],
    }),
    start: 't1',
  },
  play: async ({ canvas }) => {
    const row = canvas.getByRole('treeitem', { name: /長い題名/ });
    await expect(row.getBoundingClientRect().height).toBe(32);
    await expect(canvas.getByText('開始待ち', { selector: '.state' })).toBeVisible();
    // 切れた名前は、重ねると全部読める
    await expect(row).toHaveAttribute('title', expect.stringContaining('長い題名の作業です'));
  },
};

export const 行のボタンとメニュー: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'backendに新しいセッションを追加' }));
    await expect(onAct).toHaveBeenLastCalledWith('j1', 'session', 'l1');
    const open = canvas.getByRole('button', { name: '社内ツールのメニューを開く' });
    await userEvent.click(open);
    const items = canvas.getAllByRole('menuitem');
    await expect(items.map((i) => i.textContent)).toEqual([
      '新しいセッションを追加',
      'ワークスペースを追加',
      '表示名を変更',
      'プロジェクト設定を開く',
      'プロジェクトを削除',
    ]);
    await expect(items[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    await expect(items[4]).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect(canvas.queryByRole('menu')).toBeNull();
    await userEvent.click(open);
    await userEvent.click(canvas.getByRole('menuitem', { name: '表示名を変更' }));
    await expect(onAct).toHaveBeenLastCalledWith('j2', 'rename');
    // ボタンを押しても、行を開いたことにはしない
    await expect(onOpen).not.toHaveBeenCalled();
  },
};

export const 前の依頼を検索する: Story = {
  play: async ({ canvas }) => {
    const box = canvas.getByLabelText('検索');
    await userEvent.type(box, '警告');
    await expect(names(canvas)).toEqual([
      'ECサイト',
      'メインセッション',
      'backend',
      '完了した作業',
      '警告の条件を直す',
    ]);
    await userEvent.clear(box);
    await userEvent.type(box, 'どこにもない');
    await expect(canvas.getByText(/一致するものはありません/)).toBeVisible();
    await userEvent.clear(box);
    await expect(names(canvas)).toHaveLength(10);
  },
};
