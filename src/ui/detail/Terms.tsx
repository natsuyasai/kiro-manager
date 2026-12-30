// 詳細の「ターミナル」。フォルダを選んで開き、自分でコマンドを実行する。
import { SquareTerminal, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { HOME_NAME } from '../../shared/places.ts';
import type { ProjectView, TermView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Care, IconButton, PathText } from '../common/parts.tsx';
import { TermScreen } from './TermScreen.tsx';
import { termNames } from './term-names.ts';

/** プロジェクトのフォルダを選んだ時の値 */
const HOME = '';

export const termsOf = (view: View, project: ProjectView): TermView[] =>
  view.terms.filter((t) => t.project === project.id);

export function Terms({
  view,
  project,
  picked,
  onPick,
}: {
  view: View;
  project: ProjectView;
  /** 選んだターミナル。なければ、いちばん新しいもの */
  picked: string | null;
  onPick: (id: string | null) => void;
}): ReactNode {
  const action = useAction();
  const [place, setPlace] = useState(HOME);
  const terms = termsOf(view, project);
  const names = termNames(terms);
  const places = view.places.filter((p) => p.project === project.id);
  const at = places.find((p) => p.id === place);
  const now = terms.find((t) => t.id === picked) ?? terms.at(-1);
  const open = async (): Promise<void> => {
    const made = await action.run('openTerm', { project: project.id, place: at?.id ?? null });
    if (made !== null) onPick(made.id);
  };
  return (
    <section className="terms" aria-label="ターミナル">
      <div className="stack">
        <div className="term-open">
          <label className="send-to">
            開くフォルダ
            <select value={at?.id ?? HOME} onChange={(e) => setPlace(e.target.value)}>
              <option value={HOME}>{HOME_NAME}</option>
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <Button
            small
            tone={now === undefined ? 'primary' : 'plain'}
            disabled={action.busy}
            onClick={() => void open()}
          >
            <SquareTerminal size={16} aria-hidden="true" />
            ターミナルを開く
          </Button>
        </div>
        <p className="mut small-text">
          <PathText>{at?.dir ?? project.dir}</PathText>
        </p>
        <Alert>{action.error}</Alert>
        {terms.length === 0 ? null : (
          <ul className="plain term-tabs">
            {terms.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="tab"
                  aria-pressed={t === now}
                  title={`${t.dir}（${t.shell}）`}
                  onClick={() => onPick(t.id)}
                >
                  {names.get(t.id)}
                </button>
                <IconButton
                  label={`ターミナル「${names.get(t.id) ?? ''}」を閉じる`}
                  onClick={() => void action.run('closeTerm', { id: t.id })}
                >
                  <X size={16} aria-hidden="true" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        {now === undefined || now.over === null ? null : (
          <Care>シェルが終わりました（終了コード {now.over}）。</Care>
        )}
      </div>
      {now === undefined ? null : <TermScreen key={now.id} term={now} focus={now.id === picked} />}
      <p className="mut small-text">
        自分で操作する{now === undefined ? 'ターミナル' : now.shell}
        です。打ったコマンドは、確認なしでこのPCで動きます。許可のルールと自動承認は、Kiroにだけ効きます。
      </p>
    </section>
  );
}
