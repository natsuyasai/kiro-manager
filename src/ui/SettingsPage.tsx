import { useState } from 'react';
import type { ReactNode } from 'react';
import type { View } from '../shared/types.ts';
import { useAction } from './client.ts';
import { Alert, Button, Checkbox, Field, megabytes } from './parts.tsx';

const RULES: readonly [string, string][] = [
  ['MCP', '使いません。設定に登録があれば起動せず、起動を見つけたら止めます。'],
  ['ワークフロー', 'この版では使いません。'],
  [
    '自動の許可',
    '始めた場所の中の、ふつうのファイルの編集だけです。Gitのない場所では、元に戻せる編集だけを通します。',
  ],
  ['コマンド', '毎回聞き、答えるまで待ちます。始めた場所の外で何をするかまでは、止められません。'],
  ['プッシュと統合', 'しません。プッシュの求めは、自動で断ります。'],
];

const COUNTS = [1, 2, 3, 4];

export function SettingsPage({ view }: { view: View }): ReactNode {
  const action = useAction();
  const s = view.settings;
  const [max, setMax] = useState(s.max);
  const [hooks, setHooks] = useState(s.hooks);
  const [root, setRoot] = useState(s.root);
  const [wtRoot, setWtRoot] = useState(s.wtRoot);
  const [saved, setSaved] = useState(false);
  const save = async (): Promise<void> => {
    setSaved((await action.run('setSettings', { max, hooks, wtRoot, root })) !== null);
  };
  return (
    <div className="page">
      <form
        className="stack"
        onChange={() => setSaved(false)}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h1>設定</h1>
        <fieldset className="choices line">
          <legend>同時に動かす作業（全部のプロジェクトを合わせて）</legend>
          {COUNTS.map((n) => (
            <label key={n}>
              <input type="radio" name="max" checked={max === n} onChange={() => setMax(n)} />
              <span>{n}つ</span>
            </label>
          ))}
        </fieldset>
        <Field
          label="プロジェクトの置き場所"
          value={root}
          onChange={setRoot}
          hint="次に作るプロジェクトから使います。今あるものは動かしません。"
          error={action.errorOf('root')}
        />
        <Field
          label="作業用の写しの置き場所"
          value={wtRoot}
          onChange={setWtRoot}
          hint="Windowsでは長い場所で失敗することがあるため、短い場所を勧めます。"
          error={action.errorOf('wtRoot')}
        />
        <Checkbox checked={hooks} onChange={setHooks}>
          hooksを使う（場所ごとのhooksと、あなたの全体のhooksが、確認なしで動きます）
        </Checkbox>
        <Alert>{action.general(['root', 'wtRoot'])}</Alert>
        <div className="actions">
          <Button type="submit" tone="primary" disabled={action.busy}>
            保存する
          </Button>
          <output>{saved ? '保存しました。次に始める作業から使います。' : ''}</output>
        </div>
      </form>
      <section className="stack" aria-label="この道具の決まり">
        <h2>この道具の決まり</h2>
        <dl>
          {RULES.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="stack" aria-label="今の様子">
        <h2>今の様子</h2>
        <dl>
          <dt>Kiro CLI</dt>
          <dd>{view.version}</dd>
          <dt>動いているKiro</dt>
          <dd>{view.running}</dd>
          <dt>保管している元の中身</dt>
          <dd>{megabytes(view.kept)}（プロジェクトの設定から片付けられます）</dd>
        </dl>
      </section>
    </div>
  );
}
