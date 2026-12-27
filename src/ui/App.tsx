import { LogOut, Menu, Workflow } from 'lucide-react';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ProjectView, Theme, View } from '../shared/types.ts';
import { AutoBand } from './Auto.tsx';
import { ClientContext, Refused } from './client.ts';
import type { Client } from './client.ts';
import { Conversation } from './Conversation.tsx';
import { NewProjectDialog } from './Dialogs.tsx';
import { Home } from './Home.tsx';
import type { OpenProject } from './Home.tsx';
import { Button, ConfirmDialog, SendKeyContext } from './parts.tsx';
import { ProjectSettings } from './Places.tsx';
import { MAIN, nextTurn, openNow, turnsOf } from './select.ts';
import type { Selected } from './select.ts';
import { SettingsPage } from './SettingsPage.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Stage } from './Stage.tsx';

const RETRY_MS = 2000;

/** このアプリから知らせを受け取り続ける。切れたら、つながるまで試す */
function useView(
  client: Client,
  project: string,
): { view: View | null; lost: string | null; refresh: () => void } {
  const [view, setView] = useState<View | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async (rev?: number): Promise<void> => {
      try {
        const next = await client.view(project, rev, stop.signal);
        if (stop.signal.aborted) return;
        setView(next);
        setLost(null);
        void loop(next.rev);
      } catch (e) {
        if (stop.signal.aborted) return;
        setLost(
          e instanceof Refused
            ? e.message
            : 'アプリとの接続が切れました。コンソールウィンドウが閉じていれば、start.cmd で起動し直してください。',
        );
        // 鍵が違う時は、待っても直らない
        if (!(e instanceof Refused)) timer = setTimeout(() => void loop(), RETRY_MS);
      }
    };
    void loop();
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [client, project, turn]);
  return { view, lost, refresh: useCallback(() => setTurn((n) => n + 1), []) };
}

type Page = 'home' | 'work' | 'project-settings' | 'settings';

function ProjectPage({
  view,
  project,
  now,
  onPick,
  composing,
  refresh,
}: {
  view: View;
  project: ProjectView;
  now: Selected;
  onPick: (picked: Selected | null) => void;
  /** 「新しい依頼」を押した回数。増えたら入力欄へ移る */
  composing: number;
  refresh: () => void;
}): ReactNode {
  const heading = useRef<HTMLHeadingElement>(null);
  const answered = useRef(false);
  const { id } = project;
  const turn = turnsOf(view, id).find((t) => (t.task ?? MAIN) === now)?.id ?? '';
  const shown = `${now} ${turn}`;
  useEffect(() => {
    // 答えた後だけ、次の見出しへ移す。ボタンの上には置かない
    if (!answered.current) return;
    answered.current = false;
    heading.current?.focus();
  }, [shown]);
  const done = useCallback(() => {
    answered.current = true;
    onPick(null);
    refresh();
  }, [onPick, refresh]);
  const next = nextTurn(view, id, now);
  return (
    <>
      <main className="stage">
        <div className="stage-body">
          <Stage
            view={view}
            project={project}
            now={now}
            onDone={done}
            onMain={() => onPick(MAIN)}
            headingRef={heading}
          />
          {next === undefined || turn !== '' ? null : (
            <div className="actions">
              <Button onClick={() => onPick(next.task ?? MAIN)}>
                確認が必要なものを開く: {next.title}
              </Button>
            </div>
          )}
        </div>
      </main>
      <Conversation key={id} view={view} project={project} composing={composing} />
    </>
  );
}

const THEMES: readonly [Theme, string][] = [
  ['light', 'ライト'],
  ['dark', 'ダーク'],
  ['system', 'Windowsに合わせる'],
];

/** 選んだテーマを画面に当てる。systemの時は、OSの設定に任せる */
function useTheme(theme: Theme | undefined): void {
  useEffect(() => {
    if (theme === undefined) return;
    const { dataset } = document.documentElement;
    if (theme === 'system') delete dataset['theme'];
    else dataset['theme'] = theme;
  }, [theme]);
}

/** F6で、確認が必要なものの見出しへ移る */
function useTurnKey(): void {
  useEffect(() => {
    const jump = (e: KeyboardEvent): void => {
      if (e.key !== 'F6') return;
      e.preventDefault();
      document.querySelector<HTMLElement>('[data-turn]')?.focus();
    };
    addEventListener('keydown', jump);
    return () => removeEventListener('keydown', jump);
  }, []);
}

/** 新しく確認が必要になったら、題名と読み上げで伝える */
function Announcer({ count }: { count: number }): ReactNode {
  useEffect(() => {
    document.title = `${count > 0 ? `（${count}）` : ''}Kiroセッション管理`;
  }, [count]);
  return <output className="sr">{count > 0 ? `確認が必要なものが${count}件あります` : ''}</output>;
}

export function App({ start = 'home' }: { start?: Page }): ReactNode {
  const client = useContext(ClientContext);
  const [page, setPage] = useState<Page>(start);
  const [chosen, setProject] = useState('');
  const [picked, setPicked] = useState<Selected | null>(null);
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [composing, setComposing] = useState(0);
  const [adding, setAdding] = useState(false);
  /** 狭い画面で、左の欄を開いている */
  const [listed, setListed] = useState(false);
  const [quitting, setQuitting] = useState(false);
  const [over, setOver] = useState(false);
  const { view, lost, refresh } = useView(client, chosen);
  const project = view?.projects.find((p) => p.id === chosen) ?? view?.projects[0];
  // 何も選んでいない時も、初めのプロジェクトの中身を受け取る
  if (project !== undefined && project.id !== chosen) setProject(project.id);
  useTheme(view?.settings.theme);
  useTurnKey();
  const open: OpenProject = (id, pick) => {
    setProject(id);
    setPicked(pick);
    setPage('work');
    setListed(false);
  };
  const request = (): void => {
    setPicked(MAIN);
    setPage('work');
    setListed(false);
    setComposing((n) => n + 1);
  };
  const quit = async (): Promise<void> => {
    await client.do('quit', {}).catch(() => undefined);
    setOver(true);
  };
  if (over) {
    return (
      <main className="page">
        <h1>アプリを終了しました</h1>
        <p>このタブは閉じてかまいません。もう一度使う時は、start.cmd で起動します。</p>
      </main>
    );
  }
  // 別のプロジェクトを開いた直後は、前のプロジェクトの内容を見せない
  const ready =
    view !== null &&
    (view.projects.length === 0 || view.tasks.every((t) => t.project === project?.id));
  const now = view === null || project === undefined ? MAIN : openNow(view, project.id, picked);
  const tab = (name: Page, text: ReactNode): ReactNode => (
    <button
      type="button"
      className="tab"
      aria-current={page === name ? 'page' : undefined}
      onClick={() => setPage(name)}
    >
      {text}
    </button>
  );
  return (
    <SendKeyContext value={view?.settings.sendKey ?? 'enter'}>
      <div className="app">
        <header className="bar">
          <button
            type="button"
            className="tab menu-button"
            aria-expanded={listed}
            onClick={() => setListed(!listed)}
          >
            <Menu size={16} aria-hidden="true" />
            プロジェクト一覧
          </button>
          <span className="brand">
            <Workflow size={20} aria-hidden="true" />
            Kiroセッション管理
          </span>
          {view?.practice === true ? (
            <span className="badge">練習モード: Kiroは使いません</span>
          ) : view?.sample === true ? (
            <span className="badge">サンプルモード</span>
          ) : null}
          <nav aria-label="ページ">
            {tab(
              'home',
              <>
                ホーム
                {view !== null && view.turns.length > 0 ? (
                  <b className="count">
                    {view.turns.length}
                    <span className="sr">件の確認が必要</span>
                  </b>
                ) : null}
              </>,
            )}
            {project === undefined ? null : (
              <>
                {tab('work', `プロジェクト: ${project.name}`)}
                {tab('project-settings', 'プロジェクト設定')}
              </>
            )}
            <span className="far" />
            {tab('settings', 'アプリ設定')}
          </nav>
          <label className="theme">
            テーマ
            <select
              value={view?.settings.theme ?? 'system'}
              disabled={view === null}
              onChange={(e) => {
                const theme = THEMES.find(([id]) => id === e.target.value)?.[0] ?? 'system';
                void client.do('setTheme', { theme }).catch(() => undefined);
              }}
            >
              {THEMES.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <Button tone="quiet" small onClick={() => setQuitting(true)}>
            <LogOut size={16} aria-hidden="true" />
            アプリを終了
          </Button>
        </header>
        <Announcer count={view?.turns.length ?? 0} />
        {lost === null ? null : (
          <div className="lost" role="alert">
            <p>
              <b>{lost}</b> 入力中の文は、この画面に残っています。
            </p>
            <Button small onClick={refresh}>
              再接続
            </Button>
          </div>
        )}
        {view === null ? null : <AutoBand projects={view.projects} />}
        {view === null ? (
          <p className="page mut">{lost === null ? '読み込んでいます…' : ''}</p>
        ) : (
          <div className={`columns${page === 'work' ? '' : ' two'}${listed ? ' listed' : ''}`}>
            <Sidebar
              view={view}
              ready={ready}
              project={project}
              now={page === 'work' ? now : null}
              toggled={toggled}
              onToggle={(id, isOpen) => setToggled((m) => new Map(m).set(id, isOpen))}
              onOpen={open}
              onSettings={(id) => {
                setProject(id);
                setListed(false);
                setPage('project-settings');
              }}
              onNewRequest={request}
              onNewProject={() => setAdding(true)}
            />
            {!ready ? (
              <main className="stage">
                <p className="mut">読み込んでいます…</p>
              </main>
            ) : page === 'work' && project !== undefined ? (
              <ProjectPage
                key={project.id}
                view={view}
                project={project}
                now={now}
                onPick={setPicked}
                composing={composing}
                refresh={refresh}
              />
            ) : (
              <main>
                {page === 'settings' ? (
                  <SettingsPage view={view} />
                ) : page === 'project-settings' && project !== undefined ? (
                  <ProjectSettings
                    key={project.id}
                    view={view}
                    project={project}
                    onGone={() => setPage('home')}
                    onMade={(task) => open(project.id, task)}
                  />
                ) : (
                  <Home
                    view={view}
                    project={project}
                    onOpen={open}
                    onRequest={request}
                    onNewProject={() => setAdding(true)}
                  />
                )}
              </main>
            )}
          </div>
        )}
        {adding && view !== null ? (
          <NewProjectDialog
            view={view}
            onClose={() => setAdding(false)}
            onMade={(id) => {
              setAdding(false);
              open(id, null);
            }}
          />
        ) : null}
        {quitting ? (
          <ConfirmDialog
            title="アプリを終了しますか？"
            action="終了する"
            onClose={() => setQuitting(false)}
            onYes={() => void quit()}
          >
            <p>
              Kiroも停止します。実行中の作業は「停止中」になり、次に起動した時に続きから再開できます。
            </p>
          </ConfirmDialog>
        ) : null}
      </div>
    </SendKeyContext>
  );
}
