// ワークスペースを続けて追加する窓。プロジェクトを作った後、ツリー、会話の案内、プロジェクト設定から開く。
import { Check, Folder } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { foldName } from '../../shared/names.ts';
import type { FolderItem, Look, PlaceInput, ProjectView, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { FolderField } from '../common/FolderField.tsx';
import { sampleDir } from '../common/host.ts';
import { Alert, Button, FormDialog } from '../common/parts.tsx';
import { Structure } from '../common/Structure.tsx';
import { useTool } from '../common/tool.tsx';
import { inputOf, PlaceFields, WhatChanges } from './PlaceFields.tsx';

export function AddPlacesDialog({
  view,
  project,
  onClose,
}: {
  view: View;
  project: ProjectView;
  onClose: () => void;
}): ReactNode {
  const tool = useTool();
  const search = useAction();
  const action = useAction();
  const { run: findNear } = useAction();
  const [near, setNear] = useState<readonly FolderItem[]>([]);
  const [dir, setDir] = useState('');
  const [look, setLook] = useState<Look | null>(null);
  const [input, setInput] = useState<PlaceInput | null>(null);
  /** 今、追加し終えたフォルダの名前 */
  const [added, setAdded] = useState<string | null>(null);
  const said = useRef<HTMLOutputElement>(null);
  // 押したボタンは消えるので、追加した知らせへ移って読み上げる
  useEffect(() => {
    if (added !== null) said.current?.focus();
  }, [added]);
  const box = useRef<HTMLElement>(null);
  // 調べた結果と追加のボタンが、図に押されて窓の下に隠れないようにする
  useEffect(() => {
    if (look !== null) box.current?.scrollIntoView({ block: 'start' });
  }, [look]);
  const { id } = project;
  const places = view.places.filter((p) => p.project === id);
  useEffect(() => {
    let left = false;
    const find = async (): Promise<void> => {
      const found = await findNear('nearby', { project: id });
      if (!left && found !== null) setNear(found.items);
    };
    void find();
    return () => {
      left = true;
    };
  }, [findNear, id]);
  const used = new Set(places.map((p) => foldName(p.dir)));
  const rest = near.filter((f) => !used.has(foldName(f.dir)));
  const show = (at: string, found: Look | null): void => {
    setDir(at);
    setLook(found);
    setInput(found === null ? null : inputOf(found));
  };
  const check = async (at: string): Promise<void> => {
    show(at, null);
    setAdded(null);
    const found = await search.run('look', { project: id, dir: at });
    show(at, found);
  };
  const add = async (): Promise<void> => {
    if (look === null || input === null) return;
    const args = { project: id, dir: look.dir, ...input };
    if ((await action.run('addPlace', args)) === null) return;
    show('', null);
    setAdded(input.name);
  };
  const waiting = dir.trim() !== '';
  const count = places.length;
  return (
    <FormDialog
      title={`「${project.name}」にワークスペースを追加`}
      action={null}
      leave="閉じる"
      losing={{
        text: `閉じても、「${dir}」は追加されません。`,
        yes: '追加せずに閉じる',
        no: '追加に戻る',
      }}
      more={
        <span className={waiting ? '' : 'mut'}>
          {waiting
            ? `「${dir}」は、まだ追加していません。${look === null ? '「フォルダを確認」に進んでください。' : '上の枠の中のボタンで追加します。'}`
            : count === 0
              ? 'まだ追加していません。後からでも追加できます。'
              : `ワークスペースを${count}つ追加してあります。`}
        </span>
      }
      ready={waiting}
      busy={search.busy || action.busy}
      dirty={waiting}
      onSubmit={() => void (look === null ? check(dir) : add())}
      onClose={onClose}
    >
      <Structure dir={project.dir} disk={project.disk} places={places} />
      {added === null ? null : (
        <output ref={said} className="added" tabIndex={-1}>
          <Check size={16} aria-hidden="true" />「{added}
          」を追加しました。続けて、別のフォルダも追加できます。
        </output>
      )}
      <section ref={box} className="box stack" aria-label="追加するフォルダ">
        <h3>追加するフォルダ</h3>
        {look === null ? (
          <p>
            作業をするフォルダを選びます。frontendとbackendのように、別々のフォルダをいくつでも追加できます。それぞれのフォルダにある
            {tool.name}
            の設定フォルダ（{tool.folder}）を、その作業の{tool.name}が読み込みます。
          </p>
        ) : null}{' '}
        {rest.length === 0 ? null : (
          <section className="stack" aria-label="近くのフォルダ">
            <h4>近くのフォルダ</h4>
            <div className="actions">
              {rest.map((f) => (
                <Button
                  key={f.dir}
                  disabled={search.busy || action.busy}
                  onClick={() => void check(f.dir)}
                >
                  <Folder size={16} aria-hidden="true" />
                  {f.name}
                </Button>
              ))}
            </div>
          </section>
        )}
        <FolderField
          label={`フォルダのパス（例: ${sampleDir('api')}）`}
          value={dir}
          start={project.dir}
          onChange={(v) => show(v, null)}
          onPick={(v) => void check(v)}
          error={search.error ?? action.errorOf('dir')}
        />
        {look === null || input === null ? null : (
          <>
            <WhatChanges mode={look.git === null ? 'plain' : 'worktree'} place={look} />
            <ul className="notes">
              {look.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <PlaceFields place={look} value={input} onChange={setInput} action={action} />
          </>
        )}
        <Alert>{action.general(['dir', 'name', 'base'])}</Alert>
        <div className="actions">
          <Button type="submit" tone="primary" disabled={!waiting || search.busy || action.busy}>
            {look === null ? 'フォルダを確認' : 'このフォルダの使用を許可して追加'}
          </Button>
        </div>
      </section>
    </FormDialog>
  );
}
