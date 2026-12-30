// ターミナル1つの画面。打った文字を順にアプリへ渡し、届いた文字を書く。中身はアプリが覚えているので、閉じても続きから見られる。
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { TERM_COLORS, TERM_LINES } from '../../shared/term.ts';
import type { TermEvent, TermView } from '../../shared/types.ts';
import { ClientContext, messageOf, Refused } from '../common/client.ts';
import type { Client } from '../common/client.ts';
import { Alert } from '../common/parts.tsx';
import { termDocument } from './term-document.ts';

const RETRY_MS = 1000;
/** 一度に送る長さ。長い貼り付けは、分けて送る */
const PIECE = 100_000;
const LABEL = 'ターミナルの入力';

const done = (): boolean => true;
/** 端末への問い合わせには、アプリの側が1回だけ答える。開いている画面の数だけ、答えないようにする */
function answerNothing({ parser }: Terminal): void {
  for (const id of [
    { final: 'c' },
    { prefix: '>', final: 'c' },
    { prefix: '=', final: 'c' },
    { prefix: '>', final: 'q' },
    { final: 'n' },
    { prefix: '?', final: 'n' },
    { intermediates: '$', final: 'p' },
    { prefix: '?', intermediates: '$', final: 'p' },
  ])
    parser.registerCsiHandler(id, done);
  parser.registerDcsHandler({ intermediates: '$', final: 'q' }, done);
  for (const code of [4, 10, 11, 12]) parser.registerOscHandler(code, (data) => data.endsWith('?'));
}

/** このアプリとブラウザーに任せるキー。ほかはすべて、ターミナルに渡す */
function isOurs(e: KeyboardEvent, term: Terminal): boolean {
  const key = e.key.toLowerCase();
  // ターミナルから、キーボードだけで右の一覧へ出る
  if (key === 'f6' && e.shiftKey) return true;
  if (!e.ctrlKey || e.altKey) return false;
  // 選んだ文字があればコピー、なければターミナルのCtrl+C
  if (key === 'c') return term.hasSelection() || e.shiftKey;
  return key === 'v';
}

/** 打った順のまま送る。送っている間に打った分は、まとめて次に送る */
function sender(client: Client, id: string, failed: (why: string) => void): (t: string) => void {
  let waiting = '';
  let busy = false;
  const run = async (): Promise<void> => {
    busy = true;
    try {
      while (waiting !== '') {
        const text = waiting.slice(0, PIECE);
        waiting = waiting.slice(PIECE);
        await client.do('typeTerm', { id, text });
      }
      failed('');
    } catch (e) {
      waiting = '';
      failed(`打った文字が届きませんでした（${messageOf(e)}）。`);
    } finally {
      busy = false;
    }
  };
  return (text) => {
    waiting += text;
    if (!busy) void run();
  };
}

export function TermScreen({ term: view, focus }: { term: TermView; focus: boolean }): ReactNode {
  const client = useContext(ClientContext);
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const { id, name } = view;
  const first = useRef(focus);
  useEffect(() => {
    const at = box.current;
    if (at === null) return undefined;
    const styles = termDocument();
    const term = new Terminal({
      documentOverride: styles.document,
      fontFamily: getComputedStyle(at).fontFamily,
      fontSize: 13,
      lineHeight: 1.2,
      scrollback: TERM_LINES,
      cursorBlink: false,
      // 読みにくい色の組み合わせは、明るさを直して出す
      minimumContrastRatio: 4.5,
      theme: { ...TERM_COLORS, cursor: TERM_COLORS.foreground, selectionBackground: '#4a5570' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    answerNothing(term);
    styles.opening(() => term.open(at));
    term.textarea?.setAttribute('aria-label', `${LABEL}: ${name}`);
    term.attachCustomKeyEventHandler((e) => {
      if (!isOurs(e, term)) return true;
      if (e.type === 'keydown' && e.key.toLowerCase() === 'c') {
        void navigator.clipboard.writeText(term.getSelection()).catch(() => undefined);
        term.clearSelection();
        e.preventDefault();
      }
      return false;
    });
    term.onData(sender(client, id, setError));
    let ready = false;
    /** 欄の広さに合う大きさを頼む。変えるのは、アプリから届いた時 */
    const ask = (): void => {
      const size = fit.proposeDimensions();
      if (!ready || size === undefined || Number.isNaN(size.cols) || Number.isNaN(size.rows))
        return;
      if (size.cols === term.cols && size.rows === term.rows) return;
      void client.do('resizeTerm', { id, cols: size.cols, rows: size.rows }).catch(() => undefined);
    };
    const take = (e: TermEvent): void => {
      if (e.kind === 'start') {
        term.reset();
        if (e.build !== null) term.options.windowsPty = { backend: 'conpty', buildNumber: e.build };
        term.resize(e.cols, e.rows);
        term.write(e.text);
        ready = true;
        ask();
      } else if (e.kind === 'out') term.write(e.text);
      else if (e.kind === 'size') term.resize(e.cols, e.rows);
      else term.options.cursorInactiveStyle = 'none';
    };
    let stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = async (signal: AbortSignal): Promise<void> => {
      try {
        await client.term(id, take, signal);
      } catch (e) {
        // 閉じた後か、鍵が変わった時。画面の全体が、別に知らせる
        if (e instanceof Refused) return;
      }
      if (!signal.aborted) timer = setTimeout(() => void watch(signal), RETRY_MS);
    };
    /** ブラウザーは、1つのアプリへの接続を6本までしか開かない。隠れたウィンドウの分は、放しておく */
    const shown = (): void => {
      stop.abort();
      clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      stop = new AbortController();
      void watch(stop.signal);
    };
    shown();
    document.addEventListener('visibilitychange', shown);
    const sizes = new ResizeObserver(ask);
    sizes.observe(at);
    if (first.current) term.focus();
    return () => {
      document.removeEventListener('visibilitychange', shown);
      sizes.disconnect();
      stop.abort();
      clearTimeout(timer);
      term.dispose();
      styles.dispose();
    };
  }, [client, id, name]);
  return (
    <>
      <Alert>{error === '' ? null : error}</Alert>
      <div className="term-box" ref={box} />
    </>
  );
}
