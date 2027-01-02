// 許可のルール。アプリ設定では全体の、プロジェクト設定ではそのプロジェクトだけのルールを決める。
import { useCallback, useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import {
  EFFECT_LABEL,
  FILE_LABEL,
  isTarget,
  NO_RULES,
  patternsOf,
  ruleName,
  ruleProblem,
  TARGET_LABEL,
} from '../../shared/rules.ts';
import type {
  Rule,
  RuleBody,
  RuleEffect,
  RuleFile,
  RulePreview,
  RuleTarget,
  RuleTrial,
  View,
} from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { appTool } from '../common/tool.tsx';
import { TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import {
  Alert,
  Button,
  Care,
  ConfirmDialog,
  Field,
  Fold,
  FormDialog,
  PathText,
  StatusChip,
} from '../common/parts.tsx';
import type { ChipTone } from '../common/parts.tsx';
import { APP_PARTS, PROJECT_PARTS } from './Groups.tsx';

type Home = string | null;

const EFFECTS: readonly [RuleEffect, string][] = [
  ['allow', '確認せずに実行します。自動承認がオフでも通します。'],
  ['ask', '自動承認がオンでも、毎回確認します。'],
  ['deny', '確認せずに拒否します。ほかのどのルールより強く効きます。'],
];
const TONE: Record<RuleEffect, ChipTone> = { allow: 'ok', ask: 'you', deny: 'ng' };
const TARGETS = Object.keys(TARGET_LABEL).filter(isTarget);
/** 1つずつ試せる操作 */
const TRIABLE: readonly [RuleTarget, string][] = [
  ['shell', '試すコマンド'],
  ['fs_read', '読み取るファイル'],
  ['fs_write', '書き込むファイル'],
  ['web_fetch', '取得するURL'],
];
/** 長い一覧は、初めはここまで出す */
const FIRST = 30;

const HINT: Partial<Record<RuleTarget, string>> = {
  shell:
    '1行に1つ書きます。「*」は、何文字にでも合います。例: npm test、git log *。つないだコマンドは、1つずつ当てはめます。',
  fs_read: '1行に1つ書きます。例: docs/**、*.md、~/メモ/**。',
  fs_write: '1行に1つ書きます。例: src/**、*.env、**/*.pem。',
};
const COMMON_HINT = '1行に1つ書きます。';
const EMPTY_HINT = '空にすると、その操作のすべてに当てはまります。';

function TargetSelect({
  value,
  targets,
  onChange,
}: {
  value: RuleTarget;
  targets: readonly RuleTarget[];
  onChange: (target: RuleTarget) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>操作の種類</label>
      <select
        id={id}
        value={value}
        onChange={(e) => {
          if (isTarget(e.target.value)) onChange(e.target.value);
        }}
      >
        {targets.map((t) => (
          <option key={t} value={t}>
            {TARGET_LABEL[t]}
          </option>
        ))}
      </select>
    </div>
  );
}

/** 広すぎる許可で、何が起きるか */
export function Wide({ examples }: { examples: readonly string[] }): ReactNode {
  return (
    <div className="stack">
      <Care>
        次のコマンドも、確認せずに動くようになります。スクリプトの中で行われる操作は、事前に確認できません。
      </Care>
      <ul className="notes">
        {examples.map((e) => (
          <li key={e}>
            <code>{e}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RuleDialog({
  project,
  rule,
  onClose,
}: {
  project: Home;
  /** なければ、新しく足す */
  rule: Rule | null;
  onClose: () => void;
}): ReactNode {
  const action = useAction();
  const name = useId();
  const [target, setTarget] = useState<RuleTarget>(rule?.capability ?? 'shell');
  const [effect, setEffect] = useState<RuleEffect>(rule?.effect ?? 'ask');
  const [match, setMatch] = useState(rule?.match.join('\n') ?? '');
  const [exclude, setExclude] = useState(rule?.exclude.join('\n') ?? '');
  const [wide, setWide] = useState<string[]>([]);
  const body: RuleBody = {
    capability: target,
    effect,
    match: patternsOf(match),
    exclude: patternsOf(exclude),
  };
  const problem = ruleProblem(body);
  const same = rule !== null && ruleName(rule) === ruleName(body);
  /** 書き換えたら、広すぎないかを確かめ直す */
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T): void => {
      set(value);
      setWide([]);
    };
  const save = async (): Promise<void> => {
    const args = { project, id: rule?.id ?? null, rule: body, sure: wide.length > 0 };
    const done = await action.run('saveRule', args);
    if (done === null) return;
    if (done.saved) onClose();
    else setWide(done.wide);
  };
  return (
    <FormDialog
      title={rule === null ? 'ルールを追加' : 'ルールを編集'}
      action={wide.length > 0 ? 'それでも保存' : 'ルールを保存'}
      busy={action.busy}
      ready={problem === null && !same}
      dirty={!same && (rule !== null || match !== '' || exclude !== '')}
      quietEnter
      onClose={onClose}
      onSubmit={() => void save()}
    >
      <fieldset className="choices">
        <legend>効果</legend>
        {EFFECTS.map(([e, text]) => (
          <label key={e}>
            <input
              type="radio"
              name={name}
              aria-label={EFFECT_LABEL[e]}
              checked={effect === e}
              onChange={() => change(setEffect)(e)}
            />
            <span>
              {EFFECT_LABEL[e]}
              <span className="mut"> {text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <TargetSelect value={target} targets={TARGETS} onChange={change(setTarget)} />
      <Field
        label="パターン"
        rows={3}
        value={match}
        onChange={change(setMatch)}
        hint={`${HINT[target] ?? COMMON_HINT}${EMPTY_HINT}`}
        error={problem ?? action.errorOf('match')}
      />
      <Field
        label="除くパターン（任意）"
        rows={2}
        value={exclude}
        onChange={change(setExclude)}
        hint="上のパターンに合っていても、このルールを当てはめないものです。"
      />
      {wide.length === 0 ? null : <Wide examples={wide} />}
      <Alert>{action.general(['match'])}</Alert>
    </FormDialog>
  );
}

/** 1つのルールの中身。編集できる行と、見るだけの行で、同じ形に出す */
function RuleLook({ rule }: { rule: Rule }): ReactNode {
  const { effect, capability, match, exclude, source } = rule;
  return (
    <>
      <p className="row">
        <StatusChip tone={TONE[effect]}>{EFFECT_LABEL[effect]}</StatusChip>
        <span>{TARGET_LABEL[capability]}</span>
      </p>
      <p className="lines">
        {match.length === 0 ? 'すべて' : <code>{match.join('\n')}</code>}
        {exclude.length === 0 ? null : (
          <>
            {'\n除く: '}
            <code>{exclude.join('、')}</code>
          </>
        )}
      </p>
      {source === undefined ? null : (
        <p className="mut">
          {/\.json$/i.test(source) ? 'settings.json' : 'permissions.yaml'}から取り込み
        </p>
      )}
    </>
  );
}

/** プロジェクト設定に出す、アプリ設定のルール。ここでは見るだけ */
function AppRules({ rules }: { rules: readonly Rule[] }): ReactNode {
  const shown = rules.slice(0, FIRST);
  return (
    <Fold title={`アプリ設定のルール（${rules.length}件）`}>
      <section className="stack" aria-label="アプリ設定のルール">
        {rules.length === 0 ? (
          <p>ありません。</p>
        ) : (
          <ul className="plain">
            {shown.map((r) => (
              <li key={r.id} className="box">
                <RuleLook rule={r} />
              </li>
            ))}
          </ul>
        )}
        <p className="hint">
          {shown.length === rules.length ? '' : `ほかに${rules.length - shown.length}件あります。`}
          ここでは見るだけです。変える時は、「アプリ設定」の「{APP_PARTS.rules}」で編集します。
        </p>
      </section>
    </Fold>
  );
}

function RuleRow({
  project,
  rule,
  onEdit,
}: {
  project: Home;
  rule: Rule;
  onEdit: () => void;
}): ReactNode {
  const action = useAction();
  const [dropping, setDropping] = useState(false);
  const { effect } = rule;
  const drop = async (): Promise<void> => {
    setDropping(false);
    await action.run('dropRule', { project, id: rule.id });
  };
  return (
    <li className="box note-row">
      <div>
        <RuleLook rule={rule} />
        <Alert>{action.error}</Alert>
      </div>
      <div className="actions">
        <Button small label={`編集: ${ruleName(rule)}`} disabled={action.busy} onClick={onEdit}>
          編集
        </Button>
        <Button
          small
          label={`削除: ${ruleName(rule)}`}
          disabled={action.busy}
          onClick={() => setDropping(true)}
        >
          削除
        </Button>
      </div>
      {dropping ? (
        <ConfirmDialog
          title="このルールを削除しますか？"
          action="ルールを削除"
          danger={effect !== 'allow'}
          onYes={() => void drop()}
          onClose={() => setDropping(false)}
        >
          <p>
            <code>{ruleName(rule)}</code>
          </p>
          {effect === 'allow' ? null : (
            <Care>
              削除すると、今まで{EFFECT_LABEL[effect]}
              していた操作が、ほかのルールや自動承認で、止まらずに進むことがあります。
            </Care>
          )}
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

/** 取り込む前に、中身と、使えない項目を見せる */
function ImportDialog({
  project,
  file,
  onClose,
}: {
  project: Home;
  file: string;
  onClose: () => void;
}): ReactNode {
  const { run, busy, error } = useAction();
  const [seen, setSeen] = useState<RulePreview | null>(null);
  const [moved, setMoved] = useState(false);
  const load = useCallback(async (): Promise<RulePreview | null> => {
    return await run('readRules', { project, file });
  }, [run, project, file]);
  useEffect(() => {
    let left = false;
    const first = async (): Promise<void> => {
      const p = await load();
      if (!left) setSeen(p);
    };
    void first();
    return () => {
      left = true;
    };
  }, [load]);
  const count = seen?.rules.length ?? 0;
  const take = async (): Promise<void> => {
    if (seen === null) return;
    const done = await run('importRules', { project, file: seen.file, stamp: seen.stamp });
    if (done === null) return;
    if (!done.changed) onClose();
    else {
      setMoved(true);
      setSeen(await load());
    }
  };
  return (
    <FormDialog
      title={`${/\.json$/i.test(file) ? 'settings.json' : 'permissions.yaml'}の取り込み`}
      action={count === 0 ? null : `${count}件を取り込む`}
      busy={busy}
      ready={count > 0}
      dirty={false}
      onClose={onClose}
      onSubmit={() => void take()}
    >
      <p>
        <PathText>{file}</PathText>
      </p>
      {moved ? <Care>内容が変わったため、読み直しました。もう一度確かめてください。</Care> : null}
      <Alert>{error}</Alert>
      {seen === null ? (
        error === null ? (
          <p className="mut">読み込んでいます…</p>
        ) : null
      ) : seen.bad === '' ? (
        <>
          <p className="mut">
            {project === null ? 'アプリ全体の' : 'このプロジェクトだけの'}
            ルールとしてコピーします。元のファイルは変えません。後で元のファイルが変わっても、もう一度取り込むまで、ルールは変わりません。
          </p>
          {seen.replaces === 0 ? null : (
            <p>前にこのファイルから取り込んだ{seen.replaces}件と入れ替えます。</p>
          )}
          {count === 0 ? <p>取り込めるルールはありません。</p> : null}
          <ul className="plain">
            {seen.rules.map((r) => (
              <li key={ruleName(r)}>
                <code>{ruleName(r)}</code>
              </li>
            ))}
          </ul>
          {seen.unusable.length === 0 ? null : (
            <div className="stack">
              <h3>このアプリで使えない項目（{seen.unusable.length}件）</h3>
              <ul className="notes">
                {seen.unusable.map((u) => (
                  <li key={u.text}>
                    <code>{u.text}</code> <span className="mut">{u.why}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {seen.wide.length === 0 ? null : <Wide examples={seen.wide} />}
        </>
      ) : (
        <Alert>
          {`${seen.bad}。拒否だけが抜け落ちないよう、読めない所のあるファイルは、全体を取り込みません。`}
        </Alert>
      )}
    </FormDialog>
  );
}

const STOP_PUSH = `  - capability: shell
    match: ["git push*"]
    effect: deny`;

function FileRow({ file, onOpen }: { file: RuleFile; onOpen: () => void }): ReactNode {
  return (
    <li className="box stack">
      <p>
        <PathText>{file.file}</PathText>
      </p>
      <p className="mut">{FILE_LABEL[file.state]}</p>
      {file.pushes ? (
        <>
          <Care>
            Kiroの設定で、プッシュが許可されています。このアプリに確認が届かないので、プッシュを止められません。止めるには、このファイルの
            rules: に次を足してください。
          </Care>
          <pre>{STOP_PUSH}</pre>
        </>
      ) : null}
      {file.state === 'gone' ? null : (
        <div className="actions">
          <Button small label={`内容を表示: ${file.file}`} onClick={onOpen}>
            内容を表示
          </Button>
        </div>
      )}
    </li>
  );
}

/** そのツールの許可の設定について、取り込む前に知っておくこと */
const ABOUT_FILES: Record<ToolId, string> = {
  kiro: 'Kiroが自分で持つ許可の設定（permissions.yaml）を、このアプリのルールとして取り込めます。Kiroはワークスペースごとの許可をフォルダ別に持つので、作業用コピーには効かないことがあります。取り込むと、作業用コピーでも使えます。',
  claude:
    'Claude Codeの設定ファイル（settings.json）の permissions にある許可、確認、拒否を、このアプリのルールとして取り込めます。取り込まなくても、Claude Codeは自分の拒否のルールを当てはめ続けます。許可のルールは、取り込むまで、このアプリの確認を省きません。',
};

/** ツールが自分で持つ許可の設定（Kiroのpermissions.yaml、Claude Codeのsettings.json）。見つけたものと、パスを書いたもの */
function ToolFiles({
  project,
  mark,
  id,
}: {
  project: Home;
  mark: string;
  /** アプリで使うツール */
  id: ToolId;
}): ReactNode {
  const tool = TOOLS[id];
  const { run, error } = useAction();
  /** 探している間はnull。探せなかった時もnullのままにして、「見つかりませんでした」とは書かない */
  const [files, setFiles] = useState<RuleFile[] | null>(null);
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let left = false;
    const find = async (): Promise<void> => {
      const r = await run('findRules', { project });
      if (!left && r !== null) setFiles(r.files);
    };
    void find();
    return () => {
      left = true;
    };
  }, [run, project, mark, open]);
  // 前に別のツールのファイルから取り込んでいれば、今のツールの説明とは分けて出す
  const ours = (f: RuleFile): boolean => /\.json$/i.test(f.file) === (id === 'claude');
  const mine = files?.filter(ours) ?? [];
  const others = files?.filter((f) => !ours(f)) ?? [];
  return (
    <section className="stack" aria-label={`${tool.name}の許可の設定`}>
      <h3>{tool.name}の許可の設定</h3>
      <p className="mut">{ABOUT_FILES[id]}</p>
      <Alert>{error}</Alert>
      {files === null ? (
        error === null ? (
          <p className="mut">読み込んでいます…</p>
        ) : null
      ) : mine.length === 0 ? (
        <p>見つかりませんでした。</p>
      ) : (
        <ul className="plain">
          {mine.map((f) => (
            <FileRow key={f.file} file={f} onOpen={() => setOpen(f.file)} />
          ))}
        </ul>
      )}
      {others.length === 0 ? null : (
        <>
          <h4>ほかのツールから取り込んだファイル</h4>
          <p className="mut">取り込んだルールは、{tool.name}で進める間も効きます。</p>
          <ul className="plain">
            {others.map((f) => (
              <FileRow key={f.file} file={f} onOpen={() => setOpen(f.file)} />
            ))}
          </ul>
        </>
      )}
      <Field
        label="ほかのファイルのパス"
        value={typed}
        onChange={setTyped}
        onEnter={() => {
          if (typed.trim() !== '') setOpen(typed);
        }}
        beside={
          <Button disabled={typed.trim() === ''} onClick={() => setOpen(typed)}>
            ファイルを読み込む
          </Button>
        }
      />
      {open === null ? null : (
        <ImportDialog project={project} file={open} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

/** 実行せずに、どう判定されるかを見る */
function TryRule({
  project,
  name,
  mark,
}: {
  project: string;
  /** アプリ設定では、どのプロジェクトで試すかを書く */
  name: string | null;
  /** 判定に使うルールや範囲の今の内容。変わったら、前の判定は見せない */
  mark: string;
}): ReactNode {
  const action = useAction();
  const [target, setTarget] = useState<RuleTarget>('shell');
  const [text, setText] = useState('');
  const [got, setGot] = useState<{ of: string; trial: RuleTrial } | null>(null);
  const label = TRIABLE.find(([t]) => t === target)?.[1] ?? '';
  /** 何について聞いたか。答えが届いた時に、欄やルールが変わっていたら、その答えは見せない */
  const now = [mark, project, target, text].join('\n');
  const result = got?.of === now ? got.trial : null;
  const look = async (): Promise<void> => {
    if (text.trim() === '') return;
    const trial = await action.run('tryRule', { project, target, text });
    setGot(trial === null ? null : { of: now, trial });
  };
  return (
    <section className="stack" aria-label="ルールを試す">
      <h3>ルールを試す</h3>
      <p className="mut">
        実行はしません。{name === null ? 'このプロジェクト' : `プロジェクト「${name}」`}
        のフォルダで求められた時に、どう判定するかを表示します。
      </p>
      <TargetSelect value={target} targets={TRIABLE.map(([t]) => t)} onChange={setTarget} />
      <Field
        label={label}
        value={text}
        onChange={setText}
        onEnter={() => void look()}
        error={action.errorOf('text')}
        beside={
          <Button disabled={action.busy || text.trim() === ''} onClick={() => void look()}>
            判定を表示
          </Button>
        }
      />
      <Alert>{action.general(['text'])}</Alert>
      <output className="stack">
        {result === null ? null : (
          <>
            {name === null ? null : <p className="mut">プロジェクト「{name}」で試した結果</p>}
            <StatusChip tone={TONE[result.effect]}>{EFFECT_LABEL[result.effect]}</StatusChip>
            <ul className="notes">
              {result.why.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </>
        )}
      </output>
    </section>
  );
}

export function RuleSection({
  view,
  project,
  tryIn,
}: {
  view: View;
  /** nullなら、アプリ全体 */
  project: Home;
  /** 試す時に使うプロジェクト。まだなければ空 */
  tryIn: string;
}): ReactNode {
  /** 直しているルール。新しく足す時はnull */
  const [editing, setEditing] = useState<Rule | null | undefined>(undefined);
  const [whole, setWhole] = useState(false);
  const set =
    project === null
      ? view.ruleSet
      : (view.projects.find((p) => p.id === project)?.ruleSet ?? NO_RULES);
  const { rules } = set;
  const shown = whole ? rules : rules.slice(0, FIRST);
  const tried = view.projects.find((p) => p.id === tryIn);
  const mark = JSON.stringify([view.ruleSet, tried?.ruleSet, tried?.range, tried?.auto]);
  const id = appTool(view);
  const tool = { id, ...TOOLS[id] };
  return (
    <section className="stack" aria-label="許可のルール">
      <h2>許可のルール</h2>
      <p className="mut">
        {project === null
          ? 'どのプロジェクトでも使います。'
          : `このプロジェクトだけで使います。アプリ設定のルール（${view.ruleSet.rules.length}件）と合わせて当てはめます。`}
        合うものがいくつもある時は、拒否、確認、許可の順に強く効きます。
        {project === null ? '' : 'アプリ設定で拒否した操作は、ここで許可しても実行しません。'}
        保存すると、次の確認から効きます。
      </p>
      {rules.length === 0 ? (
        <p>まだありません。</p>
      ) : (
        <ul className="plain">
          {shown.map((r) => (
            <RuleRow key={r.id} project={project} rule={r} onEdit={() => setEditing(r)} />
          ))}
        </ul>
      )}
      <div className="actions">
        <Button onClick={() => setEditing(null)}>ルールを追加</Button>
        {shown.length === rules.length ? null : (
          <Button tone="quiet" onClick={() => setWhole(true)}>
            残りの{rules.length - shown.length}件も表示
          </Button>
        )}
      </div>
      {project === null ? null : <AppRules rules={view.ruleSet.rules} />}
      <Fold title="ルールでは変えられないこと">
        <ul className="notes">
          <li>
            プッシュの拒否。自動承認がオフの時も効きます。「プロジェクト設定」の「
            {PROJECT_PARTS.trust}」にある「1つずつ決める」で、プロジェクトごとに変えます。
          </li>
          <li>
            Gitと{tool.name}の設定フォルダ（{tool.folder}
            ）を使う時の確認。許可のルールがあっても確認します。
          </li>
          <li>
            {tool.permits === 'permissions.yaml'
              ? `${tool.name}が自分の設定（permissions.yaml）で許可した操作。このアプリに届かないので、ここのルールは効きません。`
              : `${tool.name}の設定（settings.json）で拒否した操作。ここで許可しても動きません。許可した操作には、ここのルールが先に効きます。`}
          </li>
        </ul>
      </Fold>
      {tried === undefined ? (
        <section className="stack" aria-label="ルールを試す">
          <h3>ルールを試す</h3>
          <p className="hint">
            試すのは、プロジェクトを開いている時にできます。開いているプロジェクトのフォルダで、どう判定するかを表示するためです。
          </p>
        </section>
      ) : (
        <TryRule project={tried.id} name={project === null ? tried.name : null} mark={mark} />
      )}
      <ToolFiles key={id} id={id} project={project} mark={set.sources.map((s) => s.stamp).join()} />
      {editing === undefined ? null : (
        <RuleDialog project={project} rule={editing} onClose={() => setEditing(undefined)} />
      )}
    </section>
  );
}
