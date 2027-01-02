import { LogOut, PanelLeft, Workflow } from 'lucide-react';
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { APP_NAME } from '../shared/app.ts';
import { pressing } from '../shared/requests.ts';
import { PANE } from '../shared/states.ts';
import { newsOf, rowsOf } from '../shared/tree.ts';
import type { Found, ProjectView, Theme, View } from '../shared/types.ts';
import type { Target } from '../shared/notices.ts';
import { EVERY, useNotices } from './browser/notifier.ts';
import { share } from './browser/share.ts';
import { ShellContext } from './browser/shell.ts';
import { AutoBand } from './chat/Auto.tsx';
import { BesideBand, LostBand } from './common/Bands.tsx';
import type { Lost } from './common/Bands.tsx';
import { ClientContext, Refused } from './common/client.ts';
import { DraftContext, Drafts, keepHere, readHere } from './common/drafts.ts';
import { FIRST_TOOL, TOOLS } from '../shared/tools.ts';
import type { Client } from './common/client.ts';
import { Chat } from './chat/Chat.tsx';
import type { Jump } from './chat/Chat.tsx';
import { NewProjectDialog, NewSessionDialog } from './tree/Dialogs.tsx';
import { Finder } from './common/Finder.tsx';
import { consoleHere, entry, noteHost } from './common/host.ts';
import { Home } from './home/Home.tsx';
import type { OpenProject } from './home/Home.tsx';
import { Alert, Button, ConfirmDialog, SendKeyContext } from './common/parts.tsx';
import { Pane } from './detail/Pane.tsx';
import type { Side } from './detail/Pane.tsx';
import { ProjectSettings } from './settings/Places.tsx';
import { MAIN, openNow, placeSpot, requestSpot, settingUp, turnOf } from './common/select.ts';
import { appTool, toolOf, ToolScope } from './common/tool.tsx';
import { FirstTool } from './settings/AppTool.tsx';
import type { Selected } from './common/select.ts';
import { AddPlacesDialog } from './settings/AddPlaces.tsx';
import { GroupsContext, PROJECT_PARTS } from './settings/Groups.tsx';
import { SettingsPage } from './settings/SettingsPage.tsx';
import { Sidebar } from './tree/Sidebar.tsx';
import { treeInput } from './tree/Tree.tsx';

const RETRY_MS = 2000;

const lostBy = (e: unknown): Lost => {
  if (!(e instanceof Refused))
    return {
      why: 'cut',
      text: `アプリとの接続が切れました。${consoleHere()}が閉じていれば、${entry('start')} で起動し直してください。`,
    };
  if (e.status === 401) return { why: 'key', text: 'この画面には、今の鍵がありません。' };
  if (e.status === 426) return { why: 'old', text: 'アプリが別の版に入れ替わりました。' };
  return { why: 'refused', text: e.message };
};

/** このアプリから知らせを受け取り続ける。切れたら、つながるまで試す */
function useView(
  client: Client,
  project: string,
): { view: View | null; lost: Lost | null; refresh: () => void } {
  const [view, setView] = useState<View | null>(null);
  const [lost, setLost] = useState<Lost | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async (rev?: number): Promise<void> => {
      try {
        const next = await client.view(project, rev, stop.signal);
        noteHost(next.windows);
        if (stop.signal.aborted) return;
        setView((old) => share(old, next));
        setLost(null);
        void loop(next.rev);
      } catch (e) {
        if (stop.signal.aborted) return;
        setLost(lostBy(e));
        // 鍵や版が違う時は、待っても直らない
        if (!(e instanceof Refused)) timer = setTimeout(() => void loop(), RETRY_MS);
      }
    };
    void loop();
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [client, project, turn]);
  const refresh = useCallback(() => setTurn((n) => n + 1), []);
  const shell = useContext(ShellContext);
  useEffect(() => shell.onKey(refresh), [shell, refresh]);
  return { view, lost, refresh };
}

/** 詳細の幅を、並べ方の決まり（app.css）に渡す */
const paneStyle = (width: number): CSSProperties & Record<'--pane', string> => ({
  '--pane': `${width}px`,
});

type Page = 'home' | 'work' | 'project-settings' | 'settings';
const PAGES: readonly Page[] = ['home', 'work', 'project-settings', 'settings'];

/** 詳細を会話の横に並べられる広さ */
const WIDE = '(min-width: 1100px)';
/** 左の欄を会話の横に並べられる広さ */
const ROOMY = '(min-width: 720px)';

/** 窓の広さが、その条件に合っているか。変わったら描き直す */
function useMedia(query: string): boolean {
  const watch = useCallback(
    (changed: () => void) => {
      const media = matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    [query],
  );
  return useSyncExternalStore(watch, () => matchMedia(query).matches);
}

function ProjectPage({
  view,
  project,
  now,
  onPick,
  width,
  onWidth,
  onKeep,
  paned,
  covered,
  onPaned,
  find,
  onFind,
  jump,
  onJump,
  composing,
  onComposed,
  onAddPlace,
  onSession,
  onSettings,
  refresh,
  seek,
  onSought,
}: {
  view: View;
  project: ProjectView;
  now: Selected;
  onPick: (picked: Selected | null) => void;
  width: number;
  onWidth: (width: number) => void;
  onKeep: (width: number) => void;
  paned: boolean;
  /** 狭い画面で、詳細か左の欄が会話を隠している */
  covered: boolean;
  onPaned: (open: boolean) => void;
  /** 右の一覧を絞る言葉 */
  find: string;
  onFind: (find: string) => void;
  jump: Jump;
  onJump: (to: Selected | null, turn?: string, focus?: boolean) => void;
  /** 「新しい依頼」を押した直後。入力欄へ移ったら、onComposedで戻す */
  composing: boolean;
  onComposed: () => void;
  onAddPlace: () => void;
  onSession: (place: string) => void;
  onSettings: (place: string) => void;
  refresh: () => void;
  seek: string;
  onSought: () => void;
}): ReactNode {
  const [opened, setOpened] = useState(0);
  /** 構成の図を、頼まれて開いた回数 */
  const [mapped, setMapped] = useState(0);
  /** 詳細で見たい依頼。countが増えるたびに、そこへ移る */
  const [wanted, setWanted] = useState({ job: '', count: 0 });
  const [side, setSide] = useState<Side | null>(null);
  /** 右で、その依頼か、一覧を開く。一覧では、初めの行へ移る */
  const overview = useCallback(
    (job = ''): void => {
      onPick(job === '' ? MAIN : job);
      onPaned(true);
      setSide('works');
      onFind('');
      setWanted(({ count }) => ({ job, count: count + 1 }));
    },
    [onPick, onPaned, onFind],
  );
  useEffect(() => {
    if (wanted.count === 0) return;
    const box =
      document.getElementById(requestSpot(wanted.job)) ??
      document.querySelector<HTMLElement>('.works :is(summary, [data-work])') ??
      document.querySelector<HTMLElement>('.side-tabs .tab');
    box?.scrollIntoView({ block: 'nearest' });
    box?.focus({ preventScroll: true });
  }, [wanted]);
  useEffect(() => {
    const jumpToList = (e: KeyboardEvent): void => {
      if (e.key !== 'F6' || !e.shiftKey) return;
      e.preventDefault();
      overview();
    };
    addEventListener('keydown', jumpToList);
    return () => removeEventListener('keydown', jumpToList);
  }, [overview]);
  const open = useCallback(
    (task: string) => {
      onPick(task);
      onPaned(true);
      setOpened((n) => n + 1);
    },
    [onPick, onPaned],
  );
  return (
    <>
      <ToolScope tool={view.main?.tool ?? toolOf(view, project)}>
        <Chat
          view={view}
          project={project}
          composing={composing}
          onComposed={onComposed}
          jump={jump}
          paned={paned}
          covered={covered}
          onPane={() => onPaned(!paned)}
          onOpen={open}
          onAnswered={refresh}
          onAddPlace={onAddPlace}
          onMore={overview}
          seek={seek}
          onSought={onSought}
          onStructure={() => {
            onPick(MAIN);
            onPaned(true);
            setSide('info');
            setMapped((n) => n + 1);
          }}
        />
      </ToolScope>
      {paned ? (
        <Pane
          view={view}
          project={project}
          now={now}
          opened={opened}
          mapped={mapped}
          side={side}
          onSide={setSide}
          find={find}
          onFind={onFind}
          width={width}
          onWidth={onWidth}
          onKeep={onKeep}
          onPick={(to) => {
            onPick(to);
            // 確認を待っている作業なら、横に並べた会話にも、そのカードを見せる
            if (to !== MAIN && matchMedia(WIDE).matches && turnOf(view, project.id, to))
              onJump(to, undefined, false);
          }}
          onShow={(to, turn) => {
            // 狭い画面では、詳細が会話を隠している
            if (!matchMedia(WIDE).matches) onPaned(false);
            onJump(to, turn);
          }}
          onClose={() => onPaned(false)}
          onAddPlace={onAddPlace}
          onSession={onSession}
          onSettings={onSettings}
        />
      ) : null}
    </>
  );
}

/** 選んだテーマを画面に当てる。systemの時は、OSの設定に任せる */
function useTheme(theme: Theme | undefined): void {
  useEffect(() => {
    if (theme === undefined) return;
    const { dataset } = document.documentElement;
    if (theme === 'system') delete dataset['theme'];
    else dataset['theme'] = theme;
  }, [theme]);
}

/** 窓が狭くなったら、詳細に会話を隠させない。広がったら、前の開き方に戻す。狭い間に開いた詳細は、閉じない */
function usePaneRoom(paned: boolean, onPaned: (open: boolean) => void): void {
  const before = useRef(true);
  useEffect(() => {
    const wide = matchMedia(WIDE);
    const changed = (): void => {
      if (!wide.matches) before.current = paned;
      onPaned(wide.matches && (before.current || paned));
    };
    wide.addEventListener('change', changed);
    return () => wide.removeEventListener('change', changed);
  }, [paned, onPaned]);
}

/** F6で、確認が必要なものの見出しへ移る。Shift+F6は、右の一覧へ移る時に使う */
function useTurnKey(): void {
  useEffect(() => {
    const jump = (e: KeyboardEvent): void => {
      if (e.key !== 'F6' || e.shiftKey) return;
      e.preventDefault();
      const card = document.querySelector<HTMLElement>('.turn:not(.calm) [data-turn]');
      (card ?? document.querySelector<HTMLElement>('[data-turn]'))?.focus();
    };
    addEventListener('keydown', jump);
    return () => removeEventListener('keydown', jump);
  }, []);
}

/** Ctrl+Kで、検索を開く。ほかの窓を開いている間は開かない */
function useFindKey(onFind: () => void): void {
  useEffect(() => {
    const look = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey)
        return;
      // ブラウザーの検索欄へ移らないようにする
      e.preventDefault();
      if (document.querySelector('dialog[open]') === null) onFind();
    };
    addEventListener('keydown', look);
    return () => removeEventListener('keydown', look);
  }, [onFind]);
}

/** Ctrl+Bで、左の欄を閉じる、開く。ほかの窓を開いている間は動かさない */
function useListKey(onFlip: () => void): void {
  useEffect(() => {
    const flip = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'b' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey)
        return;
      // ブラウザーのブックマークの欄を開かないようにする
      e.preventDefault();
      if (document.querySelector('dialog[open]') === null) onFlip();
    };
    addEventListener('keydown', flip);
    return () => removeEventListener('keydown', flip);
  }, [onFlip]);
}

/** 新しく確認が必要になったら、題名と読み上げで伝える */
function Announcer({ count }: { count: number }): ReactNode {
  useEffect(() => {
    document.title = `${count > 0 ? `（${count}）` : ''}${APP_NAME}`;
  }, [count]);
  return <output className="sr">{count > 0 ? `確認が必要なものが${count}件あります` : ''}</output>;
}

/** 終了した後の画面。もう一度起動したら、いつもの画面に戻る */
function Over(): ReactNode {
  const shell = useContext(ShellContext);
  useEffect(() => {
    const stop = new AbortController();
    const wait = async (): Promise<void> => {
      await shell.restarted(stop.signal);
      if (!stop.signal.aborted) shell.reload();
    };
    void wait();
    return () => stop.abort();
  }, [shell]);
  return (
    <main className="page">
      <h1>アプリを終了しました</h1>
      <p>
        この画面は閉じてかまいません。もう一度使う時は、{entry('start')}
        で起動します。開いたままなら、自動で元の画面に戻ります。
      </p>
    </main>
  );
}

export function App({ start = 'home' }: { start?: Page }): ReactNode {
  const client = useContext(ClientContext);
  const [drafts] = useState(() => new Drafts());
  /** 読み込み直す前に開いていた所。書きかけの文と同じ所に残してある */
  const [before] = useState(() => readHere(drafts, PAGES, start));
  const [wanted, setPage] = useState<Page>(before.page);
  const [chosen, setProject] = useState(before.project);
  /** 作ったばかりで、一覧に届くのを待っているプロジェクト */
  const [awaited, setAwaited] = useState('');
  const [picked, setPicked] = useState<Selected | null>(before.picked);
  /** 前に開いていたプロジェクトが、今もあるかを確かめた */
  const [settled, setSettled] = useState(before.project === '');
  useEffect(
    () => keepHere(drafts, { page: wanted, project: chosen, picked }),
    [drafts, wanted, chosen, picked],
  );
  /** 右の一覧を絞る言葉。左の検索から開いた時は、同じ言葉で絞る */
  const [find, setFind] = useState('');
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [composing, setComposing] = useState(false);
  const composed = useCallback(() => setComposing(false), []);
  const [paned, setPaned] = useState(() => matchMedia(WIDE).matches);
  usePaneRoom(paned, setPaned);
  const [wide, roomy] = [useMedia(WIDE), useMedia(ROOMY)];
  /** つまみで動かしている間の、詳細の幅 */
  const [drag, setDrag] = useState<number | null>(null);
  const [jump, setJump] = useState<Jump>({ to: null, focus: false, count: 0 });
  const [adding, setAdding] = useState(false);
  /** ワークスペースを追加する窓を開いているプロジェクト */
  const [placing, setPlacing] = useState<string | null>(null);
  /** セッションを直接追加する窓を開いているプロジェクトと、選んでおくワークスペース */
  const [starting, setStarting] = useState<{ project: string; place: string | null } | null>(null);
  /** 狭い画面で、左の欄を開いている */
  const [listed, setListed] = useState(false);
  /** 広い画面で、左の欄を今変えた開き方。アプリの記録が届くまで、こちらを使う */
  const [folding, setFolding] = useState<boolean | null>(null);
  const listButton = useRef<HTMLButtonElement>(null);
  const [finding, setFinding] = useState(false);
  /** 検索で選んだ発言。会話に見せたら空に戻す */
  const [seek, setSeek] = useState('');
  const sought = useCallback(() => setSeek(''), []);
  /** 検索から記憶を開いた回数。設定のページを、その項目から開き直す */
  const [noted, setNoted] = useState(0);
  const [quitting, setQuitting] = useState(false);
  /** 終了を頼んで、返事を待っている */
  const [leaving, setLeaving] = useState(false);
  /** 終了を断られた理由 */
  const [refused, setRefused] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const { view, lost, refresh } = useView(client, chosen);
  const found = view?.projects.find((p) => p.id === chosen);
  // 読み込み直す前のプロジェクトが、もうない。今までどおり、ホームから始める
  if (!settled && view !== null) {
    setSettled(true);
    if (found === undefined) {
      setPage(start);
      setPicked(null);
    }
  }
  /** 作ったばかりで、まだ一覧に届いていない。届くまで、ほかのプロジェクトに戻さない */
  const coming = found === undefined && chosen !== '' && awaited === chosen;
  const project = found ?? (coming ? undefined : view?.projects[0]);
  // 何も選んでいない時も、初めのプロジェクトの中身を受け取る。外したものは、選んだままにしない
  if (view !== null && !coming && (project?.id ?? '') !== chosen) setProject(project?.id ?? '');
  // 1度届いた後になくなったら、もう待たない
  if (found !== undefined && awaited !== '') setAwaited('');
  // プロジェクトが1つもない時は、プロジェクトのページを開けない
  const page =
    project === undefined && !coming && (wanted === 'work' || wanted === 'project-settings')
      ? 'home'
      : wanted;
  useTheme(view?.settings.theme);
  useTurnKey();
  /** 広い画面での開き方は、次に起動した時も同じ。狭い画面では、会話に重ねて開くので、毎回閉じた所から始める */
  const kept = folding ?? view?.settings.tree ?? true;
  const shown = roomy ? kept : listed;
  const flipList = useCallback(() => {
    // 隠れる欄の中に、キーボードの位置を残さない
    if (shown && document.activeElement?.closest('.list') instanceof Element)
      listButton.current?.focus();
    if (!roomy) {
      setListed(!shown);
      return;
    }
    setFolding(!shown);
    void client.do('setTree', { open: !shown }).catch(() => undefined);
  }, [client, roomy, shown]);
  useListKey(flipList);
  useFindKey(useCallback(() => setFinding(true), []));
  const width = drag ?? view?.settings.pane ?? PANE.first;
  const keepWidth = (next: number): void => {
    setDrag(next);
    void client.do('setPane', { width: next }).catch(() => undefined);
  };
  const jumpTo = (to: Selected | null, turn?: string, focus = true): void =>
    setJump((j) => ({ to, turn, focus, count: j.count + 1 }));
  /** 確認が必要なものは、会話の中のカードを見せる。横に並べられる時は、詳細も開く */
  const open: OpenProject = (id, pick, focus = true, turn) => {
    if (id !== project?.id) setFind('');
    setProject(id);
    setPicked(pick);
    setPage('work');
    setListed(false);
    const waits =
      pick !== null && view?.turns.some((t) => t.project === id && (t.task ?? MAIN) === pick);
    if (waits === true) jumpTo(pick, turn, focus);
    if (pick !== null && pick !== MAIN && (waits !== true || matchMedia(WIDE).matches))
      setPaned(true);
  };
  const at = page === 'work' ? (project?.id ?? null) : page === 'home' ? EVERY : null;
  const show = (target: Target | null): void => {
    if (target === null) setPage('home');
    else open(target.project, target.task ?? MAIN, true, target.turn);
  };
  /** 内容が届く前に押された通知。届いてから開くと、そのカードまで移れる */
  const [pressed, setPressed] = useState<{ target: Target | null } | null>(null);
  if (view !== null && pressed !== null) {
    setPressed(null);
    show(pressed.target);
  }
  useNotices(view, over ? null : at, (target: Target | null) => {
    if (view === null) setPressed({ target });
    else show(target);
  });
  const request = (): void => {
    setPage('work');
    setListed(false);
    if (!matchMedia(WIDE).matches) setPaned(false);
    setComposing(true);
  };
  /** 設定のページごとの、前に見ていた項目 */
  const [groups] = useState(() => new Map<string, string>());
  /** プロジェクト設定を開いたら見せる、ワークスペース */
  const spot = useRef('');
  useEffect(() => {
    if (page !== 'project-settings' || spot.current === '') return;
    const box = document.getElementById(placeSpot(spot.current));
    spot.current = '';
    box?.scrollIntoView({ block: 'start' });
    box?.focus({ preventScroll: true });
  }, [page]);
  const openFound = ({ kind, id, project: of }: Found): void => {
    setFinding(false);
    if (kind === 'note') {
      groups.set('project', PROJECT_PARTS.notes);
      setNoted((n) => n + 1);
      setProject(of);
      setPage('project-settings');
      // 狭い画面で、左の欄がページを隠したままにしない
      setListed(false);
      return;
    }
    setFind('');
    open(of, kind === 'request' || kind === 'task' ? id : null);
    if (kind !== 'message') return;
    if (!matchMedia(WIDE).matches) setPaned(false);
    setSeek(id);
  };
  const quit = async (): Promise<void> => {
    setLeaving(true);
    try {
      await client.do('quit', {});
    } catch (e) {
      // 断られた時だけ、まだ動いている。返事の前に切れた時は、終了している
      if (e instanceof Refused) {
        setRefused(e.message);
        setLeaving(false);
        return;
      }
    }
    setOver(true);
  };
  if (over) return <Over />;
  // 別のプロジェクトを開いた直後は、前のプロジェクトの内容を見せない
  const ready = view !== null && !coming && (view.projects.length === 0 || view.of === project?.id);
  const waiting = pressing(view?.turns ?? []).length;
  const now = view === null ? MAIN : openNow(view, picked);
  // 手順が終わるまでは、図を中央に出す。同じ図を、横にもう1つ並べない
  const side =
    paned && (view === null || project === undefined || now !== MAIN || !settingUp(view, project));
  /** ほかのプロジェクトのワークスペースは、開いてから届く */
  const enter = (id: string): void => {
    if (id !== project?.id || page !== 'work') open(id, null, false);
  };
  /** 閉じている間に届いたもの。開いていれば、ツリーの行で分かる */
  const news =
    view === null || shown
      ? ''
      : newsOf(
          rowsOf(
            treeInput(
              view,
              project?.id ?? '',
              page === 'work' ? (side ? now : MAIN) : null,
              toggled,
            ),
          ),
        );
  const tab = (name: Page, text: ReactNode, title?: string): ReactNode => (
    <button
      type="button"
      className={title === undefined ? 'tab' : 'tab shrinks'}
      title={title}
      aria-current={page === name ? 'page' : undefined}
      onClick={() => setPage(name)}
    >
      {text}
    </button>
  );
  return (
    <GroupsContext value={groups}>
      <DraftContext value={drafts}>
        <SendKeyContext value={view?.settings.sendKey ?? 'enter'}>
          <ToolScope tool={view === null ? FIRST_TOOL : appTool(view)}>
            <div className="app">
              <header className="bar">
                <button
                  ref={listButton}
                  type="button"
                  className="tab menu-button"
                  aria-expanded={shown}
                  aria-describedby={news === '' ? undefined : 'list-news'}
                  title={`プロジェクト一覧を${shown ? '閉じる' : '開く'}（Ctrl+B）`}
                  onClick={flipList}
                >
                  <PanelLeft size={16} aria-hidden="true" />
                  <span className="word">プロジェクト一覧</span>
                  {news === '' ? null : <span className="news" aria-hidden="true" />}
                </button>
                {/* ボタンの名前に混ぜず、説明として読み上げる */}
                {news === '' ? null : (
                  <span id="list-news" className="sr">
                    {news}
                  </span>
                )}
                <span className="brand">
                  <Workflow size={20} aria-hidden="true" />
                  <span className="name">{APP_NAME}</span>
                </span>
                {view?.practice === true ? (
                  <span className="badge">
                    練習モード: 本物の
                    {view.settings.tool === undefined ? 'ツール' : TOOLS[view.settings.tool].name}
                    は使いません
                  </span>
                ) : view?.sample === true ? (
                  <span className="badge">サンプルモード</span>
                ) : null}
                <nav aria-label="ページ">
                  {tab(
                    'home',
                    <>
                      ホーム
                      {waiting > 0 ? (
                        <b className="count">
                          {waiting}
                          <span className="sr">件の確認が必要</span>
                        </b>
                      ) : null}
                    </>,
                  )}
                  {project === undefined ? null : (
                    <>
                      {tab('work', `プロジェクト: ${project.name}`, project.name)}
                      {tab('project-settings', 'プロジェクト設定')}
                    </>
                  )}
                  <span className="far" />
                  {tab('settings', 'アプリ設定')}
                </nav>
                <Button tone="quiet" small onClick={() => setQuitting(true)}>
                  <LogOut size={16} aria-hidden="true" />
                  アプリを終了
                </Button>
              </header>
              <Announcer count={waiting} />
              {lost === null ? null : <LostBand lost={lost} onRetry={refresh} />}
              <BesideBand />
              {view === null ? null : <AutoBand projects={view.projects} />}
              {view === null ? (
                <p className="page mut">{lost === null ? '読み込んでいます…' : ''}</p>
              ) : (
                <div
                  style={paneStyle(width)}
                  className={`columns${page === 'work' && ready && side ? ' paned' : ''}${listed ? ' listed' : ''}${kept ? '' : ' folded'}`}
                >
                  <Sidebar
                    view={view}
                    project={project}
                    now={page === 'work' ? (side ? now : MAIN) : null}
                    toggled={toggled}
                    onToggle={(id, isOpen) => setToggled((m) => new Map(m).set(id, isOpen))}
                    onOpen={(id, pick) => open(id, pick, false)}
                    onFind={() => setFinding(true)}
                    onSettings={(id) => {
                      setProject(id);
                      setListed(false);
                      setPage('project-settings');
                    }}
                    onNewRequest={request}
                    onNewProject={() => setAdding(true)}
                    onAddPlace={(id) => {
                      enter(id);
                      setPlacing(id);
                    }}
                    onNewSession={(id, place) => {
                      enter(id);
                      setStarting({ project: id, place: place ?? null });
                    }}
                    onGone={(id) => {
                      if (id !== project?.id) return;
                      setPicked(null);
                      setPage('home');
                    }}
                    onClose={flipList}
                  />
                  {!ready ? (
                    <main className="talk">
                      <p className="mut">読み込んでいます…</p>
                    </main>
                  ) : page === 'work' && project !== undefined ? (
                    <ProjectPage
                      key={project.id}
                      view={view}
                      project={project}
                      now={now}
                      onPick={setPicked}
                      width={width}
                      onWidth={setDrag}
                      onKeep={keepWidth}
                      paned={side}
                      covered={(side && !wide) || (listed && !roomy)}
                      onPaned={setPaned}
                      find={find}
                      onFind={setFind}
                      jump={jump}
                      onJump={jumpTo}
                      composing={composing}
                      onComposed={composed}
                      onAddPlace={() => setPlacing(project.id)}
                      onSession={(place) => setStarting({ project: project.id, place })}
                      onSettings={(place) => {
                        groups.set('project', PROJECT_PARTS.places);
                        spot.current = place;
                        setPage('project-settings');
                      }}
                      refresh={refresh}
                      seek={seek}
                      onSought={sought}
                    />
                  ) : (
                    <main>
                      {page === 'settings' ? (
                        <SettingsPage view={view} project={project?.id ?? ''} />
                      ) : page === 'project-settings' && project !== undefined ? (
                        <ProjectSettings
                          key={`${project.id}/${noted}`}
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
                          onAddPlace={setPlacing}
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
                    setAwaited(id);
                    open(id, null);
                    setPlacing(id);
                  }}
                />
              ) : null}
              {view !== null && project !== undefined && ready && placing === project.id ? (
                <AddPlacesDialog view={view} project={project} onClose={() => setPlacing(null)} />
              ) : null}
              {view !== null &&
              project !== undefined &&
              ready &&
              starting?.project === project.id ? (
                <NewSessionDialog
                  view={view}
                  project={project}
                  place={starting.place}
                  onClose={() => setStarting(null)}
                  onMade={(task) => {
                    setStarting(null);
                    open(project.id, task);
                  }}
                />
              ) : null}
              {finding ? <Finder onOpen={openFound} onClose={() => setFinding(false)} /> : null}
              {quitting ? (
                <ConfirmDialog
                  title="アプリを終了しますか？"
                  action="アプリを終了"
                  busy={leaving}
                  onClose={() => {
                    setQuitting(false);
                    setRefused(null);
                  }}
                  onYes={() => void quit()}
                >
                  <p>
                    動いているセッションも停止します。実行中の作業は「停止中」になり、次に起動した時に続きから再開できます。
                  </p>
                  {view !== null && view.terms.length > 0 ? (
                    <p>
                      開いているターミナル（{view.terms.length}
                      つ）と、その中で動いているコマンドも終わります。
                    </p>
                  ) : null}
                  <Alert>{refused}</Alert>
                </ConfirmDialog>
              ) : null}
              {view !== null && view.settings.tool === undefined && view.tools.length > 0 ? (
                <FirstTool view={view} />
              ) : null}
            </div>
          </ToolScope>
        </SendKeyContext>
      </DraftContext>
    </GroupsContext>
  );
}
