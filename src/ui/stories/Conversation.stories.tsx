import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { expect, fireEvent, userEvent, waitFor } from 'storybook/test';
import type { Message } from '../../shared/types.ts';
import { Conversation } from '../Conversation.tsx';
import { Button } from '../parts.tsx';
import { ago, project, view, withClient } from './fixtures.tsx';

const says = (from: number, count: number): Message[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `m${from + i}`,
    project: 'j1',
    who: 'main',
    to: 'user',
    text: `${from + i}つ目の返事です。\n2行目です。`,
    bad: '',
    at: ago(60),
  }));

/** 返事が増える会話。続けて何回にも分けて届く */
function Growing(): ReactNode {
  const [count, setCount] = useState(20);
  const add = (): void => {
    setCount((n) => n + 1);
    // 前の分を送った知らせが画面に届く前に、次の分が増える
    for (const ms of [0, 1, 2, 4, 8]) setTimeout(() => setCount((n) => n + 1), ms);
  };
  return (
    <div style={{ height: 480, display: 'flex' }}>
      <Conversation view={view({ msgs: says(1, count) })} project={project()} />
      <Button onClick={add}>返事を増やす</Button>
    </div>
  );
}

const meta = {
  title: '部品/会話',
  component: Growing,
  decorators: [withClient()],
} satisfies Meta<typeof Growing>;
export default meta;
type Story = StoryObj<typeof meta>;

const left = (box: HTMLElement): number => box.scrollHeight - box.scrollTop - box.clientHeight;

export const 新しい返事が見える: Story = {
  play: async ({ canvas }) => {
    const box = canvas.getByRole('log', { name: '会話の記録' });
    await expect(box.scrollHeight).toBeGreaterThan(box.clientHeight + 200);
    await waitFor(() => expect(left(box)).toBeLessThan(2));
    for (const last of [26, 32]) {
      await userEvent.click(canvas.getByRole('button', { name: '返事を増やす' }));
      await canvas.findByText(new RegExp(`^${last}つ目`));
      await waitFor(() => expect(left(box)).toBeLessThan(2));
    }
  },
};

export const 前を読んでいる間は動かさない: Story = {
  play: async ({ canvas }) => {
    const box = canvas.getByRole('log', { name: '会話の記録' });
    await waitFor(() => expect(left(box)).toBeLessThan(2));
    await fireEvent.wheel(box, { deltaY: -500 });
    box.scrollTop = 0;
    await waitFor(() => expect(box.scrollTop).toBe(0));
    // 送った知らせが届くのを待つ
    await new Promise((done) => {
      requestAnimationFrame(() => requestAnimationFrame(done));
    });
    await userEvent.click(canvas.getByRole('button', { name: '返事を増やす' }));
    await canvas.findByText(/^26つ目/);
    await expect(box.scrollTop).toBe(0);
  },
};
