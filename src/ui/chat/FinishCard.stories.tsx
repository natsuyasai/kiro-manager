import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent } from 'storybook/test';
import {
  ago,
  area,
  calls,
  check,
  project,
  task,
  view,
  withClient,
} from '../../../test/support/fixtures.tsx';
import { FinishCard } from './FinishCard.tsx';

const onDone = fn();
const onOpen = fn();
const finish = { job: 'k1', text: 'APIと画面の両方に配送日を足しました。', at: ago(30) };
const shared = { project: project(), finish, onDone, onOpen };
const ready = task({ job: 'k1', state: 'ready', check: check() });
const plain = task({ id: 't2', job: 'k1', place: 'l2', area: 'f2', state: 'done', check: check() });

const meta = {
  title: 'カード/完了の報告',
  decorators: [withClient()],
  beforeEach: () => {
    onDone.mockClear();
    onOpen.mockClear();
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const 変更のない依頼: Story = {
  render: () => <FinishCard {...shared} view={view()} />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: '確認済みにする' }));
    await expect(calls).toHaveBeenCalledWith('keepGoing', { project: 'j1', job: 'k1' });
    await expect(onDone).toHaveBeenCalled();
  },
};

/** マージするのは、Gitの変更だけ。その場で変えた分には、ブランチを出さない */
export const Gitの変更と_その場の変更: Story = {
  render: () => (
    <FinishCard
      {...shared}
      view={view({ tasks: [ready, plain], areas: [area(), area({ id: 'f2', mode: 'plain' })] })}
    />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole('listitem')).toHaveLength(2);
    await expect(canvas.getAllByRole('button', { name: /^ブランチ名をコピー/ })).toHaveLength(1);
    await userEvent.click(canvas.getByRole('button', { name: /^自分でマージしたので/ }));
    const args = { project: 'j1', job: 'k1', sure: false };
    await expect(calls).toHaveBeenCalledWith('mergedAll', args);
    await expect(onDone).toHaveBeenCalled();
  },
};
