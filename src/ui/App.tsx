import { LogOut, SunMoon, Workflow } from 'lucide-react';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { View } from '../shared/types.ts';
import { ClientContext, Refused } from './client.ts';
import type { Client } from './client.ts';
import { Conversation } from './Conversation.tsx';
import { Home } from './Home.tsx';
import type { OpenProject } from './Home.tsx';
import { Button, ConfirmDialog } from './parts.tsx';
import { ProjectSettings } from './Places.tsx';
import { nextTurn, openNow, turnsOf } from './select.ts';
import type { Selected } from './select.ts';
import { SettingsPage } from './SettingsPage.tsx';
import { Stage } from './Stage.tsx';
import { Tree } from './Tree.tsx';

const RETRY_MS = 2000;

/** 管理役から知らせを受け取り続ける。切れたら、つながるまで試す */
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
            : '道具とつながりません。黒い画面が閉じていないか確かめてください。',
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

type Page = 'home' | 'work' | 'places' | 'settings';

function ProjectPage({
  view,
  id,
  picked,
  onPick,
  onOpen,
  toggled,
  onToggle,
  refresh,
}: {
  view: View;
  id: string;
  picked: Selected | null;
  onPick: (picked: Selected | null) => void;
  onOpen: OpenProject;
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (id: string, open: boolean) => void;
  refresh: () => void;
}): ReactNode {
  const heading = useRef<HTMLHeadingElement>(null);
  const answered = useRef(false);
  const project = view.projects.find((p) => p.id === id);
  const now = openNow(view, id, picked);
  const turn = turnsOf(view, id).find((t) => (t.task ?? 'main') === now)?.id ?? '';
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
  if (project === undefined) {
    return (
      <p className="page">このプロジェクトは一覧にありません。上の「すべて」から選んでください。</p>
    );
  }
  const next = nextTurn(view, id, now);
  return (
    <div className="columns">
      <Tree
        view={view}
        project={id}
        now={now}
        toggled={toggled}
        onToggle={onToggle}
        onOpen={onOpen}
      />
      <main className="stage">
        <div className="stage-body">
          <Stage view={view} project={project} now={now} onDone={done} headingRef={heading} />
          {next === undefined || turn !== '' ? null : (
            <div className="actions">
              <Button onClick={() => onPick(next.task ?? 'main')}>
                次のあなたの番を開く: {next.title}
              </Button>
            </div>
          )}
        </div>
      </main>
      <Conversation key={id} view={view} project={project} />
    </div>
  );
}

function useTheme(): () => void {
  return () => {
    const root = document.documentElement;
    const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    const next = (root.dataset['theme'] ?? system) === 'dark' ? 'light' : 'dark';
    root.dataset['theme'] = next;
    localStorage.setItem('km-theme', next);
  };
}

/** F6で「あなたの番」の見出しへ移る */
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

/** 新しく「あなたの番」が来たら、題名と読み上げで伝える */
function Announcer({ count }: { count: number }): ReactNode {
  useEffect(() => {
    document.title = `${count > 0 ? `（${count}）` : ''}Kiroセッション管理`;
  }, [count]);
  return <output className="sr">{count > 0 ? `あなたの番が${count}件あります` : ''}</output>;
}

export function App({ start = 'home' }: { start?: Page }): ReactNode {
  const client = useContext(ClientContext);
  const [page, setPage] = useState<Page>(start);
  const [project, setProject] = useState('');
  const [picked, setPicked] = useState<Selected | null>(null);
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [quitting, setQuitting] = useState(false);
  const [over, setOver] = useState(false);
  const { view, lost, refresh } = useView(client, project);
  const toggleTheme = useTheme();
  useTurnKey();
  const open: OpenProject = (id, pick) => {
    setProject(id);
    setPicked(pick);
    setPage('work');
  };
  const quit = async (): Promise<void> => {
    await client.do('quit', {}).catch(() => undefined);
    setOver(true);
  };
  if (over) {
    return (
      <main className="page">
        <h1>終わりました</h1>
        <p>この画面は閉じてかまいません。</p>
      </main>
    );
  }
  const current = view?.projects.find((p) => p.id === project);
  // 別のプロジェクトを開いた直後は、前のプロジェクトの内容を見せない
  const ready =
    view !== null && (page !== 'work' || view.tasks.every((t) => t.project === project));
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
    <div className="app">
      <header className="bar">
        <span className="brand">
          <Workflow size={20} aria-hidden="true" />
          Kiroセッション管理
        </span>
        {view?.practice === true ? (
          <span className="badge">練習: Kiroは使いません</span>
        ) : view?.sample === true ? (
          <span className="badge">見本の場所</span>
        ) : null}
        <nav aria-label="画面">
          {tab(
            'home',
            <>
              すべて
              {view !== null && view.turns.length > 0 ? (
                <b className="count">{view.turns.length}</b>
              ) : null}
            </>,
          )}
          {current === undefined ? null : (
            <>
              {tab('work', current.name)}
              {tab('places', '場所と名前')}
            </>
          )}
          {tab('settings', '設定')}
        </nav>
        <span className="far" />
        <Button tone="quiet" small onClick={toggleTheme}>
          <SunMoon size={16} aria-hidden="true" />
          明暗
        </Button>
        <Button tone="quiet" small onClick={() => setQuitting(true)}>
          <LogOut size={16} aria-hidden="true" />
          終了
        </Button>
      </header>
      <Announcer count={view?.turns.length ?? 0} />
      {lost === null ? null : (
        <div className="lost" role="alert">
          <p>
            <b>{lost}</b> 書きかけの文は、この画面に残っています。
          </p>
          <Button small onClick={refresh}>
            つなぎ直す
          </Button>
        </div>
      )}
      {!ready ? (
        <p className="page mut">{lost === null ? '読み込んでいます。' : ''}</p>
      ) : page === 'home' ? (
        <main>
          <Home view={view} onOpen={open} />
        </main>
      ) : page === 'settings' ? (
        <main>
          <SettingsPage view={view} />
        </main>
      ) : page === 'places' && current !== undefined ? (
        <main>
          <ProjectSettings
            key={project}
            view={view}
            project={current}
            onGone={() => setPage('home')}
          />
        </main>
      ) : (
        <ProjectPage
          key={project}
          view={view}
          id={project}
          picked={picked}
          onPick={setPicked}
          onOpen={open}
          toggled={toggled}
          onToggle={(id, isOpen) => setToggled((m) => new Map(m).set(id, isOpen))}
          refresh={refresh}
        />
      )}
      {quitting ? (
        <ConfirmDialog
          title="この道具を終わりますか？"
          action="終わる"
          onClose={() => setQuitting(false)}
          onYes={() => void quit()}
        >
          <p>
            Kiroも止まります。動いている作業は「停止」になり、次に開いた時に続きから再開できます。
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
