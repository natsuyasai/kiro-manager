import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor } from 'storybook/test';
import { PermitCard } from './PermitCard.tsx';
import { ask, calls, refuse, withClient } from '../../../test/support/fixtures.tsx';

const meta = {
  title: 'カード/許可',
  component: PermitCard,
  args: { ask: ask(), place: 'C:\\Users\\me\\kw\\f1-a3f2c1', onDone: fn() },
  decorators: [withClient()],
} satisfies Meta<typeof PermitCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const コマンド: Story = {
  play: async ({ canvas, args }) => {
    const yes = canvas.getByRole('button', { name: '今回だけ許可' });
    // 出てすぐは押せない。前の許可の続きで押しても、読まずに許可したことにならない
    await expect(yes).toBeDisabled();
    await expect(canvas.getByRole('button', { name: '拒否' })).toBeDisabled();
    await expect(canvas.getByText(/次のコミットに入れる準備/)).toBeVisible();
    await waitFor(() => expect(yes).toBeEnabled(), { timeout: 3000 });
    await userEvent.click(yes);
    await expect(calls).toHaveBeenCalledExactlyOnceWith('permit', {
      id: 'a1',
      yes: true,
      remember: false,
    });
    await waitFor(() => expect(args.onDone).toHaveBeenCalledOnce());
  },
};

export const 広い許可は初めは選ばれていない: Story = {
  play: async ({ canvas }) => {
    const remember = canvas.getByRole('checkbox', { name: /同じコマンドを次から確認しない/ });
    await expect(remember).not.toBeChecked();
    await userEvent.click(remember);
    const yes = canvas.getByRole('button', { name: '許可して、次から確認しない' });
    await waitFor(() => expect(yes).toBeEnabled(), { timeout: 3000 });
    await userEvent.click(yes);
    await expect(calls).toHaveBeenCalledWith('permit', { id: 'a1', yes: true, remember: true });
  },
};

export const 拒否する: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('checkbox'));
    const no = canvas.getByRole('button', { name: '拒否' });
    await waitFor(() => expect(no).toBeEnabled(), { timeout: 3000 });
    await userEvent.click(no);
    // 断る時は、覚える印を付けていても覚えない
    await expect(calls).toHaveBeenCalledWith('permit', { id: 'a1', yes: false, remember: false });
  },
};

export const 注意が要るコマンド: Story = {
  args: {
    ask: ask({
      command: 'git reset --hard; Remove-Item src -Recurse',
      care: ['Gitの履歴や変更を変えることがあります', 'ファイルやフォルダを削除するコマンドです'],
      canRemember: false,
    }),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('ファイルやフォルダを削除するコマンドです')).toBeVisible();
    await expect(canvas.queryByRole('checkbox')).toBeNull();
    // つなげたコマンドは、一部だけの説明を出さない
    await expect(canvas.queryByText(/何も変えません/)).toBeNull();
  },
};

export const 別の方法で変えられたファイル: Story = {
  args: {
    ask: ask({
      command: null,
      title: '編集 10月の打ち合わせ.txt',
      files: ['D:\\資料\\打ち合わせメモ\\10月の打ち合わせ.txt'],
      care: ['始めた後に、別の方法で変えられたファイルです'],
      canRemember: false,
      detail: '10月の打ち合わせ\n- 配送日を出す\n',
    }),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('heading', { name: /操作を許可しますか/ })).toBeVisible();
    await userEvent.click(canvas.getByText('詳細を表示'));
    await expect(canvas.getByText(/配送日を出す/)).toBeVisible();
  },
};

export const 先に終わっていた: Story = {
  decorators: [
    withClient({ answers: { permit: () => refuse('この確認は、もう終わっています。') } }),
  ],
  play: async ({ canvas, args }) => {
    const yes = canvas.getByRole('button', { name: '今回だけ許可' });
    await waitFor(() => expect(yes).toBeEnabled(), { timeout: 3000 });
    await userEvent.click(yes);
    await expect(await canvas.findByRole('alert')).toHaveTextContent('もう終わっています');
    await expect(args.onDone).not.toHaveBeenCalled();
  },
};
