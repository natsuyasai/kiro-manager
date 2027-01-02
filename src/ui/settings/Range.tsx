// 自動承認の範囲。用意した範囲から選ぶか、操作の種類ごとに決める。緩くなる時は、何が起きるかを確かめる。
import { use, useId, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ALWAYS_ASKS,
  BLIND,
  FIRST_RANGE,
  KINDS,
  kindsFor,
  kindsWith,
  kindText,
  loosened,
  OWN_RANGE,
  pushNow,
  RANGE_NAMES,
  rangeName,
  rangeOf,
  RANGES,
  rangeTitle,
} from '../../shared/range.ts';
import { EFFECT_LABEL, isEffect } from '../../shared/rules.ts';
import { named } from '../../shared/tools.ts';
import type { AutoRange, OpKind, ProjectView, RuleEffect } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { ToolContext, useTool } from '../common/tool.tsx';
import { Alert, Care, ConfirmDialog, Fold, StatusChip } from '../common/parts.tsx';
import type { ChipTone } from '../common/parts.tsx';

export const EFFECT_TONE: Record<RuleEffect, ChipTone> = { allow: 'ok', ask: 'you', deny: 'ng' };
const COLUMNS: readonly [RuleEffect, string][] = [
  ['allow', '確認せずに進む'],
  ['ask', '確認で待つ'],
  ['deny', '拒否する'],
];

/** 今のツールで起こる操作の種類か。ワークフローのないツールでは、その開始だけを出さない */
export const useKinds = (): ((kind: OpKind) => boolean) => {
  const shown = kindsFor(useTool().can);
  return (kind) => shown.includes(kind);
};

/** 種類を、答えごとに3つの列に分けて見せる */
export function RangeColumns({ range }: { range: AutoRange }): ReactNode {
  const shown = useKinds();
  return (
    <div className="range-cols">
      {COLUMNS.map(([effect, title]) => (
        <section key={effect} aria-label={title} className="box stack">
          <StatusChip tone={EFFECT_TONE[effect]}>{title}</StatusChip>
          <ul className="plain tight">
            {effect === 'allow' ? <li>安全と分かっているコマンド</li> : null}
            {kindsWith(range, effect)
              .filter(shown)
              .map((k) => (
                <li key={k}>{KINDS[k].name}</li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function EffectSelect({
  kind,
  value,
  before = value,
  disabled,
  onChange,
}: {
  kind: OpKind;
  value: RuleEffect;
  /** 今の値。違う時は、前と後を並べて出す */
  before?: RuleEffect;
  /** 保存している間。選んだ欄からキーボードの位置が外れないよう、無効にはせず、変更だけを受け付けない */
  disabled: boolean;
  onChange: (effect: RuleEffect) => void;
}): ReactNode {
  const id = useId();
  const { name, can } = KINDS[kind];
  const { about, sample } = kindText(kind, use(ToolContext));
  return (
    <li className="range-row">
      <div>
        <label htmlFor={id}>{name}</label>
        <p className="mut">
          {about} 例: <code>{sample}</code>
        </p>
        {before === value ? null : (
          <p className="shift">{`${EFFECT_LABEL[before]} → ${EFFECT_LABEL[value]}`}</p>
        )}
      </div>
      <select
        id={id}
        className={`effect ${EFFECT_TONE[value]}`}
        value={value}
        aria-busy={disabled}
        onChange={(e) => {
          if (!disabled && isEffect(e.target.value)) onChange(e.target.value);
        }}
      >
        {can.map((effect) => (
          <option key={effect} value={effect}>
            {EFFECT_LABEL[effect]}
          </option>
        ))}
      </select>
    </li>
  );
}

/** 見つけられないことがあるもの。広げる前に、必ず見せる */
export function Blind(): ReactNode {
  const tool = useTool();
  const id = use(ToolContext);
  return (
    <>
      <Care>
        見つけられないことがあるもの:
        次の操作は、このアプリから見えません。拒否する種類でも動くことがあります。
      </Care>
      <ul className="notes">
        {BLIND.filter(
          (b) => tool.permits === 'permissions.yaml' || !b.includes('permissions.yaml'),
        ).map((b) => (
          <li key={b}>
            {named(b, id).replace('Kiroの permissions.yaml など', 'permissions.yaml')}
          </li>
        ))}
      </ul>
    </>
  );
}

const names = (kinds: readonly OpKind[]): string =>
  kinds.length === 0 ? 'ありません。' : `${kinds.map((k) => KINDS[k].name).join('、')}。`;

function WidenDialog({
  project,
  next,
  plain,
  busy,
  error,
  onYes,
  onClose,
}: {
  project: ProjectView;
  next: AutoRange;
  plain: boolean;
  busy: boolean;
  error: ReactNode;
  onYes: () => void;
  onClose: () => void;
}): ReactNode {
  const shown = useKinds();
  const loose = loosened(rangeOf(project), next).filter(shown);
  const free = loose.filter((k) => next[k] === 'allow');
  const asked = loose.filter((k) => next[k] === 'ask');
  return (
    <ConfirmDialog
      title={`「${project.name}」の自動承認の範囲を広げますか？`}
      action="この範囲にする"
      busy={busy}
      onClose={onClose}
      onYes={onYes}
    >
      <p>
        自動承認がオンの間、次の操作を画面に出さずに進めます。
        {project.auto ? '今オンなので、すぐに変わります。' : 'この設定だけでは、オンになりません。'}
      </p>
      <dl>
        <div>
          <dt>確認しなくなる操作</dt>
          <dd>{names(free)}</dd>
        </div>
        {asked.length === 0 ? null : (
          <div>
            <dt>拒否をやめて確認する操作</dt>
            <dd>{names(asked)}</dd>
          </div>
        )}
        <div>
          <dt>拒否する操作</dt>
          <dd>{names(kindsWith(next, 'deny').filter(shown))}</dd>
        </div>
        <div>
          <dt>これからも確認</dt>
          <dd>{ALWAYS_ASKS}</dd>
        </div>
      </dl>
      <Blind />
      {plain ? (
        <Care>
          Gitのないワークスペースがあります。コマンドによる変更は、元に戻せないことがあります。
        </Care>
      ) : null}
      <Alert>{error}</Alert>
    </ConfirmDialog>
  );
}

export function RangeChoice({
  project,
  plain,
}: {
  project: ProjectView;
  /** Gitのないワークスペースがある */
  plain: boolean;
}): ReactNode {
  const action = useAction();
  const tool = useTool();
  const [asking, setAsking] = useState<AutoRange | null>(null);
  const range = rangeOf(project);
  const now = rangeName(range);
  const set = async (next: AutoRange, sure: boolean): Promise<void> => {
    const args = { project: project.id, range: next, rules: [], sure };
    const done = await action.run('setRange', args);
    if (done !== null) setAsking(done.saved ? null : next);
  };
  const choose = (next: AutoRange): void => {
    // 保存している間は、次の変更を受け付けない
    if (action.busy) return;
    if (loosened(range, next).length > 0) setAsking(next);
    else void set(next, false);
  };
  return (
    <>
      {/* 選んだ欄からキーボードの位置が外れないよう、保存している間も無効にはしない */}
      <fieldset className="choices" aria-busy={action.busy}>
        <legend>オンの間に、確認せずに進める範囲</legend>
        {RANGE_NAMES.map((name) => (
          <label key={name}>
            <input
              type="radio"
              name="range"
              aria-label={RANGES[name].name}
              checked={now === name}
              onChange={() => choose(RANGES[name].range)}
            />
            <span>
              {RANGES[name].name}
              {name === FIRST_RANGE ? '（初めの値）' : ''}
              <span className="mut under">{RANGES[name].about}</span>
            </span>
          </label>
        ))}
        {now === null ? (
          <label>
            <input type="radio" name="range" aria-label={OWN_RANGE} checked readOnly />
            <span>
              {OWN_RANGE}
              <span className="mut under">下の「1つずつ決める」で変えた範囲です。</span>
            </span>
          </label>
        ) : null}
      </fieldset>
      <RangeColumns range={range} />
      {/* プッシュの拒否は、自動承認がオフの時も効く。オンの間の範囲とは別に、今の値を出す */}
      <p className="hint">{pushNow(range)}変える時は、下の「1つずつ決める」で選びます。</p>
      <Fold title="1つずつ決める">
        <ul className="plain">
          {kindsFor(tool.can).map((kind) => (
            <EffectSelect
              key={kind}
              kind={kind}
              value={range[kind]}
              disabled={action.busy}
              onChange={(effect) => choose({ ...range, [kind]: effect })}
            />
          ))}
        </ul>
      </Fold>
      <p className="hint">
        これからも確認: {ALWAYS_ASKS} 拒否した操作は、理由を伝え、「許可の履歴」に残します。
      </p>
      {asking === null ? (
        <Alert>{action.error}</Alert>
      ) : (
        <WidenDialog
          project={project}
          next={asking}
          plain={plain}
          busy={action.busy}
          error={action.error}
          onYes={() => void set(asking, true)}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}

/** 帯とスイッチに出す、今の範囲 */
export const rangeLabel = (project: ProjectView): string => rangeTitle(rangeOf(project));
