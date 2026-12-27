import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Home } from '../Home.tsx';
import { ProjectSettings } from '../Places.tsx';
import { SettingsPage } from '../SettingsPage.tsx';
import {
  area,
  calls,
  look,
  plainArea,
  project,
  refuse,
  turn,
  view,
  withClient,
} from './fixtures.tsx';

const onOpen = fn();
const onGone = fn();
const two = [
  project(),
  project({ id: 'j2', name: '調べもの', live: 1, dir: 'C:\\tools\\projects\\調べもの' }),
];

const meta = {
  title: '画面/一覧と設定',
  decorators: [withClient()],
  beforeEach: () => {
    onOpen.mockClear();
    onGone.mockClear();
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const すべてのプロジェクト: Story = {
  render: () => (
    <Home
      view={view({
        projects: two,
        turns: [
          turn(),
          turn({
            id: 'a1',
            project: 'j2',
            projectName: '調べもの',
            label: '許可待ち',
            title: 'メモ: npm test',
          }),
        ],
      })}
      onOpen={onOpen}
    />
  ),
  play: async ({ canvas }) => {
    const turns = within(canvas.getByRole('region', { name: 'あなたの番' }));
    await expect(turns.getAllByRole('button')).toHaveLength(2);
    await userEvent.click(turns.getByRole('button', { name: /調べもの/ }));
    await expect(onOpen).toHaveBeenCalledWith('j2', 't1');
  },
};

export const プロジェクトを作る: Story = {
  render: () => <Home view={view({ projects: two })} onOpen={onOpen} />,
  decorators: [withClient({ answers: { newProject: () => ({ id: 'j3' }) } })],
  play: async ({ canvas }) => {
    const name = canvas.getByLabelText('表示名');
    const folder = canvas.getByLabelText('フォルダ名');
    const make = canvas.getByRole('button', { name: '作って開く' });
    await expect(make).toBeDisabled();
    // 表示名には使えても、フォルダに使えない文字は、案の中で置き換わる
    await userEvent.type(name, 'A社: 注文/在庫');
    await expect(folder).toHaveValue('A社- 注文-在庫');
    await expect(make).toBeEnabled();
    await userEvent.clear(name);
    await userEvent.type(name, 'ecサイト');
    await expect(name).toHaveAccessibleDescription(/同じ名前/);
    await userEvent.clear(name);
    await userEvent.type(name, '在庫');
    await expect(folder).toHaveValue('在庫');
    await userEvent.clear(folder);
    await expect(make).toBeDisabled();
    await userEvent.type(folder, 'a/b');
    await expect(folder).toHaveAccessibleDescription(/「\/」は、フォルダの名前に使えません/);
    await expect(make).toBeDisabled();
    await userEvent.clear(folder);
    await userEvent.type(folder, 'zaiko');
    // 自分で決めたフォルダ名は、表示名を直しても変わらない
    await userEvent.type(name, 'の管理');
    await expect(folder).toHaveValue('zaiko');
    await userEvent.click(make);
    await expect(calls).toHaveBeenCalledExactlyOnceWith('newProject', {
      name: '在庫の管理',
      folder: 'zaiko',
    });
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('j3', null));
  },
};

export const 場所を足す: Story = {
  render: () => <ProjectSettings view={view()} project={project()} onGone={onGone} />,
  decorators: [
    withClient({
      answers: {
        look: ({ dir }) =>
          dir === 'C:\\' ? refuse('ドライブの直下は使えません。', 'dir') : look(),
        addPlace: () => ({ id: 'l3' }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: '場所を足す' }));
    const dir = canvas.getByLabelText(/フォルダの場所/);
    await userEvent.type(dir, 'C:\\');
    await userEvent.click(canvas.getByRole('button', { name: '調べる' }));
    await waitFor(() => expect(dir).toHaveAccessibleDescription('ドライブの直下は使えません。'));
    await userEvent.type(dir, 'work\\frontend');
    await userEvent.click(canvas.getByRole('button', { name: '調べる' }));
    // 調べた結果を見てからでないと、許可できない
    await userEvent.click(await canvas.findByRole('button', { name: 'この場所を許可する' }));
    await expect(calls).toHaveBeenLastCalledWith(
      'addPlace',
      expect.objectContaining({ dir: 'C:\\work\\frontend', name: 'frontend', test: 'npm test' }),
    );
    await waitFor(() => expect(canvas.queryByLabelText(/フォルダの場所/)).toBeNull());
  },
};

export const 場所の設定を直す: Story = {
  render: () => <ProjectSettings view={view()} project={project()} onGone={onGone} />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'backendの設定を直す' }));
    const prepare = canvas.getByLabelText('準備のコマンド');
    await userEvent.clear(prepare);
    await userEvent.click(canvas.getByRole('button', { name: '保存する' }));
    await expect(calls).toHaveBeenCalledWith(
      'savePlace',
      expect.objectContaining({ id: 'l1', prepare: '' }),
    );
  },
};

const preview = {
  mode: 'worktree',
  dir: 'C:\\Users\\me\\kw\\f1',
  branch: 'kiro/f1',
  bytes: 0,
} as const;

export const 片付け: Story = {
  render: () => <ProjectSettings view={view()} project={project()} onGone={onGone} />,
  decorators: [
    withClient({
      answers: {
        cleanup: ({ sure }) => ({
          preview: sure ? null : { ...preview, dirty: [], ignored: ['node_modules/'] },
        }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'backendを片付ける' }));
    const dialog = within(
      await canvas.findByRole('dialog', { name: '作業用の写しを消しますか？' }),
    );
    // 消えるものを、消す前に見せる
    await expect(dialog.getByText('node_modules/')).toBeVisible();
    await expect(dialog.getByText(/コミットは残ります/)).toBeVisible();
    await expect(calls).toHaveBeenCalledExactlyOnceWith('cleanup', { id: 'f1', sure: false });
    await userEvent.click(dialog.getByRole('button', { name: '写しを消す' }));
    await expect(calls).toHaveBeenLastCalledWith('cleanup', { id: 'f1', sure: true });
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull());
  },
};

export const コミットしていない変更があれば消せない: Story = {
  render: () => <ProjectSettings view={view()} project={project()} onGone={onGone} />,
  decorators: [
    withClient({
      answers: {
        cleanup: () => ({ preview: { ...preview, dirty: ['大事なメモ.txt'], ignored: [] } }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'backendを片付ける' }));
    const dialog = within(await canvas.findByRole('dialog'));
    await expect(dialog.getByText('大事なメモ.txt')).toBeVisible();
    await expect(dialog.getAllByRole('button').map((b) => b.textContent)).toEqual(['閉じる']);
  },
};

export const 保管した中身を片付ける: Story = {
  render: () => (
    <ProjectSettings
      view={view({ areas: [plainArea(), area({ gone: true })] })}
      project={project()}
      onGone={onGone}
    />
  ),
  decorators: [
    withClient({
      answers: {
        cleanup: () => ({ preview: { ...preview, mode: 'plain', dirty: [], ignored: [] } }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: '打ち合わせメモを片付ける' }));
    await expect(await canvas.findByText(/元に戻せなくなります/)).toBeVisible();
    // Escを押した時にブラウザーが出す知らせ
    canvas.getByRole('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull());
    await expect(calls).toHaveBeenCalledOnce();
  },
};

export const 名前を変えて一覧から外す: Story = {
  render: () => (
    <ProjectSettings view={view({ projects: two })} project={project()} onGone={onGone} />
  ),
  play: async ({ canvas }) => {
    const name = canvas.getByRole('textbox', { name: '表示名' });
    const folder = canvas.getByRole('textbox', { name: 'フォルダ名' });
    await userEvent.clear(name);
    await userEvent.type(name, '店のサイト');
    await userEvent.click(canvas.getByRole('button', { name: '表示名を変える' }));
    await expect(calls).toHaveBeenLastCalledWith('renameProject', { id: 'j1', name: '店のサイト' });
    await expect(folder).toHaveValue('ECサイト');
    await userEvent.clear(folder);
    await userEvent.type(folder, 'CON');
    await expect(folder).toHaveAccessibleDescription(/特別に使う名前/);
    await userEvent.clear(folder);
    await userEvent.type(folder, 'shop');
    await userEvent.click(canvas.getByRole('button', { name: 'フォルダ名を変える' }));
    await expect(calls).toHaveBeenLastCalledWith('moveProject', { id: 'j1', folder: 'shop' });
    await userEvent.click(canvas.getByRole('button', { name: '一覧から外す' }));
    const dialog = within(await canvas.findByRole('dialog'));
    await expect(dialog.getByText(/フォルダも記録も消しません/)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: '一覧から外す' }));
    await waitFor(() => expect(onGone).toHaveBeenCalled());
  },
};

export const 許可の記録: Story = {
  render: () => {
    const base = { project: 'j1', actor: 't1', files: [], at: new Date().toISOString() };
    const perms = [
      { ...base, id: 'p1', what: 'npm test', yes: true, by: 'あなた' },
      {
        ...base,
        id: 'p2',
        what: 'git push',
        yes: false,
        by: 'プッシュは、この道具では許可しません',
      },
    ];
    return (
      <ProjectSettings view={view({ perms, areas: [] })} project={project()} onGone={onGone} />
    );
  },
  play: async ({ canvas }) => {
    const rows = within(canvas.getByRole('region', { name: '許可の記録' })).getAllByRole(
      'listitem',
    );
    // 新しいものが上
    await expect(rows[0]).toHaveTextContent('不許可');
    await expect(rows[1]).toHaveTextContent('npm test');
  },
};

export const 設定: Story = {
  render: () => <SettingsPage view={view()} />,
  decorators: [
    withClient({
      answers: {
        setSettings: ({ wtRoot }) =>
          wtRoot === 'kw' ? refuse('C:\\から始まる場所を書いてください。', 'wtRoot') : {},
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('radio', { name: '3つ' }));
    const wt = canvas.getByLabelText('作業用の写しの置き場所');
    await userEvent.clear(wt);
    await userEvent.type(wt, 'kw');
    const save = canvas.getByRole('button', { name: '保存する' });
    await userEvent.click(save);
    await waitFor(() => expect(wt).toHaveAttribute('aria-invalid', 'true'));
    await userEvent.clear(wt);
    await userEvent.type(wt, 'D:\\kw');
    await userEvent.click(save);
    await expect(await canvas.findByText(/保存しました/)).toBeVisible();
    await expect(calls).toHaveBeenLastCalledWith('setSettings', {
      max: 3,
      hooks: true,
      wtRoot: 'D:\\kw',
      root: 'C:\\tools\\kiro-manager\\projects',
    });
  },
};
