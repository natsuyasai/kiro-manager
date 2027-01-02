import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { NewProjectDialog, NewSessionDialog } from '../tree/Dialogs.tsx';
import { Home } from '../home/Home.tsx';
import { APP_PARTS } from './Groups.tsx';
import { ProjectSettings } from './Places.tsx';
import { SettingsPage } from './SettingsPage.tsx';
import {
  area,
  calls,
  deletion,
  look,
  plainArea,
  project,
  refuse,
  turn,
  view,
  withClient,
} from '../../../test/support/fixtures.tsx';

const onOpen = fn();
const onGone = fn();
const onMade = fn();
const onClose = fn();
const home = { project: project(), onOpen, onRequest: fn(), onNewProject: fn(), onAddPlace: fn() };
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
    onMade.mockClear();
    onClose.mockClear();
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const ホーム: Story = {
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
      {...home}
    />
  ),
  play: async ({ canvas }) => {
    const turns = within(canvas.getByRole('region', { name: '確認が必要なもの' }));
    await expect(turns.getAllByRole('button')).toHaveLength(2);
    await userEvent.click(turns.getByRole('button', { name: /調べもの/ }));
    await expect(onOpen).toHaveBeenCalledWith('j2', 't1', true, 'a1');
  },
};

export const 新しいプロジェクト: Story = {
  render: () => (
    <NewProjectDialog view={view({ projects: two })} onMade={onMade} onClose={onClose} />
  ),
  decorators: [withClient({ answers: { newProject: () => ({ id: 'j3' }) } })],
  play: async ({ canvas }) => {
    const name = canvas.getByLabelText('表示名');
    const folder = canvas.getByLabelText('フォルダ名');
    const make = canvas.getByRole('button', { name: 'プロジェクトを作成' });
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
    await expect(folder).toHaveAccessibleDescription(/「\/」はフォルダ名に使えません/);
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
    await waitFor(() => expect(onMade).toHaveBeenCalledWith('j3'));
  },
};

export const ワークスペースを追加: Story = {
  render: () => (
    <ProjectSettings view={view()} project={project()} onGone={onGone} onMade={onMade} />
  ),
  decorators: [
    withClient({
      answers: {
        look: ({ dir }) =>
          dir === 'C:\\' ? refuse('ドライブの直下は使えません。', 'dir') : look(),
        addPlace: () => ({ id: 'l3' }),
        nearby: () => ({ items: [] }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('tab', { name: 'ワークスペースとモデル' }));
    await userEvent.click(canvas.getByRole('button', { name: 'ワークスペースを追加' }));
    const dir = canvas.getByLabelText(/フォルダのパス/);
    await userEvent.type(dir, 'C:\\');
    await userEvent.click(canvas.getByRole('button', { name: 'フォルダを確認' }));
    await waitFor(() => expect(dir).toHaveAccessibleDescription('ドライブの直下は使えません。'));
    await userEvent.type(dir, 'work\\frontend');
    await userEvent.click(canvas.getByRole('button', { name: 'フォルダを確認' }));
    // 調べた結果を見てからでないと、許可できない
    await userEvent.click(
      await canvas.findByRole('button', { name: 'このフォルダの使用を許可して追加' }),
    );
    await expect(calls).toHaveBeenLastCalledWith(
      'addPlace',
      expect.objectContaining({ dir: 'C:\\work\\frontend', name: 'frontend', test: 'npm test' }),
    );
    // 続けて次のフォルダを追加できるよう、窓は開いたまま欄を空に戻す
    await waitFor(() => expect(canvas.getByLabelText(/フォルダのパス/)).toHaveValue(''));
    await userEvent.click(canvas.getByRole('button', { name: '閉じる' }));
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull());
  },
};

export const ワークスペースの設定を編集: Story = {
  render: () => (
    <ProjectSettings view={view()} project={project()} onGone={onGone} onMade={onMade} />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('tab', { name: 'ワークスペースとモデル' }));
    await userEvent.click(canvas.getByRole('button', { name: 'backendの設定を編集' }));
    const prepare = canvas.getByLabelText('準備コマンド（任意）');
    await userEvent.clear(prepare);
    await userEvent.click(canvas.getByRole('button', { name: '保存' }));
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

export const 作業用コピーの削除: Story = {
  render: () => (
    <ProjectSettings view={view()} project={project()} onGone={onGone} onMade={onMade} />
  ),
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
    await userEvent.click(canvas.getByRole('tab', { name: '名前とデータ' }));
    await userEvent.click(canvas.getByRole('button', { name: /^backendの作業用コピー/ }));
    const dialog = within(
      await canvas.findByRole('dialog', { name: '作業用コピーを削除しますか？' }),
    );
    // 消えるものを、消す前に見せる
    await expect(dialog.getByText('node_modules/')).toBeVisible();
    await expect(dialog.getByText(/コミットは残ります/)).toBeVisible();
    await expect(calls).toHaveBeenCalledExactlyOnceWith('cleanup', { id: 'f1', sure: false });
    await userEvent.click(dialog.getByRole('button', { name: '作業用コピーを削除' }));
    await expect(calls).toHaveBeenLastCalledWith('cleanup', { id: 'f1', sure: true });
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull());
  },
};

export const コミットしていない変更があれば削除できない: Story = {
  render: () => (
    <ProjectSettings view={view()} project={project()} onGone={onGone} onMade={onMade} />
  ),
  decorators: [
    withClient({
      answers: {
        cleanup: () => ({ preview: { ...preview, dirty: ['大事なメモ.txt'], ignored: [] } }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('tab', { name: '名前とデータ' }));
    await userEvent.click(canvas.getByRole('button', { name: /^backendの作業用コピー/ }));
    const dialog = within(await canvas.findByRole('dialog'));
    await expect(dialog.getByText('大事なメモ.txt')).toBeVisible();
    await expect(dialog.getAllByRole('button').map((b) => b.textContent)).toEqual(['閉じる']);
  },
};

export const バックアップの削除: Story = {
  render: () => (
    <ProjectSettings
      view={view({ areas: [plainArea(), area({ gone: true })] })}
      project={project()}
      onGone={onGone}
      onMade={onMade}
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
    await userEvent.click(canvas.getByRole('tab', { name: '名前とデータ' }));
    await userEvent.click(canvas.getByRole('button', { name: /^打ち合わせメモのバックアップ/ }));
    await waitFor(() => expect(canvas.getByText(/元に戻せなくなります/)).toBeVisible());
    // Escを押した時にブラウザーが出す知らせ
    canvas.getByRole('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull());
    await expect(calls).toHaveBeenCalledOnce();
  },
};

export const 名前の変更とプロジェクトの削除: Story = {
  render: () => (
    <ProjectSettings
      view={view({ projects: two })}
      project={project()}
      onGone={onGone}
      onMade={onMade}
    />
  ),
  decorators: [
    withClient({
      answers: {
        deleteProject: ({ sure }) => ({
          preview: sure ? null : deletion(),
          changed: false,
          left: [],
        }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('tab', { name: '名前とデータ' }));
    const name = canvas.getByRole('textbox', { name: '表示名' });
    const folder = canvas.getByRole('textbox', { name: 'フォルダ名' });
    await userEvent.clear(name);
    await userEvent.type(name, '店のサイト');
    await userEvent.click(canvas.getByRole('button', { name: '表示名を変更' }));
    await expect(calls).toHaveBeenLastCalledWith('renameProject', { id: 'j1', name: '店のサイト' });
    await expect(folder).toHaveValue('ec-site');
    await userEvent.clear(folder);
    await userEvent.type(folder, 'CON');
    await expect(folder).toHaveAccessibleDescription(/予約名/);
    await userEvent.clear(folder);
    await userEvent.type(folder, 'shop');
    await userEvent.click(canvas.getByRole('button', { name: 'フォルダ名を変更' }));
    await expect(calls).toHaveBeenLastCalledWith('moveProject', { id: 'j1', folder: 'shop' });
    await userEvent.click(canvas.getByRole('button', { name: 'プロジェクトを削除' }));
    const dialog = within(await canvas.findByRole('dialog'));
    await expect(await dialog.findByText(/元に戻せません/)).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'プロジェクトを削除' }));
    await waitFor(() => expect(onGone).toHaveBeenCalled());
  },
};

export const 許可の履歴: Story = {
  render: () => {
    const base = { project: 'j1', actor: 't1', files: [], at: new Date().toISOString() };
    const perms = [
      { ...base, id: 'p1', what: 'npm test', yes: true, by: 'あなた' },
      { ...base, id: 'p3', what: 'git add -A', yes: true, by: '自動承認', label: 'backend' },
      {
        ...base,
        id: 'p2',
        what: 'git push',
        yes: false,
        by: 'プッシュは、今の設定では常に拒否します',
      },
    ];
    return (
      <ProjectSettings
        view={view({ perms, areas: [] })}
        project={project()}
        onGone={onGone}
        onMade={onMade}
      />
    );
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('tab', { name: '許可のルール' }));
    const rows = within(canvas.getByRole('region', { name: '許可の履歴' })).getAllByRole(
      'listitem',
    );
    // 新しいものが上
    await expect(rows[0]).toHaveTextContent('拒否');
    await expect(rows[2]).toHaveTextContent('npm test');
    await userEvent.click(canvas.getByRole('checkbox', { name: /自動承認で決めたものだけ/ }));
    const auto = within(canvas.getByRole('region', { name: '許可の履歴' })).getAllByRole(
      'listitem',
    );
    await expect(auto).toHaveLength(1);
    await expect(auto[0]).toHaveTextContent('自動承認 / backend');
  },
};

export const アプリ設定: Story = {
  render: () => <SettingsPage view={view()} />,
  decorators: [
    withClient({
      answers: {
        setSettings: ({ wtRoot }) =>
          wtRoot === 'kw' ? refuse('C:\\ から始まるパスを入力してください。', 'wtRoot') : {},
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('radio', { name: /^Ctrl\+Enterで送信/ }));
    await expect(calls).toHaveBeenLastCalledWith('setSettings', { sendKey: 'ctrl-enter' });
    await userEvent.click(canvas.getByRole('tab', { name: 'ツールとモデル' }));
    await userEvent.click(canvas.getByRole('radio', { name: '3つ' }));
    await expect(calls).toHaveBeenLastCalledWith('setSettings', { max: 3 });
    await userEvent.click(canvas.getByRole('tab', { name: APP_PARTS.data }));
    const wt = canvas.getByLabelText('作業用コピーの保存先');
    await userEvent.clear(wt);
    await userEvent.type(wt, 'kw');
    const save = canvas.getByRole('button', { name: '作業用コピーの保存先を変更' });
    await userEvent.click(save);
    await waitFor(() => expect(wt).toHaveAttribute('aria-invalid', 'true'));
    await userEvent.clear(wt);
    await userEvent.type(wt, 'D:\\kw');
    await userEvent.click(save);
    await expect(await canvas.findByText('変更しました。')).toBeVisible();
    await expect(calls).toHaveBeenLastCalledWith('setSettings', { wtRoot: 'D:\\kw' });
  },
};

export const 初めて使う時の案内: Story = {
  render: () => (
    <Home view={view({ projects: [project({ started: false })], msgs: [] })} {...home} />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('heading', { name: '始め方' })).toBeVisible();
    // 青いボタンは、次に押す1つだけ
    await userEvent.click(canvas.getByRole('button', { name: '依頼を入力する' }));
    await expect(home.onRequest).toHaveBeenCalled();
    // 進んだ所までが分かり、別のプロジェクトも作れる
    await expect(canvas.getByText(/「ECサイト」を作成しました/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'ワークスペースを追加' }));
    await expect(home.onAddPlace).toHaveBeenCalledWith('j1');
    await userEvent.click(canvas.getByRole('button', { name: '新しいプロジェクト' }));
    await expect(home.onNewProject).toHaveBeenCalled();
  },
};

export const 展開したフォルダの中にある時の注意: Story = {
  render: () => <Home view={view({ riskyDir: 'C:\\tools\\kiro-manager\\projects' })} {...home} />,
  play: async ({ canvas }) => {
    const care = canvas.getByText(/削除すると、プロジェクトも失われます/);
    await expect(care).toHaveTextContent('C:\\tools\\kiro-manager\\projects');
    await expect(canvas.getByText(/^ありません。作業が確認を待つと/)).toBeVisible();
  },
};

const KEPT = {
  asked: 'C:\\work\\shop\\中',
  why: 'ワークスペース「資料」のフォルダの中です。別のフォルダを指定してください。',
};

export const 起動の時に指定した既定のフォルダを使わなかった時の注意: Story = {
  render: () => <Home view={view({ rootKept: KEPT })} {...home} />,
  play: async ({ canvas }) => {
    const care = canvas.getByText(/既定のフォルダにしませんでした/);
    await expect(care).toHaveTextContent(KEPT.asked);
    await expect(care).toHaveTextContent(KEPT.why);
    await expect(care).toHaveTextContent(`前のまま（${view().settings.root}）`);
  },
};

const session = (
  <NewSessionDialog view={view()} project={project()} onMade={onMade} onClose={onClose} />
);

export const 新しいセッション: Story = {
  render: () => session,
  decorators: [withClient({ answers: { newSession: () => ({ id: 't7' }) } })],
  play: async ({ canvas }) => {
    const start = canvas.getByRole('button', { name: 'セッションを開始' });
    await expect(start).toBeDisabled();
    await expect(canvas.getByRole('radio', { name: /backend/ })).toBeChecked();
    await expect(canvas.getByText(/元のフォルダは変わりません/)).toBeVisible();
    await userEvent.click(canvas.getByRole('radio', { name: /打ち合わせメモ/ }));
    await expect(canvas.getByText(/ファイルを直接変更します/)).toBeVisible();
    await userEvent.click(canvas.getByRole('radio', { name: /調査だけ/ }));
    const goal = canvas.getByLabelText('作業の内容');
    // この窓では、設定にかかわらずEnterは改行、Ctrl+Enterで開始
    await userEvent.type(goal, 'メモを読む{Enter}要点を挙げる');
    await expect(goal).toHaveValue('メモを読む\n要点を挙げる');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect(calls).toHaveBeenCalledExactlyOnceWith('newSession', {
      project: 'j1',
      place: 'l2',
      folder: null,
      kind: 'research',
      goal: 'メモを読む\n要点を挙げる',
      done: '',
    });
    await waitFor(() => expect(onMade).toHaveBeenCalledWith('t7'));
  },
};

export const 新しいフォルダでセッションを始める: Story = {
  render: () => session,
  decorators: [withClient({ answers: { look: () => look(), newSession: () => ({ id: 't7' }) } })],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('radio', { name: /別のフォルダを使う/ }));
    await userEvent.type(canvas.getByLabelText('作業の内容'), '画面を直す');
    const start = canvas.getByRole('button', { name: 'このフォルダの使用を許可して開始' });
    // フォルダを調べて注意を見るまでは、許可できない
    await expect(start).toBeDisabled();
    await userEvent.type(canvas.getByLabelText(/フォルダのパス/), 'C:\\work\\frontend');
    await userEvent.click(canvas.getByRole('button', { name: 'フォルダを確認' }));
    await expect(await canvas.findByText(/コミットしていない変更が3件/)).toBeVisible();
    await userEvent.click(start);
    await expect(calls).toHaveBeenLastCalledWith(
      'newSession',
      expect.objectContaining({
        place: null,
        folder: {
          dir: 'C:\\work\\frontend',
          name: 'frontend',
          base: 'main',
          about: '',
          prepare: 'npm ci',
          test: 'npm test',
        },
      }),
    );
  },
};

export const 入力した文が消える時だけ確かめる: Story = {
  render: () => session,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'キャンセル' }));
    await expect(onClose).toHaveBeenCalledOnce();
    const goal = canvas.getByLabelText('作業の内容');
    await userEvent.type(goal, '書きかけ');
    canvas.getByRole('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    await expect(await canvas.findByText(/入力した内容は失われます/)).toBeVisible();
    await expect(onClose).toHaveBeenCalledOnce();
    await userEvent.click(canvas.getByRole('button', { name: '入力に戻る' }));
    await expect(goal).toHaveValue('書きかけ');
    await userEvent.click(canvas.getByRole('button', { name: 'キャンセル' }));
    await userEvent.click(canvas.getByRole('button', { name: '破棄して閉じる' }));
    await expect(onClose).toHaveBeenCalledTimes(2);
  },
};
