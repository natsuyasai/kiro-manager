// フォルダの、ツールの設定フォルダ（.kiro や .claude）にある、エージェント、スキル、保存した指示を選ぶ部品。
import { BookOpen } from 'lucide-react';
import { useContext, useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { KIT_LABEL, textOf } from '../../shared/kit.ts';
import type { KitItem } from '../../shared/kit.ts';
import { TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import { ClientContext, messageOf, useAction } from './client.ts';
import { useTool } from './tool.tsx';
import { Alert, Button, Care, IconButton, Modal } from './parts.tsx';

interface Loaded {
  /** 読み終わるまではnull */
  items: readonly KitItem[] | null;
  error: string | null;
}

/** 開いた時に、今のフォルダから読む。覚えておくと、直した内容が出なくなる */
function useKit(project: string): Loaded {
  const client = useContext(ClientContext);
  const [loaded, setLoaded] = useState<Loaded & { of: string }>({
    items: null,
    error: null,
    of: '',
  });
  useEffect(() => {
    let left = false;
    const read = (): void => {
      client.do('kit', { project }).then(
        ({ items }) => left || setLoaded({ items, error: null, of: project }),
        (e: unknown) => left || setLoaded({ items: [], error: messageOf(e), of: project }),
      );
    };
    read();
    // エディターでファイルを足して戻ってきたら、読み直す
    window.addEventListener('focus', read);
    return () => {
      left = true;
      window.removeEventListener('focus', read);
    };
  }, [client, project]);
  return loaded.of === project ? loaded : { items: null, error: null };
}

export interface AgentTarget {
  /** 「メインセッション」か、ワークスペースの名前 */
  name: string;
  project: string;
  /** メインセッションならnull */
  place: string | null;
  agent: string | undefined;
  /** そこで使うツール。標準の名前と、定義を置くフォルダが決まる */
  tool: ToolId;
}

/** エージェントを選ぶ欄の説明 */
export const agentHint = (tool: ToolId): string => {
  const { name, kit, agentOnce } = TOOLS[tool];
  return `フォルダの ${kit.agents} にある定義で進めます。変更は、次の応答から効きます。${
    agentOnce
      ? `${name}では、会話の途中でエージェントを変えられないため、変えた後は、記録を引き継いだ新しいセッションで進めます。`
      : ''
  }`;
};

/**
 * 会話を進めるエージェントを選ぶ欄。詳細と、プロジェクト設定で使う。選ぶと、すぐに保存する。
 * フォルダに定義がなければ、見出しも含めて何も出さない。ツールがエージェントを選べない時は、呼ぶ側で出さない
 */
export function AgentPicker({
  target: { name, project, place, agent = '', tool },
  headed = false,
}: {
  target: AgentTarget;
  /** 見出しを付けて、1つの項目にする */
  headed?: boolean;
}): ReactNode {
  const id = useId();
  const { name: toolName, kit } = TOOLS[tool];
  const action = useAction();
  const { items, error } = useKit(project);
  const all = (items ?? []).filter((i) => i.kind === 'agent' && i.place === place);
  if (items === null || (all.length === 0 && agent === '' && error === null)) return null;
  const now = all.find((i) => i.name === agent);
  const problem =
    agent === '' || error !== null
      ? ''
      : (now?.bad ?? `フォルダの ${kit.agents} に、定義がありません。`);
  const usable = all.filter((i) => i.bad === '' || i.name === agent);
  const blocked = all.filter((i) => !usable.includes(i));
  const body = (
    <>
      {error === null ? null : <Alert>エージェントの一覧を読み込めませんでした。{error}</Alert>}
      <select
        aria-label={`${name}のエージェント`}
        aria-describedby={`${id}-hint`}
        value={agent}
        disabled={action.busy}
        onChange={(e) => void action.run('setAgent', { project, place, agent: e.target.value })}
      >
        <option value="">{toolName}の標準</option>
        {agent !== '' && now === undefined ? <option value={agent}>{agent}</option> : null}
        {usable.map((i) => (
          <option key={i.name} value={i.name}>
            {i.name}
          </option>
        ))}
      </select>
      {now === undefined || now.about === '' ? null : <p>{now.about}</p>}
      {problem === '' ? null : <Care>{problem}このままでは、次の応答を始めずに停止します。</Care>}
      {now === undefined || now.care === '' ? null : <Care>{now.care}</Care>}
      {blocked.map((i) => (
        <p key={i.name} className="mut">
          「{i.name}」は選べません。{i.bad}
        </p>
      ))}
      <Alert>{action.error}</Alert>
      <p id={`${id}-hint`} className="hint">
        {agentHint(tool)}
      </p>
    </>
  );
  return headed ? (
    <section className="stack" aria-label="エージェント">
      <h3>エージェント</h3>
      {body}
    </section>
  ) : (
    <div className="stack">{body}</div>
  );
}

function KitList({
  project,
  onPick,
}: {
  project: string;
  onPick: (item: KitItem) => void;
}): ReactNode {
  const { name, folder, kit } = useTool();
  const { items, error } = useKit(project);
  const all = (items ?? []).filter((i) => i.kind !== 'agent');
  if (items === null) return <output className="mut">フォルダを確認しています…</output>;
  return (
    <>
      <Alert>{error}</Alert>
      {all.length > 0 || error !== null ? null : (
        <p>
          まだありません。フォルダの <code>{kit.prompts}</code> に置いた文章と、
          <code>{kit.skills[0]}</code> に置いたスキルが、ここに出ます（{folder} は、{name}
          の設定フォルダです）。
        </p>
      )}
      {(['prompt', 'skill'] as const).map((kind) => {
        const some = all.filter((i) => i.kind === kind);
        return some.length === 0 ? null : (
          <section key={kind} className="stack" aria-label={KIT_LABEL[kind]}>
            <h3>{KIT_LABEL[kind]}</h3>
            <ul className="kit">
              {some.map((i) => (
                <li key={`${i.where} ${i.place ?? ''} ${i.name}`}>
                  <div>
                    <b>{i.name}</b> <span className="mut">{i.where}</span>
                    {i.about === '' ? null : <p className="mut">{i.about}</p>}
                  </div>
                  <Button
                    small
                    label={`${i.where}の${i.name}を入力欄に入れる`}
                    onClick={() => onPick(i)}
                  >
                    入力欄に入れる
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/** 入力欄の横のボタン。選んだものは文として入り、送る前に直せる */
export function KitButton({
  project,
  onInsert,
}: {
  project: string;
  onInsert: (text: string) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton label="保存した指示やスキルを使う" onClick={() => setOpen(true)}>
        <BookOpen size={16} aria-hidden="true" />
      </IconButton>
      {open ? (
        <Modal title="保存した指示とスキル" onClose={() => setOpen(false)}>
          <KitList
            project={project}
            onPick={(item) => {
              setOpen(false);
              onInsert(textOf(item));
            }}
          />
          <div className="actions end">
            <Button onClick={() => setOpen(false)}>閉じる</Button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
