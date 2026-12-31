import { useState } from 'react';
import type { ReactNode } from 'react';
import { KEY_HINT } from '../../shared/keys.ts';
import { MAX_AT_ONCE } from '../../shared/plan.ts';
import { standardFor } from '../../shared/models.ts';
import { hooksOn, TOOLS } from '../../shared/tools.ts';
import type { Ops, SendKey, Theme, View } from '../../shared/types.ts';
import { AppToolSection } from './AppTool.tsx';
import { GuideSection } from './Guides.tsx';
import { Groups } from './Groups.tsx';
import { RuleSection } from './Rules.tsx';
import { InstallSection, NotifySection } from './Desktop.tsx';
import { useAction } from '../common/client.ts';
import { onWindows } from '../common/host.ts';
import type { Action } from '../common/client.ts';
import { StandardSection } from '../common/Models.tsx';
import { appTool } from '../common/tool.tsx';
import { FolderField } from '../common/FolderField.tsx';
import { Alert, Button, Checkbox, megabytes, PathText } from '../common/parts.tsx';

const RULES: readonly [string, string][] = [
  [
    'ワークフロー',
    '開始する時に選んだ作業だけで使います。計画を承認するまで始まりません。段の中の操作も、下の同じルールで確認します。',
  ],
  [
    '確認せずに許可',
    'ワークスペースの中と、プロジェクトのフォルダの、通常のファイルの編集です。Gitのないフォルダでは、元に戻せる編集だけを許可します。',
  ],
  [
    '計画',
    '承認した計画の中の、作業の開始、作業への回答、結果の確認は、メインセッションが進めます。計画にない作業、元に戻せない変更、初めて使うフォルダは、毎回確認します。',
  ],
  [
    'コマンド',
    '許可のルールに合うもののほかは、毎回確認し、回答するまで待ちます。許可したコマンドがワークスペースの外で行う操作は、防げません。',
  ],
  [
    '自動承認',
    'プロジェクトごとにオンにできます。どこまで確認せずに進めるかは、プロジェクト設定で、操作の種類ごとに決めます。初めは、知っているコマンドを、ワークスペースの中だけで使う時に限ります。',
  ],
  [
    '許可のルール',
    '許可、確認、拒否を、自分で決められます。ルールがあっても、つないだコマンドの一部だけが合う時と、内容を読み取れない時は確認します。',
  ],
  [
    'プッシュとマージ',
    'このアプリは行いません。セッションからのプッシュは、初めは拒否します。プロジェクト設定の「自動承認」の「1つずつ決める」で変えられます。',
  ],
];

const SHORTCUTS: readonly [string, string][] = [
  ['Ctrl+K', '検索を開く'],
  ['Ctrl+B', '左のプロジェクト一覧を閉じる、開く'],
  ['F6', '確認が必要な、いちばん古いカードへ移る'],
  ['Shift+F6', '右の「依頼と作業」の一覧へ移る'],
  ['↑ ↓', '左のツリー、会話の発言、右の一覧で、前後へ移る'],
  ['Esc', '窓やメニューを閉じる。入力欄では、返信先を取り消す'],
];
const KEYS: readonly SendKey[] = ['enter', 'ctrl-enter'];
const COUNTS = Array.from({ length: MAX_AT_ONCE }, (_, i) => i + 1);
const themes = (): readonly [Theme, string][] => [
  ['light', 'ライト'],
  ['dark', 'ダーク'],
  ['system', onWindows() ? 'Windowsに合わせる' : 'OSに合わせる'],
];

/** 1つを選ぶ欄。選ぶと、すぐに変わる */
function Pick<T extends string | number>({
  legend,
  name,
  items,
  now,
  hint,
  line = false,
  onPick,
}: {
  legend: string;
  name: string;
  items: readonly (readonly [T, string])[];
  now: T;
  hint?: string;
  /** 横に並べる */
  line?: boolean;
  onPick: (value: T) => void;
}): ReactNode {
  return (
    <fieldset className={line ? 'choices line' : 'choices'}>
      <legend>{legend}</legend>
      {items.map(([value, text]) => (
        <label key={value}>
          <input type="radio" name={name} checked={now === value} onChange={() => onPick(value)} />
          <span>{text}</span>
        </label>
      ))}
      {hint === undefined ? null : <p className="hint">{hint}</p>}
    </fieldset>
  );
}

/** フォルダの設定。一覧から選ぶとすぐに変わり、入力した時はボタンかEnterで変える */
function FolderSetting({
  label,
  field,
  now,
  hint,
}: {
  label: string;
  field: 'root' | 'wtRoot';
  now: string;
  hint: string;
}): ReactNode {
  const action = useAction();
  /** 入力している間だけ持つ。ほかの画面で変わったら、それに従う */
  const [typed, setTyped] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const value = typed ?? now;
  const save = async (dir: string): Promise<void> => {
    const ok =
      (await action.run('setSettings', field === 'root' ? { root: dir } : { wtRoot: dir })) !==
      null;
    setSaved(ok);
    if (ok) setTyped(null);
  };
  const type = (dir: string): void => {
    setSaved(false);
    setTyped(dir);
  };
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (value !== now) void save(value);
      }}
    >
      <FolderField
        label={label}
        pickLabel={`${label}を参照`}
        value={value}
        onChange={type}
        onPick={(dir) => {
          type(dir);
          void save(dir);
        }}
        hint={hint}
        error={action.errorOf(field)}
      />
      <Alert>{action.general([field])}</Alert>
      <div className="actions">
        {value === now ? null : (
          <Button type="submit" label={`${label}を変更`} disabled={action.busy}>
            変更
          </Button>
        )}
        <output>{saved ? '変更しました。' : ''}</output>
      </div>
    </form>
  );
}

function General({ view, action }: { view: View; action: Action }): ReactNode {
  const s = view.settings;
  const set = (change: Ops['setSettings']): void => void action.run('setSettings', change);
  return (
    <>
      <AppToolSection view={view} />
      <section className="stack" aria-label="全般">
        <Pick
          legend="テーマ"
          name="theme"
          items={themes()}
          now={s.theme}
          line
          onPick={(theme) => void action.run('setTheme', { theme })}
        />
        <Pick
          legend="メッセージの送信キー"
          name="sendKey"
          items={KEYS.map((k) => [k, KEY_HINT[k]] as const)}
          now={s.sendKey}
          hint="日本語の変換を確定するEnterでは、どちらの設定でも送信しません。"
          onPick={(sendKey) => set({ sendKey })}
        />
        <Pick
          legend="同時に実行する作業の数（全プロジェクトの合計）"
          name="max"
          items={COUNTS.map((n) => [n, `${n}つ`] as const)}
          now={s.max}
          line
          hint="増やすと、並んで進む分だけ利用量が速く増え、PCの動作も重くなります。"
          onPick={(max) => set({ max })}
        />
        <Alert>{action.error}</Alert>
      </section>
      <section className="stack" aria-label="キーボードでの操作">
        <h2>キーボードでの操作</h2>
        <dl className="keys">
          {SHORTCUTS.map(([key, does]) => (
            <div key={key}>
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
      </section>
      {/* 既定は、ツールごとに持つ。今使うツールの分だけを出す */}
      <StandardSection
        key={appTool(view)}
        tool={appTool(view)}
        pick={standardFor(appTool(view), s)}
        models={view.models[appTool(view)] ?? null}
      />
      <section className="stack" aria-label="保存先">
        <h2>保存先</h2>
        <FolderSetting
          label="既定のフォルダ"
          field="root"
          now={s.root}
          hint="フォルダを指定しない新しいプロジェクトを、この中に作成します。今あるプロジェクトは移動しません。"
        />
        <FolderSetting
          label="作業用コピーの保存先"
          field="wtRoot"
          now={s.wtRoot}
          hint={
            onWindows()
              ? 'Windowsではパスが長いと失敗することがあるため、短いパスをお勧めします。'
              : 'Gitの作業用コピーを、この中に作成します。'
          }
        />
      </section>
    </>
  );
}

/** Claude Codeのhooksをオンにすると、何が起きるか。初めはオフ */
function ClaudeHooksNote(): ReactNode {
  return (
    <>
      <p className="mut">
        初めはオフです。hooksは、このアプリの確認を通らずにコマンドを動かせます。このアプリが許可した操作を、別の内容に変えて実行することもできます。変えられた時は、実行の後で、会話と許可の履歴に出します。止めることはできません。
      </p>
      <p className="mut">
        このアプリが拒否した操作は、hooksが許可しても動きません。プラグインのhooksだけを外すことはできません。変更は、次の応答から効きます。その時、メインセッションと作業は、記録を引き継いだ新しいセッションで進みます。
      </p>
    </>
  );
}

export function SettingsPage({
  view,
  project = '',
}: {
  view: View;
  /** 送信する全文の例に使うプロジェクト */
  project?: string;
}): ReactNode {
  const action = useAction();
  const hooks = useAction();
  const id = appTool(view);
  const tool = TOOLS[id];
  const found = view.tools.find((t) => TOOLS[t.id] === tool)?.version;
  return (
    <div className="page">
      <h1>アプリ設定</h1>
      <Groups
        page="app"
        groups={[
          ['全般', <General key="general" view={view} action={action} />],
          [
            '許可とルール',
            <>
              <RuleSection view={view} project={null} tryIn={project} />
              <section className="stack" aria-label={`${tool.name}のhooks`}>
                <h2>{tool.name}のhooks</h2>
                <Checkbox
                  checked={hooksOn(id, view.settings)}
                  disabled={hooks.busy}
                  onChange={(on) =>
                    void hooks.run(
                      'setSettings',
                      id === 'claude' ? { claudeHooks: on } : { hooks: on },
                    )
                  }
                >
                  {tool.name}
                  {id === 'claude'
                    ? 'のhooksを使う（フォルダの .claude の設定、ユーザー全体の設定、プラグインのhooksが、確認なしで実行されます）'
                    : 'のhooksを使う（ワークスペースのhooksと、ユーザー全体のhooksが、確認なしで実行されます）'}
                </Checkbox>
                {id === 'claude' ? <ClaudeHooksNote /> : null}
                <Alert>{hooks.error}</Alert>
              </section>
              {tool.can.backs ? (
                <section className="stack" aria-label="時間のかかるコマンド">
                  <h2>時間のかかるコマンド</h2>
                  <Checkbox
                    checked={view.settings.backs}
                    disabled={hooks.busy}
                    onChange={(on) => void hooks.run('setSettings', { backs: on })}
                  >
                    {tool.name}
                    の判断で、裏で続けてよい（開発用サーバーなど。実行の許可は、今までどおり確認します）
                  </Checkbox>
                  <p className="hint">
                    オフの間は、「詳細」の「裏で続ける」を押したコマンドだけが裏に回ります。変更は、次に起動するセッションから効きます。
                  </p>
                </section>
              ) : null}
              {tool.can.code ? (
                <section className="stack" aria-label="コードの索引">
                  <h2>コードの索引</h2>
                  <Checkbox
                    checked={view.settings.code}
                    disabled={hooks.busy}
                    onChange={(on) => void hooks.run('setSettings', { code: on })}
                  >
                    コードの索引を使う（関数や型の名前から、定義や使われている所を探せるようになります）
                  </Checkbox>
                  <p className="hint">
                    ワークスペースの中を探す操作は、確認なしで実行されます。変更は、次に起動するセッションから効きます。
                  </p>
                </section>
              ) : null}
              <section className="stack" aria-label="確認と許可の進め方">
                <h2>確認と許可の進め方</h2>
                <dl>
                  {RULES.map(([name, text]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{text}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            </>,
          ],
          [
            'セッションへの指示',
            <GuideSection
              key="guides"
              project={project}
              talk={view.projects.find((p) => p.id === project)?.fixedTalk}
            />,
          ],
          [
            '通知とインストール',
            <>
              <NotifySection />
              <InstallSection temporary={view.temporary} />
            </>,
          ],
          [
            '記録と状態',
            <>
              <section className="stack" aria-label={`${tool.name}とのやり取りの記録`}>
                <h2>{tool.name}とのやり取りの記録</h2>
                <p>
                  止まった原因を調べるために、やり取りの種類、順番、時刻、大きさだけを、1日1つのファイルに残します。文の中身、コマンド、パス、名前は残しません。7日分を超えると、古いものから消します。
                </p>
                <PathText>{view.logDir}</PathText>
              </section>
              <section className="stack" aria-label="現在の状態">
                <h2>現在の状態</h2>
                <dl>
                  <dt>{tool.cli}</dt>
                  <dd>
                    {found ??
                      `見つかりません。${tool.name}をインストールして、このアプリを起動し直してください。`}
                  </dd>
                  <dt>実行中のセッション</dt>
                  <dd>{view.running}</dd>
                  <dt>変更前のバックアップ</dt>
                  <dd>{megabytes(view.kept)}（プロジェクト設定から削除できます）</dd>
                </dl>
              </section>
            </>,
          ],
        ]}
      />
    </div>
  );
}
