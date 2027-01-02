import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Changes } from '../detail/Changes.tsx';
import { ResultCard } from './ResultCard.tsx';
import {
  area,
  calls,
  check,
  place,
  plainArea,
  plainPlace,
  refuse,
  task,
  withClient,
} from '../../../test/support/fixtures.tsx';

const report = {
  status: 'done',
  summary: '注文APIが配送日を返すようにしました。',
  question: '',
  options: [],
} as const;
const done = { report: { ...report, options: [] } };
const ready = task({ ...done, state: 'ready', check: check() });
const plainTask = task({
  ...done,
  state: 'check',
  place: 'l2',
  check: check({
    test: null,
    log: [],
    notes: ['1件は、編集機能を通っていない変更です。'],
    files: [
      { file: 'まとめ.md', add: 6, del: 0, origin: 'kiro', undone: false },
      { file: '10月.txt', add: 1, del: 0, origin: 'kiro', undone: false },
      { file: '件数.txt', add: 1, del: 0, origin: 'unknown', undone: false },
    ],
  }),
});
const plain = { task: plainTask, place: plainPlace(), area: plainArea() };

const meta = {
  title: 'カード/結果',
  component: ResultCard,
  args: { task: ready, place: place(), area: area(), onDone: fn(), onOpen: fn() },
  decorators: [withClient()],
} satisfies Meta<typeof ResultCard>;
export default meta;
type Story = StoryObj<typeof meta>;

/** 右の詳細に出る、変更の一覧と差分 */
const changes: Pick<Story, 'render'> = {
  render: ({ task: t, area: a }) => <Changes task={t} area={a} main="idle" />,
};

export const マージ待ち: Story = {
  play: async ({ canvas, args }) => {
    // 差分は長いので、会話には出さない
    await expect(canvas.getByText('src/orders.js')).toBeVisible();
    await expect(canvas.queryByRole('region', { name: /差分/ })).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: '差分を詳細で確認' }));
    await expect(args.onOpen).toHaveBeenCalled();
    await expect(canvas.getByText('テスト合格', { selector: '.chip' })).toBeVisible();
    await expect(canvas.getByText('kiro/f1-a3f2c1')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '自分でマージしたので、完了にする' }));
    await expect(calls).toHaveBeenCalledWith('merged', { id: 't1', sure: false });
    await waitFor(() => expect(args.onDone).toHaveBeenCalled());
  },
};

export const 差分: Story = {
  ...changes,
  play: async ({ canvas }) => {
    // 初めから見え、行番号と印でも分かる
    const diff = await canvas.findByRole('region', { name: 'src/orders.jsの差分' });
    await expect(within(diff).getByText('追加した行')).toBeInTheDocument();
  },
};

export const ファイルが多い時は件数だけにする: Story = {
  args: {
    task: {
      ...ready,
      check: check({
        files: Array.from({ length: 9 }, (_, i) => ({
          file: `src/${i + 1}.js`,
          add: 1,
          del: 0,
          origin: 'kiro' as const,
          undone: false,
        })),
      }),
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('ほか 3ファイル')).toBeVisible();
  },
};

export const 共通仕様の承認: Story = {
  args: { task: { ...ready, state: 'agree', kind: 'agree' } },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: '共通仕様として承認' }));
    await expect(calls).toHaveBeenCalledWith('approveAgreement', { id: 't1' });
  },
};

export const テスト不合格を修正を依頼する: Story = {
  args: {
    task: {
      ...ready,
      state: 'check',
      check: check({
        test: { ok: false, out: '不合格: 名前が違います', cmd: 'npm test', ms: 1 },
        notes: ['コミットしていない変更が1件あります。'],
      }),
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('不合格: 名前が違います')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '修正を依頼' }));
    const send = canvas.getByRole('button', { name: '修正の依頼を送信' });
    await expect(send).toBeDisabled();
    await userEvent.type(canvas.getByLabelText('修正してほしい内容'), '名前を元に戻して');
    await userEvent.click(send);
    await expect(calls).toHaveBeenCalledWith('answer', { id: 't1', text: '名前を元に戻して' });
  },
};

export const 見ていた後に変わった: Story = {
  args: { task: { ...ready, state: 'agree', kind: 'agree' } },
  decorators: [
    withClient({
      answers: {
        approveAgreement: () => refuse('見ていた後に変更が入りました。もう一度確認してください。'),
      },
    }),
  ],
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: '共通仕様として承認' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('変更が入りました');
    await expect(args.onDone).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole('button', { name: 'もう一度検査' }));
    await expect(calls).toHaveBeenLastCalledWith('recheck', { id: 't1' });
  },
};

export const Gitなしの変更を元に戻す: Story = {
  ...changes,
  args: plain,
  decorators: [
    withClient({
      answers: {
        undo: ({ files, force }) =>
          force
            ? { done: files, changed: [], failed: [] }
            : { done: ['まとめ.md'], changed: ['10月.txt'], failed: [] },
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByText('変更を元に戻す'));
    await expect(canvas.getByRole('checkbox', { name: 'まとめ.md' })).toBeChecked();
    // 誰が変えたか分からないものは、選ばないでおく
    await expect(canvas.getByRole('checkbox', { name: '件数.txt' })).not.toBeChecked();
    await userEvent.click(canvas.getByRole('button', { name: '選んだ2ファイルを元に戻す' }));
    await expect(calls).toHaveBeenLastCalledWith('undo', {
      id: 't1',
      files: ['まとめ.md', '10月.txt'],
      force: false,
    });
    const dialog = await canvas.findByRole('dialog', { name: /確認が必要なファイルがあります/ });
    // 初めは「キャンセル」に置く。Enterを続けて押しても上書きしない
    await expect(within(dialog).getByRole('button', { name: 'キャンセル' })).toHaveFocus();
    await userEvent.click(
      within(dialog).getByRole('button', { name: '現在の内容を上書きして元に戻す' }),
    );
    await expect(calls).toHaveBeenLastCalledWith('undo', {
      id: 't1',
      files: ['10月.txt'],
      force: true,
    });
  },
};

export const Gitなしの変更を承認する: Story = {
  args: plain,
  play: async ({ canvas }) => {
    await expect(canvas.queryByText(/マージしてください/)).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: '承認して完了にする' }));
    await expect(calls).toHaveBeenCalledWith('accept', { id: 't1' });
  },
};

export const 戻した後にもう一度入れる: Story = {
  ...changes,
  args: {
    ...plain,
    task: {
      ...plainTask,
      check: check({
        test: null,
        files: [{ file: 'まとめ.md', add: 6, del: 0, origin: 'kiro', undone: true }],
      }),
    },
  },
  decorators: [
    withClient({
      answers: {
        redo: () => ({ done: [], changed: [], failed: [{ file: 'まとめ.md', why: '使用中' }] }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByText('変更を元に戻す'));
    await userEvent.click(canvas.getByRole('button', { name: '再適用: まとめ.md' }));
    await expect(calls).toHaveBeenCalledWith('redo', { id: 't1', files: ['まとめ.md'] });
    await expect(await canvas.findByRole('alert')).toHaveTextContent('まとめ.md（使用中）');
  },
};

export const 文字ではないファイル: Story = {
  ...changes,
  args: {
    task: {
      ...ready,
      check: check({
        files: [{ file: '画像.png', add: null, del: null, origin: 'kiro', undone: false }],
      }),
    },
  },
  decorators: [withClient({ diff: '文字のファイルではないため表示しません。' })],
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/表示しません/)).toBeVisible();
  },
};
