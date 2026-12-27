import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor } from 'storybook/test';
import { StartCard } from '../StartCard.tsx';
import { calls, look, place, plainPlace, refuse, task, withClient } from './fixtures.tsx';

const proposed = task({ state: 'proposed', area: null, begun: false });
const isNew = { place: null, task: { ...proposed, place: null, look: look() } };

const meta = {
  title: 'カード/開始の確認',
  component: StartCard,
  args: { task: proposed, place: place(), onDone: fn() },
  decorators: [withClient()],
} satisfies Meta<typeof StartCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const いつもの場所: Story = {
  play: async ({ canvas, args }) => {
    await expect(canvas.getByText(/元のフォルダは変わりません/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'この内容で始める' }));
    const { id, title, goal, done } = proposed;
    await expect(calls).toHaveBeenCalledWith('approveStart', {
      id,
      title,
      goal,
      done,
      place: null,
    });
    await waitFor(() => expect(args.onDone).toHaveBeenCalled());
  },
};

export const 初めての場所: Story = {
  args: isNew,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('heading', { name: /初めて使う場所/ })).toBeVisible();
    await expect(canvas.getByText(/コミットしていない変更が3件/)).toBeVisible();
    const test = canvas.getByLabelText('テストのコマンド');
    await expect(test).toHaveValue('npm test');
    await userEvent.clear(test);
    await userEvent.type(test, 'npm run check');
    await userEvent.click(canvas.getByRole('button', { name: 'この場所を許可して始める' }));
    await expect(calls).toHaveBeenCalledWith(
      'approveStart',
      expect.objectContaining({
        place: {
          name: 'frontend',
          base: 'main',
          about: '',
          prepare: 'npm ci',
          test: 'npm run check',
        },
      }),
    );
  },
};

export const ブランチの誤りは欄のそばに出る: Story = {
  args: isNew,
  decorators: [
    withClient({
      answers: { approveStart: () => refuse('ブランチ「main」が見つかりません。', 'base') },
    }),
  ],
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'この場所を許可して始める' }));
    const base = canvas.getByLabelText('写しの元にするブランチ');
    await waitFor(() => expect(base).toHaveAttribute('aria-invalid', 'true'));
    await expect(base).toHaveAccessibleDescription('ブランチ「main」が見つかりません。');
    await expect(base).toHaveFocus();
    // 直している間も消えない
    await userEvent.type(base, 'x');
    await expect(canvas.getAllByRole('alert')).toHaveLength(1);
    await expect(args.onDone).not.toHaveBeenCalled();
  },
};

export const 内容を直してから始める: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: '内容を直す' }));
    const done = canvas.getByLabelText('完了の条件');
    await userEvent.clear(done);
    await userEvent.type(done, '日付の形も確かめること');
    await userEvent.click(canvas.getByRole('button', { name: 'この内容で始める' }));
    await expect(calls).toHaveBeenCalledWith(
      'approveStart',
      expect.objectContaining({ done: '日付の形も確かめること' }),
    );
  },
};

export const Gitのない場所: Story = {
  args: {
    place: null,
    task: { ...isNew.task, look: look({ ...plainPlace(), notes: [], git: null }) },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/ファイルを直接変えます/)).toBeVisible();
    await expect(canvas.getByText(/42ファイル、3\.2MB/)).toBeVisible();
    await expect(canvas.queryByLabelText('写しの元にするブランチ')).toBeNull();
  },
};

export const Gitのない大きい場所: Story = {
  args: {
    place: plainPlace({ size: { files: 5001, bytes: 1, tooLarge: true, big: ['録画.mp4'] } }),
    task: { ...proposed, place: 'l2' },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/コマンドが変えたものは戻せません/)).toBeVisible();
    await expect(canvas.getByText(/録画\.mp4/)).toBeVisible();
  },
};

export const 調べるだけ: Story = {
  args: { task: { ...proposed, kind: 'research', title: '注文のAPIが返すものを調べる' } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/読むだけです/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '見送る' }));
    await expect(calls).toHaveBeenCalledWith('dropTask', { id: 't1' });
  },
};
