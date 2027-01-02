// 詳細の「ターミナル」。フォルダを選んで開き、自分でコマンドを実行する。
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { HOME_NAME } from '../../shared/places.ts';
import type { ProjectView, TermView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Care, ConfirmDialog, IconButton, PathText } from '../common/parts.tsx';
import { TermScreen } from './TermScreen.tsx';
import { termNames } from './term-names.ts';

/** プロジェクトのフォルダを選んだ時の値 */
export const HOME = '';

export const termsOf = (view: View, project: ProjectView): TermView[] =>
  view.terms.filter((t) => t.project === project.id);

export function Terms({
  view,
  project,
  picked,
  focus,
  shell: chosen,
  place,
  onPick,
  onShell,
  onPlace,
}: {
  view: View;
  project: ProjectView;
  /** 選んだターミナル。なければ、いちばん新しいもの */
  picked: string | null;
  /** 選んだターミナルを出した時に、キーボードの位置をそこへ移す */
  focus: boolean;
  /** 選んだシェル。なければ、初めのもの */
  shell: string | null;
  /** 選んだワークスペース。空なら、プロジェクトのフォルダ */
  place: string;
  onPick: (id: string | null) => void;
  onShell: (name: string) => void;
  onPlace: (place: string) => void;
}): ReactNode {
  const action = useAction();
  const terms = termsOf(view, project);
  const names = termNames(terms, view.shells[0]);
  const shell = view.shells.find((s) => s === chosen) ?? view.shells[0] ?? null;
  const places = view.places.filter((p) => p.project === project.id);
  const at = places.find((p) => p.id === place);
  const now = terms.find((t) => t.id === picked) ?? terms.at(-1);
  const open = async (): Promise<void> => {
    const made = await action.run('openTerm', {
      project: project.id,
      place: at?.id ?? null,
      shell,
    });
    if (made !== null) onPick(made.id);
  };
  const box = useRef<HTMLElement>(null);
  /** 閉じるかを確かめているターミナル */
  const [asking, setAsking] = useState<TermView | null>(null);
  /** ここで閉じた。なくなったら、キーボードの位置を決める */
  const closed = useRef<string | null>(null);
  const close = async (id: string): Promise<void> => {
    closed.current = id;
    const ok = await action.run('closeTerm', { id });
    setAsking(null);
    if (ok === null) closed.current = null;
  };
  useEffect(() => {
    if (closed.current === null || asking !== null || terms.some((t) => t.id === closed.current))
      return;
    closed.current = null;
    // 残りがあれば、今見ているものの名前へ。なければ、開くボタンへ
    const at = box.current;
    (
      at?.querySelector<HTMLElement>('.term-tabs .tab[aria-pressed="true"]') ??
      at?.querySelector<HTMLElement>('.term-open .button')
    )?.focus();
  }, [terms, asking]);
  return (
    <section className="terms" aria-label="ターミナル" ref={box}>
      <div className="stack">
        <div className="term-open">
          <label className="send-to">
            開くフォルダ
            <select value={at?.id ?? HOME} onChange={(e) => onPlace(e.target.value)}>
              <option value={HOME}>{HOME_NAME}</option>
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <p className="mut small-text">
            <PathText>{at?.dir ?? project.dir}</PathText>
          </p>
          <label className="send-to">
            シェル
            <select value={shell ?? ''} onChange={(e) => onShell(e.target.value)}>
              {view.shells.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <Button
            small
            tone={now === undefined ? 'primary' : 'plain'}
            disabled={action.busy}
            onClick={() => void open()}
          >
            ターミナルを開く
          </Button>
        </div>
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
                  onClick={() => (t.over === null ? setAsking(t) : void close(t.id))}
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
      {now === undefined ? null : (
        <TermScreen key={now.id} term={now} focus={focus && now.id === picked} />
      )}
      <p className="mut small-text">
        自分で操作する{now === undefined ? 'ターミナル' : now.shell}
        です。打ったコマンドは、確認なしでこのPCで動きます。許可のルールと自動承認は、セッションのコマンドにだけ効きます。Shift+F6で、「依頼と作業」の一覧へ移ります。ターミナルは開いたまま残ります。
      </p>
      {asking === null ? null : (
        <ConfirmDialog
          title={`ターミナル「${names.get(asking.id) ?? ''}」を閉じますか？`}
          action="ターミナルを閉じる"
          danger
          busy={action.busy}
          onYes={() => void close(asking.id)}
          onClose={() => setAsking(null)}
        >
          <p>中で動いているコマンドも終わります。</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
