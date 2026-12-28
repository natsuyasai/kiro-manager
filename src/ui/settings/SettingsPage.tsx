import { useState } from 'react';
import type { ReactNode } from 'react';
import { KEY_HINT } from '../../shared/keys.ts';
import { MAX_AT_ONCE } from '../../shared/plan.ts';
import type { Ops, SendKey, View } from '../../shared/types.ts';
import { GuideSection } from './Guides.tsx';
import { PageIndex } from './PageIndex.tsx';
import { RuleSection } from './Rules.tsx';
import { InstallSection, NotifySection } from './Desktop.tsx';
import { useAction } from '../common/client.ts';
import { StandardSection } from '../common/Models.tsx';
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
    '承認した計画の中の、作業の開始、Kiroへの回答、結果の確認は、メインセッションが進めます。計画にない作業、元に戻せない変更、初めて使うフォルダは、毎回確認します。',
  ],
  [
    'コマンド',
    '許可のルールに合うもののほかは、毎回確認し、回答するまで待ちます。許可したコマンドがワークスペースの外で行う操作は、防げません。',
  ],
  [
    '自動承認',
    'プロジェクトごとにオンにできます。知っているコマンドを、ワークスペースの中だけで使う時に限り、確認せずに許可します。',
  ],
  [
    '許可のルール',
    '許可、確認、拒否を、自分で決められます。ルールがあっても、つないだコマンドの一部だけが合う時と、内容を読み取れない時は確認します。',
  ],
  ['プッシュとマージ', '行いません。Kiroがプッシュの確認を求めた時は、自動で拒否します。'],
];

const KEYS: readonly SendKey[] = ['enter', 'ctrl-enter'];
const COUNTS = Array.from({ length: MAX_AT_ONCE }, (_, i) => i + 1);

export function SettingsPage({
  view,
  project = '',
}: {
  view: View;
  /** Kiroに送信する全文の例に使うプロジェクト */
  project?: string;
}): ReactNode {
  const action = useAction();
  const s = view.settings;
  /** ここで変えた分だけ。残りは、ほかで変わればそれに従う */
  const [edit, setEdit] = useState<Partial<Ops['setSettings']>>({});
  const [saved, setSaved] = useState(false);
  const now = { max: s.max, hooks: s.hooks, wtRoot: s.wtRoot, root: s.root, sendKey: s.sendKey };
  const { max, hooks, wtRoot, root, sendKey } = { ...now, ...edit };
  const change = (next: Partial<Ops['setSettings']>): void => {
    setEdit((e) => ({ ...e, ...next }));
    setSaved(false);
  };
  const save = async (): Promise<void> => {
    const ok = (await action.run('setSettings', { max, hooks, wtRoot, root, sendKey })) !== null;
    setSaved(ok);
  };
  return (
    <div className="page">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h1>アプリ設定</h1>
        <PageIndex />
        <fieldset className="choices">
          <legend>メッセージの送信キー</legend>
          {KEYS.map((k) => (
            <label key={k}>
              <input
                type="radio"
                name="sendKey"
                checked={sendKey === k}
                onChange={() => change({ sendKey: k })}
              />
              <span>{KEY_HINT[k]}</span>
            </label>
          ))}
          <p className="hint">日本語の変換を確定するEnterでは、どちらの設定でも送信しません。</p>
        </fieldset>
        <fieldset className="choices line">
          <legend>同時に実行する作業の数（全プロジェクトの合計）</legend>
          {COUNTS.map((n) => (
            <label key={n}>
              <input
                type="radio"
                name="max"
                checked={max === n}
                onChange={() => change({ max: n })}
              />
              <span>{n}つ</span>
            </label>
          ))}
          <p className="hint">
            増やすと、並んで進む分だけKiroのクレジットが速く減り、PCの動作も重くなります。
          </p>
        </fieldset>
        <FolderField
          label="既定のフォルダ"
          pickLabel="既定のフォルダを参照"
          value={root}
          onChange={(dir) => change({ root: dir })}
          hint="フォルダを指定しない新しいプロジェクトを、この中に作成します。今あるプロジェクトは移動しません。"
          error={action.errorOf('root')}
        />
        <FolderField
          label="作業用コピーの保存先"
          pickLabel="作業用コピーの保存先を参照"
          value={wtRoot}
          onChange={(dir) => change({ wtRoot: dir })}
          hint="Windowsではパスが長いと失敗することがあるため、短いパスをお勧めします。"
          error={action.errorOf('wtRoot')}
        />
        <Checkbox checked={hooks} onChange={(on) => change({ hooks: on })}>
          Kiroのhooksを使う（ワークスペースのhooksと、ユーザー全体のhooksが、確認なしで実行されます）
        </Checkbox>
        <Alert>{action.general(['root', 'wtRoot'])}</Alert>
        <div className="actions">
          <Button type="submit" tone="primary" disabled={action.busy}>
            保存
          </Button>
          <output>{saved ? '保存しました。' : ''}</output>
        </div>
      </form>
      <StandardSection pick={s.pick} models={view.models} />
      <RuleSection view={view} project={null} tryIn={project} />
      <GuideSection project={project} />
      <NotifySection />
      <InstallSection temporary={view.temporary} />
      <section className="stack" aria-label="許可と安全のルール">
        <h2>許可と安全のルール</h2>
        <dl>
          {RULES.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="stack" aria-label="Kiroとのやり取りの記録">
        <h2>Kiroとのやり取りの記録</h2>
        <p>
          止まった原因を調べるために、やり取りの種類、順番、時刻、大きさだけを、1日1つのファイルに残します。文の中身、コマンド、パス、名前は残しません。7日分を超えると、古いものから消します。
        </p>
        <PathText>{view.logDir}</PathText>
      </section>
      <section className="stack" aria-label="現在の状態">
        <h2>現在の状態</h2>
        <dl>
          <dt>Kiro CLI</dt>
          <dd>{view.version}</dd>
          <dt>実行中のKiro</dt>
          <dd>{view.running}</dd>
          <dt>変更前のバックアップ</dt>
          <dd>{megabytes(view.kept)}（プロジェクト設定から削除できます）</dd>
        </dl>
      </section>
    </div>
  );
}
