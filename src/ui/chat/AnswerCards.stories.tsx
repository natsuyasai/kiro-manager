import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor } from 'storybook/test';
import {
  FinishCard,
  MainQuestionCard,
  MainStoppedCard,
  ReplyCard,
  StoppedCard,
} from './AnswerCards.tsx';
import {
  ago,
  area,
  calls,
  project,
  refuse,
  task,
  withClient,
} from '../../../test/support/fixtures.tsx';

const report = {
  status: 'question',
  summary: '一覧の行の形を確かめたところです。',
  question: '配送日はどの形で出しますか？',
  options: ['2026-12-27', '12月27日'],
} as const;
const asking = task({ state: 'question', report: { ...report, options: [...report.options] } });
const onDone = fn();

const meta = {
  title: 'カード/返事',
  decorators: [withClient()],
  beforeEach: () => {
    onDone.mockClear();
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const 質問に選んで答える: Story = {
  render: () => <ReplyCard task={asking} place="frontend" thinking onDone={onDone} />,
  play: async ({ canvas }) => {
    const send = canvas.getByRole('button', { name: '回答を送信' });
    await expect(send).toBeDisabled();
    await expect(canvas.getByText(/メインセッションが回答案を作成しています/)).toBeVisible();
    await userEvent.click(canvas.getByRole('radio', { name: '12月27日' }));
    await userEvent.click(send);
    await expect(calls).toHaveBeenCalledWith('answer', { id: 't1', text: '12月27日' });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  },
};

export const メインセッションの案で答える: Story = {
  render: () => (
    <ReplyCard
      task={{ ...asking, proposal: '契約どおり、YYYY-MM-DDのまま出す' }}
      place="frontend"
      onDone={onDone}
    />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: /メインセッションの提案/ })).toBeChecked();
    await userEvent.click(canvas.getByRole('button', { name: '回答を送信' }));
    await expect(calls).toHaveBeenCalledWith('sendProposal', {
      id: 't1',
      text: '契約どおり、YYYY-MM-DDのまま出す',
    });
  },
};

export const 自分で書いて答える: Story = {
  render: () => <ReplyCard task={asking} place="frontend" onDone={onDone} />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('radio', { name: '自分で入力' }));
    const send = canvas.getByRole('button', { name: '回答を送信' });
    await expect(send).toBeDisabled();
    await userEvent.type(canvas.getByLabelText('入力する内容'), '曜日も付けて');
    await userEvent.click(send);
    await expect(calls).toHaveBeenCalledWith('answer', { id: 't1', text: '曜日も付けて' });
  },
};

export const 続行できない: Story = {
  render: () => (
    <ReplyCard
      task={task({ state: 'blocked', why: 'コミットを断られました。' })}
      place="backend"
      onDone={onDone}
    />
  ),
  decorators: [
    withClient({ answers: { answer: () => refuse('同時に動かせるのは2つまでです。') } }),
  ],
  play: async ({ canvas }) => {
    await userEvent.type(canvas.getByLabelText('指示'), 'コミットせずに終えて');
    await userEvent.click(canvas.getByRole('button', { name: '指示を送信' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('2つまで');
    // 断られても、書いた文は消えない
    await expect(canvas.getByLabelText('指示')).toHaveValue('コミットせずに終えて');
    await expect(onDone).not.toHaveBeenCalled();
  },
};

export const 報告を読めない: Story = {
  render: () => (
    <ReplyCard task={task({ state: 'unread', why: '枠がない' })} place="backend" onDone={onDone} />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: /作業は終わっている/ }));
    await expect(calls).toHaveBeenCalledWith('asDone', { id: 't1' });
  },
};

export const 追加の指示の案を使わない: Story = {
  render: () => (
    <ReplyCard
      task={task({ proposal: 'テストも足してください。' })}
      place="backend"
      onDone={onDone}
    />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'この提案を破棄' }));
    await expect(calls).toHaveBeenCalledWith('dropProposal', { id: 't1' });
  },
};

export const 止まった: Story = {
  render: () => (
    <StoppedCard
      task={task({ state: 'stopped', why: 'Kiroが途中で終了した（code=3）' })}
      place="backend"
      area={area()}
      onDone={onDone}
    />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/途中までの変更/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'ここまでの変更を検査' }));
    await expect(calls).toHaveBeenLastCalledWith('recheck', { id: 't1' });
    await userEvent.click(canvas.getByRole('button', { name: '続きから再開' }));
    await expect(calls).toHaveBeenLastCalledWith('resume', { id: 't1' });
  },
};

export const 始まる前に止まった: Story = {
  render: () => (
    <StoppedCard
      task={task({ state: 'stopped', why: '準備コマンドが失敗した', area: null })}
      place="backend"
      area={null}
      onDone={onDone}
    />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('まだ何も変更していません。')).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'ここまでの変更を検査' })).toBeNull();
  },
};

export const メインセッションの質問: Story = {
  render: () => (
    <MainQuestionCard
      project={project()}
      question={{ id: 'q1', text: '配送日は必須にしますか？', options: ['必須', '省略可'] }}
      onDone={onDone}
    />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('radio', { name: '省略可' }));
    await userEvent.click(canvas.getByRole('button', { name: '回答を送信' }));
    await expect(calls).toHaveBeenCalledWith('say', {
      project: 'j1',
      text: '質問「配送日は必須にしますか？」への回答: 省略可',
      question: 'q1',
    });
  },
};

export const メインセッションが止まった: Story = {
  render: () => (
    <MainStoppedCard
      project={project({ main: 'stopped', mainWhy: '利用の上限に達した（Credit limit reached）' })}
      onDone={onDone}
    />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: '続きから再開' }));
    await expect(calls).toHaveBeenCalledWith('resumeMain', { project: 'j1' });
  },
};

export const 依頼の終わり: Story = {
  render: () => (
    <FinishCard
      project={project()}
      finish={{ job: 'k1', text: 'APIと画面の両方に配送日を足しました。', at: ago(30) }}
      onDone={onDone}
    />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: '確認済みにする' }));
    await expect(calls).toHaveBeenCalledWith('keepGoing', { project: 'j1', job: 'k1' });
  },
};
