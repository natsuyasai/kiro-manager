import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { expect, fn, userEvent } from 'storybook/test';
import type { View } from '../../shared/types.ts';
import { Tree } from '../Tree.tsx';
import { project, task, turn, view } from './fixtures.tsx';

const onOpen = fn();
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
    task({ id: 't9', project: 'j2', job: 'k9', title: '1つにする', state: 'question' }),
  ],
  turns: [
    turn({ id: 'a1', task: 't3', label: '許可待ち' }),
    turn({ id: 't9', project: 'j2', task: 't9', label: '質問中' }),
  ],
});

function Sample({ data, start = 't3' }: { data: View; start?: string }): ReactNode {
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [now, setNow] = useState({ project: 'j1', task: start });
  return (
    <div style={{ width: 288 }}>
      <Tree
        view={data}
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
  },
} satisfies Meta<typeof Sample>;
export default meta;
type Story = StoryObj<typeof meta>;
type Canvas = Parameters<NonNullable<Story['play']>>[0]['canvas'];

const names = (canvas: Canvas): (string | null)[] =>
  canvas.getAllByRole('treeitem').map((n) => n.querySelector('.title')?.textContent ?? null);

export const 三つの段で並ぶ: Story = {
  play: async ({ canvas }) => {
    // 済んだ頼みごとと、開いていないプロジェクトは閉じている
    await expect(names(canvas)).toEqual([
      'ECサイト',
      '注文に配送日を足して',
      'API契約を決める',
      'APIに項目を足す',
      '画面に配送日を出す',
      '在庫の警告を直して',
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
    await expect(other).toHaveAccessibleName(/あなたの番 1件/);
    await expect(other.querySelector('.mark.you')).toBeVisible();
    // 自分で閉じても、中の待ちが上の行に出る
    const top = canvas.getByRole('treeitem', { name: /ECサイト/ });
    const twist = top.querySelector('.twist');
    if (twist === null) throw new Error('開け閉めの印がない');
    await userEvent.click(twist);
    await expect(top).toHaveAccessibleName(/あなたの番 1件/);
    await expect(canvas.queryByRole('treeitem', { name: /画面に配送日/ })).toBeNull();
    // 開け閉めだけでは、中央の画面は変わらない
    await expect(onOpen).not.toHaveBeenCalled();
  },
};

export const キーボードで動ける: Story = {
  play: async ({ canvas }) => {
    const at = (name: RegExp): HTMLElement => canvas.getByRole('treeitem', { name });
    await userEvent.tab();
    // 開いている作業から始まり、Tabで止まるのは1か所だけ
    await expect(at(/画面に配送日/)).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    await expect(at(/APIに項目/)).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(at(/注文に配送日/)).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(at(/注文に配送日/)).toHaveAttribute('aria-expanded', 'false');
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    await expect(at(/API契約/)).toHaveFocus();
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
    await userEvent.click(canvas.getByRole('treeitem', { name: /在庫の警告/ }));
    await expect(canvas.getByRole('treeitem', { name: /警告の条件/ })).toBeVisible();
    await expect(onOpen).toHaveBeenCalledTimes(2);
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
