// アプリ設定のうち、セッションへの指示。変えられる部分を書き、送信する全文を確かめる。
import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { GUIDE_MAX, lineChanges, pieces, tidy } from '../../shared/guides.ts';
import type { FixedTalk, GuideKind, GuideSlot, GuideView } from '../../shared/types.ts';
import type { ToolInfo } from '../../shared/tools.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { Alert, Button, Care, Field, Fold } from '../common/parts.tsx';
import { panelOf, TabList } from '../common/Tabs.tsx';
import { useTool } from '../common/tool.tsx';
import { FIXED_TITLE, FixedParts } from './FixedParts.tsx';

type Views = Record<GuideKind, GuideView>;

const KINDS: readonly [GuideKind, string][] = [
  ['main', 'メインセッション'],
  ['task', '作業のセッション'],
];
const STARTS: Record<GuideKind, string> = {
  main: '保存しました。次に送信するメッセージから使います。',
  task: '保存しました。次に開始する作業と、再開する作業から使います。',
};
const NAMES: Record<GuideSlot, string> = { base: '基本の指示', extra: '追加の指示' };
const FIXED = FIXED_TITLE;

const facts = (tool: ToolInfo): readonly [string, string][] => [
  [
    '制限はゆるまない',
    'コマンドの確認、プッシュの拒否、同時に実行する数などの制限は、このアプリが守ります。指示を消しても、アプリが入れる部分を書き換えても、なくなりません。',
  ],
  [
    'フォルダごとの決まり',
    `ここに書いた指示は、どのプロジェクトでも使います。1つのワークスペースだけの決まりは、そのフォルダの、${tool.name}が読む決まりのファイルに書きます（${tool.rules}）。`,
  ],
  [
    '保存する所',
    'このPCの、このアプリの記録に保存します。AIに送信するので、パスワードなどは書かないでください。',
  ],
];

/** 書きかけの文。空にした時と、書いていない時を区別するため、書いた文には印を付けて残す */
function useEdit(key: string, saved: string): [string, (next: string) => void, () => void] {
  const [draft, keep] = useDraft(key);
  const text = draft === '' ? saved : draft.slice(1);
  return [text, (next) => keep(next === saved ? '' : `=${next}`), () => keep('')];
}

function Lines({ name, lines }: { name: string; lines: readonly string[] }): ReactNode {
  return lines.length === 0 ? null : (
    <>
      <h3>{name}</h3>
      <ul className="notes">
        {lines.map((l) => (
          <li key={l}>{l.replace(/^- /, '')}</li>
        ))}
      </ul>
    </>
  );
}

/** 送信する全文。変えられる部分に色を付ける */
function Whole({
  guide,
  base,
  extra,
  name,
}: {
  guide: GuideView;
  base: string;
  extra: string;
  /** 例に使ったプロジェクトの名前。開いていなければない */
  name: string | undefined;
}): ReactNode {
  const [at, setAt] = useState(0);
  const sample = guide.samples[at] ?? guide.samples[0];
  return (
    <Fold title="送信する全文">
      <div className="stack">
        {guide.samples.length < 2 ? null : (
          <label className="row">
            <span>作業の種類</span>
            <select value={at} onChange={(e) => setAt(Number(e.target.value))}>
              {guide.samples.map((s, i) => (
                <option key={s.name} value={i}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="hint">
          {name === undefined
            ? 'プロジェクトを開いていない時の例です。'
            : `プロジェクト「${name}」での例です。`}
          会話の初めに、上から順に送信します。再開した時は、この後にこれまでの記録が続きます。
        </p>
        <ol className="whole">
          {pieces(sample?.parts ?? [], { base: tidy(base), extra: tidy(extra) }).map((p, i) => (
            <li key={i} className={p.slot === null ? 'fixed' : 'own'}>
              <h3>{p.slot === null ? (p.name ?? FIXED) : NAMES[p.slot]}</h3>
              <p className="lines">{p.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </Fold>
  );
}

function Editor({
  kind,
  guide,
  project,
  name,
  talk,
  onSaved,
}: {
  kind: GuideKind;
  guide: GuideView;
  project: string;
  name: string | undefined;
  talk: FixedTalk | undefined;
  onSaved: () => Promise<void>;
}): ReactNode {
  const action = useAction();
  const [base, setBase, dropBase] = useEdit(`guide-${kind}-base`, guide.base);
  const [extra, setExtra, dropExtra] = useEdit(`guide-${kind}-extra`, guide.extra);
  const [saved, setSaved] = useState(false);
  const changed = base !== guide.base || extra !== guide.extra;
  const save = async (): Promise<void> => {
    if ((await action.run('setGuide', { kind, base, extra })) === null) return;
    await onSaved();
    // 前後の空白などは、保存の時にそろう。書きかけを残すと、保存した後も違って見える
    dropBase();
    dropExtra();
    setSaved(true);
  };
  const news = guide.before === null ? null : lineChanges(guide.before, guide.first);
  return (
    <>
      <form
        className="stack"
        aria-label={`${KINDS.find(([k]) => k === kind)?.[1] ?? ''}への指示`}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {news === null ? null : (
          <div className="stack">
            <Care>
              初めの内容が、書き換えた後に新しくなりました。今は、書き換えた内容を使っています。
            </Care>
            <Fold title="新しくなった所">
              <Lines name="増えた行" lines={news.added} />
              <Lines name="なくなった行" lines={news.gone} />
            </Fold>
            <div className="actions">
              <Button disabled={action.busy} onClick={() => void save()}>
                自分の内容のまま使う
              </Button>
            </div>
          </div>
        )}
        <Field
          label={NAMES.base}
          rows={8}
          value={base}
          onChange={setBase}
          hint={
            tidy(base) === guide.first
              ? '初めの内容です。書き換えなければ、アプリの更新に合わせて新しくなります。'
              : tidy(base) === ''
                ? '空です。この部分は送信しません。'
                : '書き換えた内容です。アプリを更新しても、このまま使います。'
          }
          error={action.errorOf('base')}
        />
        {tidy(base) === guide.first ? null : (
          <div className="actions">
            <Button small onClick={() => setBase(guide.first)}>
              基本の指示を初めの内容に戻す
            </Button>
          </div>
        )}
        <Field
          label={NAMES.extra}
          rows={4}
          value={extra}
          onChange={setExtra}
          hint={`足したいことだけなら、こちらに書きます。基本の指示は、アプリの更新に合わせて新しくなり続けます。どちらも${GUIDE_MAX.toLocaleString('en-US')}文字までです。`}
          error={action.errorOf('extra')}
        />
        <Alert>{action.general(['base', 'extra'])}</Alert>
        <Whole guide={guide} base={base} extra={extra} name={name} />
        <div className="actions">
          <Button type="submit" tone="primary" disabled={action.busy || !changed}>
            指示を保存
          </Button>
          <output>{changed ? '保存していない変更があります。' : saved ? STARTS[kind] : ''}</output>
        </div>
      </form>
      <FixedParts kind={kind} items={guide.fixed} project={project} talk={talk} onSaved={onSaved} />
    </>
  );
}

export function GuideSection({
  project,
  name,
  talk,
}: {
  project: string;
  /** 開いているプロジェクトの名前。送信する全文の例は、このプロジェクトで作る */
  name?: string | undefined;
  /** 開いているプロジェクトでの、書き換えの相談 */
  talk?: FixedTalk | undefined;
}): ReactNode {
  const tool = useTool();
  const id = useId();
  const { run, error } = useAction();
  const [views, setViews] = useState<Views | null>(null);
  const [kind, setKind] = useState<GuideKind>('main');
  useEffect(() => {
    let left = false;
    const load = async (): Promise<void> => {
      const next = await run('guides', { project });
      if (!left && next !== null) setViews(next);
    };
    void load();
    return () => {
      left = true;
    };
  }, [run, project]);
  const reload = async (): Promise<void> => {
    const next = await run('guides', { project });
    if (next !== null) setViews(next);
  };
  return (
    <section className="stack" aria-label="セッションへの指示">
      <h2>セッションへの指示</h2>
      <p>
        このアプリが、依頼と一緒に送信する文です。進め方や書き方を変えられます。アプリが動くために入れている文も書き換えられますが、変更は非推奨です。
      </p>
      {/* 見る相手を切り替えるだけで、何も保存しない。選ぶ欄ではなく、切り替えの見出しにする */}
      <TabList
        id={id}
        label="指示を送信する相手"
        items={KINDS.map(([k, text]) => ({ id: k, name: text }))}
        now={kind}
        onPick={setKind}
      />
      <div {...panelOf(id, kind)} className="stack">
        <Alert>{error}</Alert>
        {views === null ? null : (
          <Editor
            key={kind}
            kind={kind}
            guide={views[kind]}
            project={project}
            name={name}
            talk={talk}
            onSaved={reload}
          />
        )}
      </div>
      <dl>
        {facts(tool).map(([name, text]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
