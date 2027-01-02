// アプリ設定の、セッションへの指示のうち、アプリが入れる部分。変更は非推奨と伝えたうえで、書き換えられる。
// 書き換え方は、使っているツールに相談できる。案は、欄に入れて保存するまで、何も変えない。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { FIXED, FIXED_MAX, holeAbout, isFixedId, missing } from '../../shared/fixed.ts';
import type { FixedId } from '../../shared/fixed.ts';
import { lineChanges, tidy } from '../../shared/guides.ts';
import type { FixedTalk, FixedView, GuideKind } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { Alert, Button, Care, Field, Fold, StatusChip } from '../common/parts.tsx';
import { useToolName } from '../common/tool.tsx';

/** 送信する全文での見出し */
export const FIXED_TITLE = 'アプリが入れる部分（変更は非推奨）';
const EDIT_TITLE = 'アプリが入れる部分を書き換える（変更は非推奨）';
const STARTS: Record<GuideKind, string> = {
  main: '保存しました。次に送信するメッセージから使います。',
  task: '保存しました。次に開始する作業と、再開する作業から使います。',
};
/** 場合の説明を除いた名前 */
const short = (id: FixedId): string => FIXED[id].name.split('（')[0] ?? FIXED[id].name;

/** levelは、見出しの段。上の見出しの、1つ下にする */
function Lines({
  name,
  lines,
  level,
}: {
  name: string;
  lines: readonly string[];
  level: 3 | 4;
}): ReactNode {
  const Head = level === 3 ? 'h3' : 'h4';
  return lines.length === 0 ? null : (
    <>
      <Head>{name}</Head>
      <ul className="notes" aria-label={name}>
        {lines.map((l, i) => (
          <li key={`${i}-${l}`}>{l}</li>
        ))}
      </ul>
    </>
  );
}

/** アプリが読み取りに頼る言葉が、文からなくなっている時の注意 */
function Lost({ id, text }: { id: FixedId; text: string }): ReactNode {
  const lost = missing(id, text);
  return lost.length === 0 ? null : (
    <Care>
      {`${lost.map((n) => `「${n}」がありません。`).join('')}アプリが返答を読み取る時に頼る言葉です。このまま保存すると、返答を読み取れなくなります。`}
    </Care>
  );
}

function Consult({
  project,
  id,
  now,
  talk,
  onUse,
}: {
  project: string;
  id: FixedId;
  /** 欄に書いてある、今の文 */
  now: string;
  talk: FixedTalk | undefined;
  onUse: (plan: string) => void;
}): ReactNode {
  const tool = useToolName();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [text, setText] = useDraft(`fixed-ask:${id}`);
  // ほかの部分の相談は、この部分には出さない
  const mine = talk?.item === id ? talk : undefined;
  const thinking = mine?.state === 'thinking';
  /** ほかの部分で続いている相談。相談は、1つずつ進める */
  const other = talk !== undefined && talk.item !== id ? talk : undefined;
  const ask = async (): Promise<void> => {
    if ((await action.run('askFixed', { project, id, now, text })) !== null) setText('');
  };
  const close = async (): Promise<void> => {
    setOpen(false);
    setText('');
    if (mine !== undefined) await action.run('closeFixed', { project });
  };
  if (project === '')
    return (
      <p className="hint">
        相談は、プロジェクトを開いている時にできます。使うモデルを、開いているプロジェクトの設定から決めるためです。
      </p>
    );
  if (!open && mine === undefined)
    return (
      <div>
        <Button onClick={() => setOpen(true)}>{tool}に相談して案を作る</Button>
      </div>
    );
  const plan = mine?.state === 'ready' ? mine.plan : null;
  const diff = plan === null ? null : lineChanges(tidy(now), plan);
  return (
    <section className="box stack" aria-label={`${tool}に相談`}>
      <h3>{tool}に相談</h3>
      <p className="mut">
        {`「${FIXED[id].name}」をどう書き換えるかの案を、${tool}が作ります。案を欄に入れて保存するまで、何も変わりません。返事のたびに、利用量を少し使います。`}
      </p>
      {other === undefined ? null : (
        <Care>
          {other.state === 'thinking'
            ? `「${FIXED[other.item].name}」の相談の返事を待っています。返事が届くと、この部分の相談を始められます。`
            : `「${FIXED[other.item].name}」の相談が残っています。ここで相談を始めると、その内容は消えます。`}
        </Care>
      )}
      {mine === undefined ? null : (
        <ul className="plain" aria-label="相談の内容">
          {mine.talk.map(({ who, text: said }, i) => (
            <li key={i}>
              <strong>{who === 'me' ? 'あなた' : tool}</strong>
              <p className="lines">{said}</p>
            </li>
          ))}
        </ul>
      )}
      {thinking ? <output>{tool}が考えています。</output> : null}
      {mine?.state === 'failed' ? <Alert>{mine.why}</Alert> : null}
      {plan === null || diff === null ? null : (
        <section className="stack" aria-label={`${tool}の案`}>
          <h3>{tool}の案</h3>
          <p className="mut">まだ何も変えていません。欄に入れた後も、保存するまでは使いません。</p>
          {diff.added.length === 0 && diff.gone.length === 0 ? (
            <p>欄の今の文と同じです。</p>
          ) : (
            <>
              <Lines name="増える行" lines={diff.added} level={4} />
              <Lines name="なくなる行" lines={diff.gone} level={4} />
            </>
          )}
          <Lost id={id} text={plan} />
          <Fold title="案の全文">
            <p className="lines">{plan}</p>
          </Fold>
          <div className="actions">
            <Button tone="primary" disabled={action.busy} onClick={() => onUse(plan)}>
              この案を欄に入れる
            </Button>
          </div>
        </section>
      )}
      {thinking ? null : (
        <Field
          label={mine === undefined ? 'どう変えたいか' : '続けて話す'}
          rows={3}
          value={text}
          onChange={setText}
          hint="例: 報告の要約を、英語でも書かせたい。"
          error={action.errorOf('ask')}
        />
      )}
      <Alert>{action.general(['ask'])}</Alert>
      <div className="actions">
        {thinking ? null : (
          <Button
            tone={plan === null ? 'primary' : 'plain'}
            disabled={action.busy || other?.state === 'thinking' || text.trim() === ''}
            onClick={() => void ask()}
          >
            {mine === undefined ? '相談する' : '続けて相談する'}
          </Button>
        )}
        <span className="far" />
        <Button disabled={action.busy} onClick={() => void close()}>
          相談を終える
        </Button>
      </div>
    </section>
  );
}

function Part({
  kind,
  item,
  project,
  talk,
  onSaved,
}: {
  kind: GuideKind;
  item: FixedView;
  project: string;
  talk: FixedTalk | undefined;
  onSaved: () => Promise<void>;
}): ReactNode {
  const { id, first } = item;
  const info = FIXED[id];
  const action = useAction();
  // 空にした時と、書いていない時を区別するため、書いた文には印を付けて残す
  const [draft, keep] = useDraft(`fixed-${id}`);
  const text = draft === '' ? item.text : draft.slice(1);
  const setText = (next: string): void => keep(next === item.text ? '' : `=${next}`);
  const [saved, setSaved] = useState(false);
  const changed = tidy(text) !== item.text;
  const keepMine = async (): Promise<void> => {
    if ((await action.run('setFixed', { id, text: item.text })) !== null) await onSaved();
  };
  const save = async (): Promise<void> => {
    const next = tidy(text);
    if ((await action.run('setFixed', { id, text: next === first ? null : next })) === null) return;
    await onSaved();
    keep('');
    setSaved(true);
  };
  const news = item.before === null ? null : lineChanges(item.before, first);
  const label = `${short(id)}の文`;
  return (
    <div className="stack">
      <dl>
        <div>
          <dt>送信する場面</dt>
          <dd>{info.when}</dd>
        </div>
        <div>
          <dt>変えた時に起こること</dt>
          <dd data-risk="">{info.risk}</dd>
        </div>
        {info.holes.length === 0 ? null : (
          <div>
            <dt>アプリが入れ替える言葉</dt>
            <dd>
              <ul className="notes">
                {info.holes.map((h) => (
                  <li key={h}>
                    <code>{`{${h}}`}</code>
                    {`: ${holeAbout(h)}`}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
      {news === null ? null : (
        <div className="stack">
          <Care>
            この部分の初めの内容が、書き換えた後に新しくなりました。今は、書き換えた内容を使っています。アプリの今の版が読み取る書き方と、合わなくなっているかもしれません。
          </Care>
          <Fold title="この部分の新しくなった所">
            <Lines name="増えた行" lines={news.added} level={3} />
            <Lines name="なくなった行" lines={news.gone} level={3} />
          </Fold>
          <div className="actions">
            <Button disabled={action.busy} onClick={() => void keepMine()}>
              この部分は、自分の内容のまま使う
            </Button>
          </div>
        </div>
      )}
      <Field
        label={label}
        rows={12}
        value={text}
        onChange={setText}
        hint={
          tidy(text) === first
            ? `初めの内容です。書き換えなければ、アプリの更新に合わせて新しくなります。${FIXED_MAX.toLocaleString('en-US')}文字までです。`
            : tidy(text) === ''
              ? '空です。この部分は送信しません。'
              : '書き換えた内容です。アプリを更新しても、このまま使います。'
        }
        error={action.errorOf('text')}
      />
      <Lost id={id} text={text} />
      {tidy(text) === first ? null : (
        <div className="actions">
          <Button small onClick={() => setText(first)}>
            この部分を初めの内容に戻す
          </Button>
        </div>
      )}
      <Consult project={project} id={id} now={text} talk={talk} onUse={setText} />
      <Alert>{action.general(['text'])}</Alert>
      <div className="actions">
        <Button tone="primary" disabled={action.busy || !changed} onClick={() => void save()}>
          この部分を保存
        </Button>
        <output>
          {changed ? 'この部分に、保存していない変更があります。' : saved ? STARTS[kind] : ''}
        </output>
      </div>
    </div>
  );
}

/** 閉じておき、開いた時に、非推奨の理由を先に読めるようにする */
export function FixedParts({
  kind,
  items,
  project,
  talk,
  onSaved,
}: {
  kind: GuideKind;
  items: readonly FixedView[];
  project: string;
  talk: FixedTalk | undefined;
  onSaved: () => Promise<void>;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<FixedId | null>(null);
  const item = items.find((i) => i.id === at) ?? items[0];
  if (item === undefined) return null;
  return (
    <details className="fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <ChevronRight className="twist" size={16} aria-hidden="true" />
        <span>{EDIT_TITLE}</span>
      </summary>
      {open ? (
        <div className="fold-body stack">
          <Care>
            変更は非推奨です。ここは、アプリが動くために入れている文で、アプリは、この文のとおりの返答が来るものとして動きます。書き換えると、下の「変えた時に起こること」のように、正しく動かなくなることがあります。どの部分も、初めの内容に戻せます。
          </Care>
          <p className="hint">
            進め方や書き方を足したいだけなら、上の「追加の指示」に書くほうが安全です。
          </p>
          <label className="row">
            <span>書き換える部分</span>
            <select
              value={item.id}
              onChange={(e) => setAt(isFixedId(e.target.value) ? e.target.value : null)}
            >
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {`${FIXED[i.id].name}${i.own ? '（書き換えています）' : ''}`}
                </option>
              ))}
            </select>
          </label>
          {item.own ? <StatusChip tone="you">書き換えています</StatusChip> : null}
          <Part
            key={item.id}
            kind={kind}
            item={item}
            project={project}
            talk={talk}
            onSaved={onSaved}
          />
        </div>
      ) : null}
    </details>
  );
}
