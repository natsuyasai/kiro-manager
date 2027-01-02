// 自動承認の範囲を、Kiroに相談して決める。案は、今との違いと例を見て、直してから使う。
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { KIND_LIST, rangeOf } from '../../shared/range.ts';
import { EFFECT_LABEL, ruleName } from '../../shared/rules.ts';
import type { Advice, AutoRange, ProjectView, RangeLook, RuleBody } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { Alert, Button, Care, Field, Fold, StatusChip } from '../common/parts.tsx';
import { useToolName } from '../common/tool.tsx';
import { Blind, EFFECT_TONE, EffectSelect, useKinds } from './Range.tsx';
import { Wide } from './Rules.tsx';

type Plan = NonNullable<Advice['plan']>;

/** 今との違い。変わる種類には、前と後を出す */
function Changes({
  now,
  range,
  busy,
  onChange,
}: {
  now: AutoRange;
  range: AutoRange;
  busy: boolean;
  onChange: (range: AutoRange) => void;
}): ReactNode {
  // 直している間に行が動かないよう、開いた時の違いで分ける
  const list = KIND_LIST.filter(useKinds());
  const [first] = useState(() => list.filter((k) => range[k] !== now[k]));
  const rows = (kinds: readonly (typeof KIND_LIST)[number][]): ReactNode => (
    <ul className="plain">
      {kinds.map((kind) => (
        <EffectSelect
          key={kind}
          kind={kind}
          value={range[kind]}
          before={now[kind]}
          disabled={busy}
          onChange={(effect) => onChange({ ...range, [kind]: effect })}
        />
      ))}
    </ul>
  );
  return (
    <>
      <h4>今と変わる操作</h4>
      {first.length === 0 ? <p>ありません。</p> : rows(first)}
      <Fold title={`変わらない操作（${list.length - first.length}種類）`}>
        {rows(list.filter((k) => !first.includes(k)))}
      </Fold>
    </>
  );
}

function Samples({ look }: { look: RangeLook }): ReactNode {
  return (
    <>
      <h4>この案で、どう動くか</h4>
      <ul className="plain samples" aria-label="どう動くかの例">
        {look.samples.map(({ command, before, after }) => (
          <li key={command}>
            <code>{command}</code>
            <span className="row">
              {before === after ? null : <span className="mut">{`${EFFECT_LABEL[before]} →`}</span>}
              <StatusChip tone={EFFECT_TONE[after]}>{EFFECT_LABEL[after]}</StatusChip>
            </span>
          </li>
        ))}
      </ul>
      {look.wide.length === 0 ? null : <Wide examples={look.wide} />}
      {look.loose.length === 0 ? null : <Blind />}
    </>
  );
}

function PlanEditor({
  project,
  plan,
  plain,
  onEdit,
  onUsed,
}: {
  project: ProjectView;
  plan: Plan;
  plain: boolean;
  /** 案を直した時。続けて相談する時に、直した案を渡す */
  onEdit: (plan: Plan) => void;
  onUsed: () => void;
}): ReactNode {
  const { run, busy, error } = useAction();
  const [range, putRange] = useState(plan.range);
  const [rules, putRules] = useState<readonly RuleBody[]>(plan.rules);
  const setRange = (next: AutoRange): void => {
    putRange(next);
    onEdit({ range: next, rules: [...rules] });
  };
  const setRules = (next: readonly RuleBody[]): void => {
    putRules(next);
    onEdit({ range, rules: [...next] });
  };
  const [seen, setSeen] = useState<{
    of: AutoRange;
    and: readonly RuleBody[];
    at: string;
    look: RangeLook;
  }>();
  const { id } = project;
  const tool = useToolName();
  /** 今の範囲とルール。案を見ている間に変わったら、例を読み直す */
  const at = JSON.stringify([rangeOf(project), project.ruleSet, project.auto]);
  useEffect(() => {
    let left = false;
    const look = async (): Promise<void> => {
      const found = await run('lookRange', { project: id, range, rules: [...rules] });
      if (!left && found !== null) setSeen({ of: range, and: rules, at, look: found });
    };
    void look();
    return () => {
      left = true;
    };
  }, [run, id, range, rules, at]);
  // 直した後の例と、今の設定で読み直した例を見るまでは、使えない
  const look = seen?.of === range && seen.and === rules && seen.at === at ? seen.look : null;
  const use = async (): Promise<void> => {
    const args = { project: id, range, rules: [...rules], sure: true };
    if ((await run('setRange', args)) !== null) onUsed();
  };
  return (
    <section className="stack" aria-label={`${tool}の案`}>
      <h3>{tool}の案</h3>
      <p className="mut">まだ何も変えていません。違う所は、ここで直せます。</p>
      <Changes now={rangeOf(project)} range={range} busy={busy} onChange={setRange} />
      <h4>足すルール</h4>
      {rules.length === 0 ? (
        <p>ありません。</p>
      ) : (
        <ul className="plain">
          {rules.map((r) => (
            <li key={ruleName(r)} className="range-row">
              <code>{ruleName(r)}</code>
              <Button
                small
                label={`外す: ${ruleName(r)}`}
                disabled={busy}
                onClick={() => setRules(rules.filter((x) => x !== r))}
              >
                外す
              </Button>
            </li>
          ))}
        </ul>
      )}
      {look === null ? null : <Samples look={look} />}
      {plain && (look?.loose.length ?? 0) > 0 ? (
        <Care>
          Gitのないワークスペースがあります。コマンドによる変更は、元に戻せないことがあります。
        </Care>
      ) : null}
      {project.auto ? <Care>自動承認は今オンです。使うと、すぐに変わります。</Care> : null}
      <Alert>{error}</Alert>
      <div className="actions">
        <Button tone="primary" disabled={busy || look === null} onClick={() => void use()}>
          この案を使う
        </Button>
      </div>
    </section>
  );
}

export function AdvicePanel({
  project,
  plain,
}: {
  project: ProjectView;
  plain: boolean;
}): ReactNode {
  const { advice, id, name } = project;
  const tool = useToolName();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [text, setText] = useDraft(`advice:${id}`);
  /** 画面で直した案。どの返事の案を直したものか */
  const [edited, setEdited] = useState<{ of: string; plan: Plan } | null>(null);
  const thinking = advice?.state === 'thinking';
  const ask = async (): Promise<void> => {
    const plan = edited !== null && edited.of === advice?.id ? edited.plan : (advice?.plan ?? null);
    if ((await action.run('askAdvice', { project: id, text, plan })) !== null) setText('');
  };
  const close = async (): Promise<void> => {
    setOpen(false);
    setText('');
    if (advice !== null) await action.run('closeAdvice', { project: id });
  };
  if (!open && advice === null)
    return (
      <div>
        <Button onClick={() => setOpen(true)}>{tool}に相談して決める</Button>
      </div>
    );
  return (
    <section className="box stack" aria-label={`${tool}に相談`}>
      <h3>{tool}に相談</h3>
      <p className="mut">
        {`「${name}」の範囲と、足すルールの案を${tool}が作ります。案を使うまで、何も変わりません。返事のたびに、利用量を少し使います。`}
      </p>
      {advice === null ? null : (
        <ul className="plain" aria-label="相談の内容">
          {advice.talk.map(({ who, text: said }, i) => (
            <li key={i}>
              <strong>{who === 'me' ? 'あなた' : tool}</strong>
              <p className="lines">{said}</p>
            </li>
          ))}
        </ul>
      )}
      {thinking ? <output>{tool}が考えています…</output> : null}
      {advice?.state === 'failed' ? <Alert>{advice.why}</Alert> : null}
      {advice !== null && !thinking && advice.plan !== null ? (
        <PlanEditor
          key={advice.id}
          project={project}
          plan={advice.plan}
          plain={plain}
          onEdit={(plan) => setEdited({ of: advice.id, plan })}
          onUsed={() => void close()}
        />
      ) : null}
      {thinking ? null : (
        <Field
          label={advice === null ? 'どう進めたいか、何が心配か' : '続けて話す'}
          rows={3}
          value={text}
          onChange={setText}
          hint="例: テストとファイルの整理は任せたい。外への通信は心配。"
          error={action.errorOf('text')}
        />
      )}
      <Alert>{action.general(['text'])}</Alert>
      <div className="actions">
        {thinking ? null : (
          <Button
            tone={(advice?.plan ?? null) === null ? 'primary' : 'plain'}
            disabled={action.busy || text.trim() === ''}
            onClick={() => void ask()}
          >
            {advice === null ? '相談する' : '続けて相談する'}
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
