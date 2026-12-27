import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { ResultCard } from '../ResultCard.tsx';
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
} from './fixtures.tsx';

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
    notes: ['1件は、Kiroの編集機能を通っていない変更です。'],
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
  args: { task: ready, place: place(), area: area(), onDone: fn() },
  decorators: [withClient()],
} satisfies Meta<typeof ResultCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 統合待ち: Story = {
  play: async ({ canvas, args }) => {
    // 差分は初めから見え、行番号と印でも分かる
    const diff = await canvas.findByRole('region', { name: 'src/orders.jsの差分' });
    await expect(within(diff).getByText('足した行')).toBeInTheDocument();
    await expect(canvas.getByText('テスト合格', { selector: '.chip' })).toBeVisible();
    await expect(canvas.getByText('kiro/f1-a3f2c1')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '統合した。完了にする' }));
    await expect(calls).toHaveBeenCalledWith('merged', { id: 't1' });
    await waitFor(() => expect(args.onDone).toHaveBeenCalled());
  },
};

export const 取り決めの承認: Story = {
  args: { task: { ...ready, state: 'agree', kind: 'agree' } },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'この取り決めを承認する' }));
    await expect(calls).toHaveBeenCalledWith('approveAgreement', { id: 't1' });
  },
};

export const テスト不合格を差し戻す: Story = {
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
    await userEvent.click(canvas.getByRole('button', { name: '差し戻す' }));
    const send = canvas.getByRole('button', { name: '直しを頼む' });
    await expect(send).toBeDisabled();
    await userEvent.type(canvas.getByLabelText('直してほしいこと'), '名前を元に戻して');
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
    await userEvent.click(canvas.getByRole('button', { name: 'この取り決めを承認する' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('変更が入りました');
    await expect(args.onDone).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole('button', { name: '調べ直す' }));
    await expect(calls).toHaveBeenLastCalledWith('recheck', { id: 't1' });
  },
};

export const Gitなしの変更を元に戻す: Story = {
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
    await userEvent.click(canvas.getByRole('button', { name: '選んだ2件を元に戻す' }));
    await expect(calls).toHaveBeenLastCalledWith('undo', {
      id: 't1',
      files: ['まとめ.md', '10月.txt'],
      force: false,
    });
    const dialog = await canvas.findByRole('dialog', { name: /変わったファイルがあります/ });
    // 初めは「やめる」に置く。Enterを続けて押しても上書きしない
    await expect(within(dialog).getByRole('button', { name: 'やめる' })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: '今の中身を上書きして戻す' }));
    await expect(calls).toHaveBeenLastCalledWith('undo', {
      id: 't1',
      files: ['10月.txt'],
      force: true,
    });
  },
};

export const Gitなしの変更を認める: Story = {
  args: plain,
  play: async ({ canvas }) => {
    await expect(canvas.queryByText(/統合してください/)).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'この変更でよい。完了にする' }));
    await expect(calls).toHaveBeenCalledWith('accept', { id: 't1' });
  },
};

export const 戻した後にもう一度入れる: Story = {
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
    await userEvent.click(canvas.getByRole('button', { name: 'もう一度入れる' }));
    await expect(calls).toHaveBeenCalledWith('redo', { id: 't1', files: ['まとめ.md'] });
    await expect(await canvas.findByRole('alert')).toHaveTextContent('まとめ.md（使用中）');
  },
};

export const 文字ではないファイル: Story = {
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
