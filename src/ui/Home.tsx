// すべてのプロジェクトの「あなたの番」と、プロジェクトの一覧。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { folderOf, folderProblem, labelProblem, suggestFolder } from '../shared/names.ts';
import type { ProjectView, View } from '../shared/types.ts';
import { useAction } from './client.ts';
import { Alert, Button, Elapsed, Field, StatusChip } from './parts.tsx';
import type { Selected } from './select.ts';

export type OpenProject = (project: string, picked: Selected | null) => void;

function NewProject({ view, onOpen }: { view: View; onOpen: OpenProject }): ReactNode {
  const action = useAction();
  const [name, setName] = useState('');
  /** 自分で書いたフォルダ名。nullの間は、表示名に合わせて案を作り続ける */
  const [written, setWritten] = useState<string | null>(null);
  const names = view.projects.map((p) => p.name);
  const folders = view.projects.map((p) => folderOf(p.dir));
  const folder = written ?? (name.trim() === '' ? '' : suggestFolder(name, folders));
  // 書いている途中の空欄は、まだ誤りとして出さない
  const problem = name === '' ? null : labelProblem(name, names);
  const badFolder = folder === '' && written === null ? null : folderProblem(folder, folders);
  const ready = name !== '' && problem === null && badFolder === null;
  const make = async (): Promise<void> => {
    const r = await action.run('newProject', { name, folder });
    if (r !== null) onOpen(r.id, null);
  };
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void make();
      }}
    >
      <h2>新しいプロジェクト</h2>
      <Field
        label="表示名"
        value={name}
        onChange={setName}
        hint="この道具の中で見せる名前です。後からいつでも変えられます。"
        error={problem ?? action.errorOf('name')}
      />
      <Field
        label="フォルダ名"
        value={folder}
        onChange={setWritten}
        hint={`${view.settings.root} の中に作ります。すでにあれば、中身を変えずに使います。`}
        error={badFolder ?? action.errorOf('folder')}
      />
      <Alert>{action.general(['name', 'folder'])}</Alert>
      <div className="actions">
        <Button type="submit" disabled={action.busy || !ready}>
          作って開く
        </Button>
      </div>
    </form>
  );
}

function State({ project, turns }: { project: ProjectView; turns: number }): ReactNode {
  if (turns > 0) return <StatusChip tone="you">あなたの番 {turns}</StatusChip>;
  const live = project.live + (project.main === 'running' ? 1 : 0);
  if (live > 0) return <StatusChip tone="run">{live}つ動いている</StatusChip>;
  return <StatusChip tone="end">待機中</StatusChip>;
}

export function Home({ view, onOpen }: { view: View; onOpen: OpenProject }): ReactNode {
  return (
    <div className="page">
      <section className="stack" aria-label="あなたの番">
        <h1 tabIndex={-1} data-turn>
          あなたの番 <span className="mut">{view.turns.length}</span>
        </h1>
        {view.turns.length === 0 ? <p>いまはありません。</p> : null}
        <ul className="plain">
          {view.turns.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className="item wide"
                onClick={() => onOpen(t.project, t.task ?? 'main')}
              >
                <span className="row">
                  <StatusChip tone="you">{t.label}</StatusChip>
                  <b>{t.projectName}</b>
                  <span className="mut">
                    <Elapsed since={t.since} />
                  </span>
                </span>
                <span className="one-line">{t.title}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="stack" aria-label="プロジェクト">
        <h2>プロジェクト</h2>
        <ul className="plain">
          {view.projects.map((p) => (
            <li key={p.id}>
              <button type="button" className="item wide" onClick={() => onOpen(p.id, null)}>
                <span className="row">
                  <b>{p.name}</b>
                  <State project={p} turns={view.turns.filter((t) => t.project === p.id).length} />
                </span>
                <span className="mut one-line">{p.dir}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <NewProject view={view} onOpen={onOpen} />
    </div>
  );
}
