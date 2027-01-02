// 確認のカードの中で、以後同等のコマンドを確認しないことにする。コマンドの書き方は、保存する前に直せる。
import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import type { Ask, Learn, LearnLook } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Care, Checkbox, Field } from '../common/parts.tsx';
import { Wide } from '../settings/Rules.tsx';

/** 入力が止まってから、調べるまで */
const PAUSE_MS = 250;

/** 選んだ内容。lookは、今の書き方を調べた結果。まだならnull。failedは、調べられなかった */
export interface Learning {
  patterns: string[];
  app: boolean;
  look: LearnLook | null;
  failed: boolean;
}

const without = (learn: Learn): Learning => ({
  patterns: learn.parts.map((p) => p.exact),
  app: false,
  look: null,
  failed: false,
});

function Part({
  part: { exact, wider },
  name,
  value,
  fixed,
  missed,
  onChange,
}: {
  part: Learn['parts'][number];
  name: string;
  value: string;
  fixed: boolean;
  missed: boolean;
  onChange: (value: string) => void;
}): ReactNode {
  if (fixed)
    return (
      <p>
        まったく同じコマンドの時だけ、確認しません。内容を読み切れない書き方のため、広げることはできません。
      </p>
    );
  return (
    <div className="stack">
      <Field
        label={name}
        value={value}
        onChange={onChange}
        hint="「*」は、何文字にでも合います。"
        error={missed ? `出ているコマンドに合いません: ${exact}` : undefined}
      />
      {wider === null ? null : (
        <div className="row">
          <Button small pressed={value === exact} onClick={() => onChange(exact)}>
            まったく同じコマンドだけ
          </Button>
          <Button small pressed={value === wider} onClick={() => onChange(wider)}>
            {`似たコマンドも（${wider}）`}
          </Button>
        </div>
      )}
    </div>
  );
}

function Looked({ look }: { look: LearnLook }): ReactNode {
  return (
    <>
      {look.why === '' ? null : <Care>{`保存しても、確認が残ります。${look.why}`}</Care>}
      {!look.works || look.samples.length === 0 ? null : (
        <div>
          <p>ほかに、確認しなくなるコマンドの例</p>
          <ul className="notes">
            {look.samples.map((s) => (
              <li key={s}>
                <code>{s}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {look.works && look.samples.length === 0 && look.wide.length === 0 ? (
        <p className="mut">これまでに出たコマンドの中に、ほかに確認しなくなるものはありません。</p>
      ) : null}
      {look.wide.length === 0 ? null : <Wide examples={look.wide} />}
    </>
  );
}

export function LearnPart({
  ask,
  learn,
  value,
  onChange,
}: {
  ask: Ask;
  learn: Learn;
  /** 選んでいなければnull */
  value: Learning | null;
  onChange: (value: Learning | null) => void;
}): ReactNode {
  const { run, error } = useAction();
  const where = useId();
  const [seen, setSeen] = useState<
    (Pick<Learning, 'patterns' | 'app'> & { look: LearnLook }) | null
  >(null);
  const patterns = value?.patterns;
  const app = value?.app === true;
  useEffect(() => {
    if (patterns === undefined || patterns.some((p) => p.trim() === '')) return;
    let left = false;
    const look = async (): Promise<void> => {
      const found = await run('lookLearn', { id: ask.id, patterns, app });
      if (!left && found !== null) setSeen({ patterns, app, look: found });
    };
    const timer = setTimeout(() => void look(), PAUSE_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [patterns, app, run, ask.id]);
  // 調べた結果は、その書き方のままの間だけ使う
  const look = seen !== null && seen.patterns === patterns && seen.app === app ? seen.look : null;
  const failed = error !== null;
  useEffect(() => {
    if (value !== null && (value.look !== look || value.failed !== failed))
      onChange({ ...value, look, failed });
  }, [value, look, failed, onChange]);
  if (learn.bar !== '')
    return <p className="mut">{`この確認は、許可のルールではなくせません。${learn.bar}`}</p>;
  return (
    <div className="stack learn">
      <Checkbox checked={value !== null} onChange={(on) => onChange(on ? without(learn) : null)}>
        次から、同等のコマンドを確認しない
      </Checkbox>
      {value === null ? null : (
        <div className="stack box">
          {learn.parts.map((part, i) => (
            <Part
              key={part.exact}
              part={part}
              name={
                learn.parts.length > 1 ? `確認しないコマンド（${i + 1}つ目）` : '確認しないコマンド'
              }
              value={value.patterns[i] ?? ''}
              fixed={learn.whole}
              missed={look?.missed.includes(part.exact) ?? false}
              onChange={(text) =>
                onChange({
                  ...value,
                  look: null,
                  patterns: value.patterns.map((p, n) => (n === i ? text : p)),
                })
              }
            />
          ))}
          <fieldset className="choices">
            <legend>ルールを使う範囲</legend>
            {[false, true].map((all) => (
              <label key={String(all)}>
                <input
                  type="radio"
                  name={where}
                  checked={app === all}
                  onChange={() => onChange({ ...value, app: all, look: null })}
                />
                <span>{all ? 'アプリ全体' : 'このプロジェクトだけ'}</span>
              </label>
            ))}
          </fieldset>
          <div aria-live="polite">{look === null ? null : <Looked look={look} />}</div>
          <Alert>{error}</Alert>
          <p className="mut">
            許可のルールとして保存します。後から、「{app ? 'アプリ設定' : 'プロジェクト設定'}
            」の「許可のルール」で、編集も削除もできます。
          </p>
        </div>
      )}
    </div>
  );
}
