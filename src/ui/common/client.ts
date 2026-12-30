// このアプリとの通信。画面の部品は、このClientだけを知っていればよい。
import { createContext, useCallback, useContext, useState } from 'react';
import { VERSION } from '../../shared/version.ts';
import type {
  AttachedFile,
  FileContent,
  Found,
  Op,
  OpError,
  OpResult,
  Ops,
  Part,
  TermEvent,
  Thought,
  View,
} from '../../shared/types.ts';
import { Receiver } from '../../shared/wire.ts';
import type { Wire } from '../../shared/wire.ts';

export type Past = Pick<View, 'msgs' | 'older'>;

export interface Client {
  /** revがあれば、それより新しくなるまで待って返す */
  view(project: string, rev?: number, signal?: AbortSignal): Promise<View>;
  diff(task: string, file: string): Promise<string>;
  /**
   * 会話のうち、beforeの番号の発言より古い分。fromがあれば、その発言が入る所まで。
   * partがあれば、その作業、依頼、渡したファイルの発言だけ。beforeが空なら、新しいほうから
   */
  past(project: string, before: string, from?: string, part?: Part): Promise<Past>;
  /** すべてのプロジェクトから探す */
  find(query: string, signal?: AbortSignal): Promise<Found[]>;
  /** Kiroが考えた内容 */
  thought(id: string): Promise<Omit<Thought, 'id'>>;
  /** ファイルを渡す。アプリがコピーして残す */
  attach(project: string, file: File): Promise<AttachedFile>;
  /** 作業が作成か変更したファイルの、今の中身 */
  content(task: string, file: string): Promise<FileContent>;
  /** 渡したファイルを、窓で読む形にした中身 */
  given(project: string, id: string): Promise<FileContent>;
  /** 渡したファイルの中身 */
  file(project: string, id: string): Promise<Blob>;
  /** ターミナルの今の画面と、その続きを受け取り続ける。閉じるか、切れると終わる */
  term(id: string, tell: (e: TermEvent) => void, signal: AbortSignal): Promise<void>;
  do<K extends Op>(op: K, args: Ops[K]): Promise<OpResult<K>>;
}

/** このアプリが断った。文はそのまま見せてよい */
export class Refused extends Error {
  override name = 'Refused';
  readonly field: string | undefined;
  readonly status: number;
  constructor(message: string, status: number, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** keyは、呼ぶたびに今の鍵を返す。起動し直すと、鍵は変わる */
export function httpClient(key: () => string): Client {
  const ask = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set('x-key', key());
    headers.set('x-app', VERSION);
    const r = await fetch(path, { ...init, headers });
    if (!r.ok) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 失敗の時は、このアプリが必ずOpErrorを返す
      const { error, field } = (await r.json()) as OpError;
      throw new Refused(error, r.status, field);
    }
    return r;
  };
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const r = await ask(path, init);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 同じ型を使ってこのアプリが書いたもの
    return (await r.json()) as T;
  };
  /** 受け取った状態。次からは、変わった部分だけを受け取って、これと合わせる */
  const receiver = new Receiver();
  return {
    async view(project, rev, signal) {
      const stop = signal === undefined ? {} : { signal };
      const ask = async (have: string, wait: boolean): Promise<Wire> => {
        const q = new URLSearchParams({ project });
        if (wait && rev !== undefined) q.set('rev', String(rev));
        // 何も持っていない時も、この受け取り方だと分かるように、印の欄は付ける
        const headers = { 'x-have': have === '' ? '-' : have };
        return await call<Wire>(`/api/state?${q}`, { ...stop, headers });
      };
      const view = receiver.take(await ask(receiver.have, true));
      if (view !== null) return view;
      // 別の求めの答えが先に届き、持っている部分が入れ替わっていた。待たずに、全部を受け取り直す
      const whole = receiver.take(await ask('', false));
      if (whole === null) throw new Error('アプリから受け取った内容が、そろっていません。');
      return whole;
    },
    async diff(id, file) {
      return (await call<{ text: string }>(`/api/diff?${new URLSearchParams({ id, file })}`)).text;
    },
    async past(project, before, from = '', part) {
      const of =
        part === undefined
          ? {}
          : 'task' in part
            ? { task: part.task }
            : 'job' in part
              ? { job: part.job }
              : { files: '1' };
      return await call<Past>(`/api/past?${new URLSearchParams({ project, before, from, ...of })}`);
    },
    async find(q, signal) {
      const init = signal === undefined ? {} : { signal };
      return (await call<{ items: Found[] }>(`/api/find?${new URLSearchParams({ q })}`, init))
        .items;
    },
    async thought(id) {
      return await call(`/api/thought?${new URLSearchParams({ id })}`);
    },
    async attach(project, file) {
      const q = new URLSearchParams({ project, name: file.name });
      return await call(`/api/attach?${q}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
    },
    async content(id, file) {
      return await call(`/api/content?${new URLSearchParams({ id, file })}`);
    },
    async given(project, id) {
      return await call(`/api/content?${new URLSearchParams({ project, id })}`);
    },
    async file(project, id) {
      return await (await ask(`/api/file?${new URLSearchParams({ project, id })}`)).blob();
    },
    async term(id, tell, signal) {
      const r = await ask(`/api/term?${new URLSearchParams({ id })}`, { signal });
      let rest = '';
      const read = r.body?.pipeThrough(new TextDecoderStream()).getReader();
      for (let got = await read?.read(); got?.done === false; got = await read?.read()) {
        const lines = (rest + got.value).split('\n');
        rest = lines.pop() ?? '';
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 同じ型を使ってこのアプリが書いたもの
        for (const line of lines) tell(JSON.parse(line) as TermEvent);
      }
    },
    async do(op, args) {
      return await call(`/api/do`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op, ...args }),
      });
    },
  };
}

const missing = async (): Promise<never> => {
  await Promise.resolve();
  throw new Error('アプリに接続していません。');
};
export const ClientContext = createContext<Client>({
  view: missing,
  diff: missing,
  past: missing,
  find: missing,
  thought: missing,
  attach: missing,
  file: missing,
  content: missing,
  given: missing,
  term: missing,
  do: missing,
});

export interface Action {
  busy: boolean;
  /** 最後の操作が断られた理由。次の操作をするまで消えない */
  error: string | null;
  /** 誤りのある欄 */
  field: string | null;
  /** 欄のそばに出す文。その欄の誤りでなければundefined */
  errorOf: (field: string) => string | undefined;
  /** 欄のそばには出せない誤り */
  general: (fields?: readonly string[]) => string | null;
  /** 成功したら結果を、断られたらnullを返す */
  run: <K extends Op>(op: K, args: Ops[K]) => Promise<OpResult<K> | null>;
}

export function useAction(): Action {
  const client = useContext(ClientContext);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ error: string; field: string | null } | null>(null);
  const run = useCallback(
    async <K extends Op>(op: K, args: Ops[K]): Promise<OpResult<K> | null> => {
      setBusy(true);
      try {
        const result = await client.do(op, args);
        setFailure(null);
        return result;
      } catch (e) {
        const known = e instanceof Refused;
        const error = known
          ? e.message
          : `操作を送信できませんでした。もう一度試してください（${messageOf(e)}）。`;
        setFailure({ error, field: known ? (e.field ?? null) : null });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [client],
  );
  const error = failure?.error ?? null;
  const field = failure?.field ?? null;
  return {
    busy,
    error,
    field,
    errorOf: (name) => (field === name && error !== null ? error : undefined),
    general: (fields = []) => (field !== null && fields.includes(field) ? null : error),
    run,
  };
}
