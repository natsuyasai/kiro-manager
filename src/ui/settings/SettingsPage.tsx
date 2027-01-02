import { useState } from 'react';
import type { ReactNode } from 'react';
import { KEY_HINT } from '../../shared/keys.ts';
import { MAX_AT_ONCE } from '../../shared/plan.ts';
import { standardFor } from '../../shared/models.ts';
import { hooksOn, TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { Ops, SendKey, Theme, View } from '../../shared/types.ts';
import { AppToolSection } from './AppTool.tsx';
import { GuideSection } from './Guides.tsx';
import { APP_PARTS, Groups, PROJECT_PARTS } from './Groups.tsx';
import { RuleSection } from './Rules.tsx';
import { InstallSection, NotifySection } from './Desktop.tsx';
import { useAction } from '../common/client.ts';
import { onWindows } from '../common/host.ts';
import type { Action } from '../common/client.ts';
import { StandardSection } from '../common/Models.tsx';
import { appTool } from '../common/tool.tsx';
import { FolderField } from '../common/FolderField.tsx';
import {
  Alert,
  Button,
  Care,
  Checkbox,
  ConfirmDialog,
  Fold,
  megabytes,
  PathText,
} from '../common/parts.tsx';

const RULES: readonly [string, string][] = [
  [
    'ワークフロー',
    '開始する時に選んだ作業だけで使います。計画を承認するまで始まりません。段の中の操作も、同じルールで確認します。',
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
    'フォルダの中を読むだけと分かるコマンドと、許可のルールに合うもののほかは、毎回確認し、回答するまで待ちます。許可したコマンドがワークスペースの外で行う操作は、防げません。',
  ],
  [
    '自動承認',
    `プロジェクトごとにオンにできます。どこまで確認せずに進めるかは、「プロジェクト設定」の「${PROJECT_PARTS.trust}」で、操作の種類ごとに決めます。初めは、知っているコマンドを、ワークスペースの中だけで使う時に限ります。`,
  ],
  [
    '許可のルール',
    '許可、確認、拒否を、自分で決められます。ルールがあっても、つないだコマンドの一部だけが合う時と、内容を読み取れない時は確認します。',
  ],
  [
    'プッシュとマージ',
    `このアプリは行いません。セッションからのプッシュは、初めは拒否します。自動承認がオフの時も拒否します。「プロジェクト設定」の「${PROJECT_PARTS.trust}」にある「1つずつ決める」で、プロジェクトごとに変えられます。`,
  ],
];

const SHORTCUTS: readonly [string, string][] = [
  ['Ctrl+K', '検索を開く'],
  ['Ctrl+B', '左のプロジェクト一覧を閉じる、開く'],
  ['F6', '確認が必要な、いちばん古いカードへ移る'],
  ['Shift+F6', '右の「依頼と作業」の一覧へ移る'],
  ['↑ ↓', '左のツリー、会話の発言、右の一覧で、前後へ移る'],
  ['Esc', '窓やメニューを閉じる。入力欄では、返信をキャンセル'],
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
  return (
    <>
      <section className="stack" aria-label="画面と入力">
        <h2>画面と入力</h2>
        <Pick
          legend="テーマ"
          name="theme"
          items={themes()}
          now={s.theme}
          line
          hint={`初めは「${themes().find(([t]) => t === 'system')?.[1] ?? ''}」です。`}
          onPick={(theme) => void action.run('setTheme', { theme })}
        />
        <Pick
          legend="メッセージの送信キー"
          name="sendKey"
          items={KEYS.map((k) => [k, KEY_HINT[k]] as const)}
          now={s.sendKey}
          hint={`初めは「${KEY_HINT.enter}」です。日本語の変換を確定するEnterでは、どちらの設定でも送信しません。`}
          onPick={(sendKey) => void action.run('setSettings', { sendKey })}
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
    </>
  );
}

/** ツールの機能を使うか。名前、何が起きるか、初めの値を、どれも同じ並びで出す */
function Ability({
  name,
  checked,
  about = '',
  first,
  busy,
  label,
  children,
  onChange,
}: {
  name: string;
  checked: boolean;
  /** その機能が何かを、ひとことで。名前だけでは分からないものに付ける */
  about?: string;
  /** 初めの値 */
  first: boolean;
  busy: boolean;
  label: string;
  children: ReactNode;
  onChange: (on: boolean) => void;
}): ReactNode {
  return (
    <section className="box stack" aria-label={name}>
      <h3>{name}</h3>
      <Checkbox checked={checked} disabled={busy} onChange={onChange}>
        {label}
      </Checkbox>
      <p className="mut">
        {about}初めは{first ? 'オン' : 'オフ'}です。{children}
      </p>
    </section>
  );
}

/** 同時に実行する作業の数。保存できなかった時は、この欄のすぐ下に出す */
function AtOnce({ now }: { now: number }): ReactNode {
  const action = useAction();
  return (
    <section className="stack" aria-label="同時に実行する作業">
      <h2>同時に実行する作業</h2>
      <Pick
        legend="同時に実行する作業の数（全プロジェクトの合計）"
        name="max"
        items={COUNTS.map((n) => [n, `${n}つ`] as const)}
        now={now}
        line
        hint="初めは2つです。変更は、次に開始する作業から効きます。実行中の作業は停止しません。増やすと、並んで進む分だけ利用量が速く増え、PCの動作も重くなります。"
        onPick={(max) => void action.run('setSettings', { max })}
      />
      <Alert>{action.error}</Alert>
    </section>
  );
}

/** 選んだツールと、その動かし方。どれも、次の応答から効く */
function ToolPart({ view, action }: { view: View; action: Action }): ReactNode {
  const s = view.settings;
  const id = appTool(view);
  const { name, can, folder } = TOOLS[id];
  const set = (change: Ops['setSettings']): void => void action.run('setSettings', change);
  /** Claude Codeのhooksをオンにする前に、確かめている */
  const [asking, setAsking] = useState(false);
  const turnOn = async (): Promise<void> => {
    if ((await action.run('setSettings', { claudeHooks: true })) !== null) setAsking(false);
  };
  /** hooksが何かを、初めに書く */
  const hooksAre = `hooksは、決まった時（操作の前後など）に、${name}が自動で実行するコマンドの設定です。`;
  return (
    <>
      <AppToolSection view={view} />
      {/* 既定は、ツールごとに持つ。今使うツールの分だけを出す */}
      <StandardSection
        key={id}
        tool={id}
        pick={standardFor(id, s)}
        models={view.models[id] ?? null}
      />
      <AtOnce now={s.max} />
      <section className="stack" aria-label={`${name}の機能`}>
        <h2>{name}の機能</h2>
        <p className="mut">
          変更は、次の応答から効きます。その時、メインセッションと作業は、記録を引き継いだ新しいセッションで進みます。
          {can.backs ? '裏で動いているコマンドは止まります。' : ''}
        </p>
        {id === 'claude' ? (
          <Ability
            name={`${name}のhooks`}
            checked={hooksOn(id, s)}
            about={hooksAre}
            first={false}
            busy={action.busy}
            label={`${name}のhooksを使う`}
            onChange={(on) => {
              // 確認が減るほうに変える時だけ、何が起きるかを確かめる
              if (on) setAsking(true);
              else set({ claudeHooks: false });
            }}
          >
            オンにすると、フォルダの {folder}{' '}
            の設定、ユーザー全体の設定、プラグインのhooksが、確認なしで実行されます。
          </Ability>
        ) : (
          <Ability
            name={`${name}のhooks`}
            checked={hooksOn(id, s)}
            about={hooksAre}
            first
            busy={action.busy}
            label={`${name}のhooksを使う`}
            onChange={(hooks) => set({ hooks })}
          >
            オンの間は、フォルダの {folder}{' '}
            の設定と、ユーザー全体のhooksが、確認なしで実行されます。
          </Ability>
        )}
        {id === 'claude' ? (
          <Care>
            <ClaudeHooksNote />
          </Care>
        ) : null}
        {can.backs ? (
          <Ability
            name="時間のかかるコマンド"
            checked={s.backs}
            first={false}
            busy={action.busy}
            label={`${name}の判断で、裏で続けてよい`}
            onChange={(backs) => set({ backs })}
          >
            開発用サーバーなどを動かしたまま、先へ進めます。実行の許可は、今までどおり確認します。オフの間は、「裏で続ける」を押したコマンドだけが裏に回ります。
          </Ability>
        ) : null}
        {can.code ? (
          <Ability
            name="コードの索引"
            checked={s.code}
            first={false}
            busy={action.busy}
            label="コードの索引を使う"
            onChange={(code) => set({ code })}
          >
            関数や型の名前から、定義や使われている所を探せるようになります。ワークスペースの中を探す操作は、確認なしで実行されます。
          </Ability>
        ) : null}
        {asking ? null : <Alert>{action.error}</Alert>}
        {asking ? (
          <ConfirmDialog
            title={`${name}のhooksを使いますか？`}
            action="hooksを使う"
            busy={action.busy}
            onClose={() => setAsking(false)}
            onYes={() => void turnOn()}
          >
            <p>
              オンにすると、フォルダの {folder}{' '}
              の設定、ユーザー全体の設定、プラグインのhooksが、確認なしで実行されます。どのプロジェクトのフォルダのhooksも動きます。
            </p>
            <Care>
              <ClaudeHooksNote />
            </Care>
            <Alert>{action.error}</Alert>
          </ConfirmDialog>
        ) : null}
      </section>
    </>
  );
}

/** フォルダと記録の場所 */
function DataPart({ view }: { view: View }): ReactNode {
  const s = view.settings;
  const tool = TOOLS[appTool(view)];
  return (
    <>
      <section className="stack" aria-label="フォルダ">
        <h2>フォルダ</h2>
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
              ? 'Gitの作業用コピーを、この中に作成します。今ある作業用コピーは移動しません。パスが長いと失敗することがあるため、短いパスをお勧めします。'
              : 'Gitの作業用コピーを、この中に作成します。今ある作業用コピーは移動しません。'
          }
        />
      </section>
      <section className="stack" aria-label="変更前のバックアップ">
        <h2>変更前のバックアップ</h2>
        <p>
          全プロジェクトの合計で、今は{megabytes(view.kept)}
          です。Gitのないフォルダの変更を元に戻すために残しています。「プロジェクト設定」の「
          {PROJECT_PARTS.data}」から、プロジェクトごとに削除できます。
        </p>
      </section>
      <section className="stack" aria-label={`${tool.name}とのやり取りの記録`}>
        <h2>{tool.name}とのやり取りの記録</h2>
        <p>
          止まった原因を調べるために、やり取りの種類、順番、時刻、大きさだけを、1日1つのファイルに残します。文の中身、コマンド、パス、名前は残しません。7日分を超えると、古いものから消します。
        </p>
        <PathText>{view.logDir}</PathText>
      </section>
    </>
  );
}

/** Claude Codeのhooksをオンにすると、何が起きるか。初めはオフ。欄と、オンにする前の窓に、同じ文を出す */
function ClaudeHooksNote(): ReactNode {
  return (
    <>
      hooksは、このアプリの確認を通らずにコマンドを動かせます。このアプリが許可した操作を、別の内容に変えて実行することもできます。変えられた時は、実行の後で、会話と許可の履歴に出します。止めることはできません。このアプリが拒否した操作は、hooksが許可しても動きません。プラグインのhooksだけを外すことはできません。
    </>
  );
}

/** 任せ方、自動承認、範囲、ルールが、どう組み合わさるか。アプリ設定とプロジェクト設定の両方に、同じものを出す */
export function AskingGuide({ tool }: { tool: ToolId }): ReactNode {
  const { can } = TOOLS[tool];
  return (
    <Fold title="確認と許可の進め方">
      <section aria-label="確認と許可の進め方">
        <dl>
          {RULES.filter(([name]) => can.flows || name !== 'ワークフロー').map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </Fold>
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
  const look = useAction();
  const run = useAction();
  /** 開いているプロジェクト。送信する全文の例と、書き換えの相談に使う */
  const opened = view.projects.find((p) => p.id === project);
  return (
    <div className="page">
      <h1>アプリ設定</h1>
      <Groups
        page="app"
        lead="どのプロジェクトにも効く設定です。"
        groups={[
          [APP_PARTS.general, <General key="general" view={view} action={look} />],
          [APP_PARTS.tool, <ToolPart key="tool" view={view} action={run} />],
          [
            APP_PARTS.rules,
            <>
              <RuleSection view={view} project={null} tryIn={project} />
              <AskingGuide tool={appTool(view)} />
            </>,
          ],
          [
            APP_PARTS.guides,
            <GuideSection
              key="guides"
              project={project}
              name={opened?.name}
              talk={opened?.fixedTalk}
            />,
          ],
          [
            APP_PARTS.desktop,
            <>
              <NotifySection />
              <InstallSection temporary={view.temporary} />
            </>,
          ],
          [APP_PARTS.data, <DataPart key="data" view={view} />],
        ]}
      />
    </div>
  );
}
