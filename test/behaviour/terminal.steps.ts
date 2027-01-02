// 「ターミナル」のシナリオの手順。本物のシェルを動かす。
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect } from 'vitest';
import { VERSION } from '../../src/shared/version.ts';
import { TMP } from '../support/boot.ts';
import { Viewer } from '../support/terminal.ts';
import type { AppWorld } from './app-world.ts';
import type { Steps } from './steps.ts';

const SCRIPTS = path.join(TMP, 'コマンド 集');
fs.mkdirSync(SCRIPTS, { recursive: true });
/** 打ったコマンドの文と見分けられるよう、出す文は、コマンドの文には入れない */
const FILES = {
  ask: "process.stdout.write('名前は？');process.stdin.once('data',(d)=>{console.log(`こんにちは、${String(d).trim()}さん`);process.exit();});",
  wait: "import fs from 'node:fs';fs.writeFileSync(process.argv[2],String(process.pid));console.log('動'+'作中');setInterval(()=>{},1000);",
  shell: "import fs from 'node:fs';fs.writeFileSync(process.argv[2],String(process.ppid));",
  look: "import fs from 'node:fs';fs.writeFileSync(process.argv[2]+'.part',JSON.stringify({cwd:process.cwd(),cols:process.stdout.columns,env:process.env}));fs.renameSync(process.argv[2]+'.part',process.argv[2]);",
};
for (const [name, text] of Object.entries(FILES))
  fs.writeFileSync(path.join(SCRIPTS, `${name}.mjs`), text);

interface Seen {
  id: string;
  viewer: Viewer;
  /** 終わらないコマンドの番号 */
  pid: number;
}
const seen = new WeakMap<AppWorld, Seen>();
const TERM_KEYS = ['dir', 'id', 'name', 'over', 'place', 'project', 'shell'];
/** シェルごとの、コマンドが動いたフォルダ */
const ranIn = new WeakMap<AppWorld, Map<string, string>>();
const now = (w: AppWorld): Seen => {
  const s = seen.get(w);
  if (s === undefined) throw new Error('ターミナルを開いていません');
  return s;
};

const placeOf = async (w: AppWorld, name: string): Promise<{ id: string; dir: string }> => {
  const place = (await w.view()).places.find((p) => p.name === name);
  if (place === undefined) throw new Error(`ワークスペース「${name}」がありません`);
  return place;
};
async function open(w: AppWorld, place: string | null, shell: string | null = null): Promise<void> {
  const x = await w.tool();
  const { id } = await x.do('openTerm', { project: x.project, place, shell });
  // 一覧に出るものが、今開いたターミナルそのもので、ほかの情報が混ざっていない
  const made = (await w.view()).terms.find((t) => t.id === id);
  expect(Object.keys(made ?? {}).toSorted()).toEqual(TERM_KEYS);
  seen.set(w, { id, viewer: new Viewer(x, id), pid: 0 });
}
async function type(w: AppWorld, text: string): Promise<void> {
  await (await w.tool()).do('typeTerm', { id: now(w).id, text });
}
const command = (name: keyof typeof FILES, file = ''): string =>
  `node "${path.join(SCRIPTS, `${name}.mjs`)}"${file === '' ? '' : ` "${file}"`}\r`;
const fresh = (): string => path.join(SCRIPTS, randomBytes(4).toString('hex'));

async function written(file: string): Promise<string> {
  const end = Date.now() + (process.platform === 'win32' ? 90_000 : 15_000);
  for (; !fs.existsSync(file) || fs.readFileSync(file, 'utf8') === ''; await sleep(40))
    if (Date.now() > end) throw new Error('コマンドが動きません');
  return fs.readFileSync(file, 'utf8');
}
interface Looked {
  cwd: string;
  cols: number;
  env: Record<string, string>;
}
/** ターミナルの中でコマンドを動かし、見えたものを受け取る */
async function lookIn(w: AppWorld): Promise<Looked> {
  const file = fresh();
  await type(w, command('look', file));
  return JSON.parse(await written(file)) as Looked;
}
const real = (dir: string): string => fs.realpathSync.native(dir);

const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

async function refused(w: AppWorld, op: string, args: object, why: string): Promise<void> {
  const r = await (await w.tool()).raw(op, args);
  expect(r.status).toBe(409);
  expect(((await r.json()) as { error: string }).error).toContain(why);
}

/** 見出しを変えて、文字を読む求めと、打つ求めを送る。どちらも断られるはず */
async function shutOut(
  w: AppWorld,
  headers: http.OutgoingHttpHeaders,
  code: number,
): Promise<void> {
  const x = await w.tool();
  const { id } = now(w);
  const { port } = new URL(x.url);
  const send = async (method: string, at: string, body = ''): Promise<number> =>
    await new Promise((resolve, reject) => {
      const q = http.request(
        {
          host: '127.0.0.1',
          port,
          path: at,
          method,
          headers: { 'content-type': 'application/json', ...headers },
        },
        (r) => {
          r.resume();
          resolve(r.statusCode ?? 0);
        },
      );
      q.on('error', reject);
      q.end(body);
    });
  expect(await send('GET', `/api/term?id=${id}`)).toBe(code);
  const text = JSON.stringify({ op: 'typeTerm', id, text: 'exit\r' });
  expect(await send('POST', '/api/do', text)).toBe(code);
}

/** フォルダ名の変更中に開いた結果 */
const late = new WeakMap<AppWorld, string>();

/** 閉じた直後からの、フォルダ名の変更の結果 */
interface Tried {
  /** 断られた理由 */
  whys: string[];
  /** 名前が変わった時に、シェルがまだ動いていた */
  hurt: boolean;
}
const tried = new WeakMap<AppWorld, Tried>();

export const terminalSteps: Steps<AppWorld> = {
  'プロジェクトのフォルダで、ターミナルを開く': async (w) => await open(w, null),
  'プロジェクトのフォルダで、ターミナルを開いている': async (w) => await open(w, null),
  'プロジェクトのフォルダで、ターミナルを{}つ開いている': async (w, count) => {
    for (let i = 0; i < Number(count); i++) await open(w, null);
  },
  'プロジェクト「{}」のフォルダで、ターミナルを開く': async (w, name) => {
    const x = await w.tool();
    x.project = (await x.view()).projects.find((p) => p.name === name)?.id ?? '';
    await open(w, null);
  },
  'ワークスペース「{}」のフォルダで、ターミナルを開く': async (w, name) =>
    await open(w, (await placeOf(w, name)).id),
  '選べるシェルを1つずつ選んで、プロジェクトのフォルダでターミナルを開く': async (w) => {
    const { shells } = await w.view();
    expect(shells.length).toBeGreaterThan(1);
    const found = new Map<string, string>();
    // WSLの中のLinuxに、nodeがあるとは限らない
    for (const shell of shells.filter((s) => !s.startsWith('WSL'))) {
      await open(w, null, shell);
      expect((await w.view()).terms.at(-1)?.shell).toBe(shell);
      found.set(shell, (await lookIn(w)).cwd);
    }
    ranIn.set(w, found);
  },
  'どのシェルのコマンドも、プロジェクトのフォルダで動く': async (w) => {
    const home = real(await w.inProject('.'));
    for (const [shell, dir] of ranIn.get(w) ?? []) expect(real(dir), shell).toBe(home);
  },
  'シェルを選ばなければ、選べるシェルの初めのもので開く': async (w) => {
    const { terms, shells } = await w.view();
    expect(terms.map((t) => t.shell)).toEqual(shells.slice(0, 1));
    if (process.platform === 'win32') expect(shells[0]).toBe('PowerShell 7');
  },
  '選べないシェルで開くと、「{}」と断られる': async (w, why) => {
    const x = await w.tool();
    for (const shell of ['C:\\Windows\\System32\\calc.exe', ''])
      await refused(w, 'openTerm', { project: x.project, place: null, shell }, why);
  },
  'ターミナルのコマンドは、プロジェクトのフォルダで動く': async (w) =>
    expect(real((await lookIn(w)).cwd)).toBe(real(await w.inProject('.'))),
  'ターミナルのコマンドは、「{}」のフォルダで動く': async (w, name) =>
    expect(real((await lookIn(w)).cwd)).toBe(real((await placeOf(w, name)).dir)),
  'ターミナルで、名前を聞くコマンドを実行する': async (w) => {
    await type(w, command('ask'));
    await now(w).viewer.until((t) => t.includes('名前は？'), '名前は？');
  },
  'ターミナルで、終わらないコマンドを実行する': async (w) => {
    const file = fresh();
    await type(w, command('wait', file));
    now(w).pid = Number(await written(file));
    await now(w).viewer.until((t) => t.includes('動作中'), '動作中');
  },
  'ターミナルに「{}」と打つ': async (w, text) => await type(w, `${text}\r`),
  'ターミナルに「{}」と出る': async (w, text) =>
    await now(w).viewer.until((t) => t.includes(text), text),
  'ターミナルでCtrl+Cを押す': async (w) => await type(w, '\u0003'),
  '終わらないコマンドは、もう動いていない': async (w) => {
    const { pid } = now(w);
    for (const end = Date.now() + 20_000; alive(pid) && Date.now() < end;) await sleep(50);
    expect(alive(pid)).toBe(false);
  },
  'もう一度起動しても、開いているターミナルは{}つ': async (w, count) => {
    await w.restart();
    expect((await w.view()).terms).toHaveLength(Number(count));
  },
  'ターミナルで、次のコマンドを実行できる': async (w) => {
    // 止めた直後に打った文字は、シェルが読み捨てることがある。人と同じく、入力を待つ形に戻ってから打つ
    await now(w).viewer.until((t) => /[>$#%]$/.test(t.trimEnd()), 'シェルの入力待ち');
    expect((await lookIn(w)).cwd).not.toBe('');
  },
  '画面を開き直して、同じターミナルを見る': async (w) => {
    const { id, viewer } = now(w);
    viewer.close();
    seen.set(w, { id, viewer: new Viewer(await w.tool(), id), pid: 0 });
  },
  'ターミナルの大きさを、横{}文字、縦{}行にする': async (w, cols, rows) =>
    await (
      await w.tool()
    ).do('resizeTerm', { id: now(w).id, cols: Number(cols), rows: Number(rows) }),
  'ターミナルのコマンドは、横を{}文字と答える': async (w, cols) =>
    expect((await lookIn(w)).cols).toBe(Number(cols)),
  ターミナルを閉じる: async (w) => {
    await (await w.tool()).do('closeTerm', { id: now(w).id });
  },
  '開いているターミナルは{}つ': async (w, count) => {
    const x = await w.tool();
    await x.until((v) => v.terms.length === Number(count), `ターミナルが${count}つ`);
  },
  許可は1回も求められない: (w) => w.neverAsked(),
  'アプリの記録のどこにも、「{}」はない': async (w, text) => {
    const { data } = await w.tool();
    const files = fs
      .readdirSync(data, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => path.join(f.parentPath, f.name));
    expect(files.length).toBeGreaterThan(0);
    // SQLiteの記録は、文字をUTF-8のまま持つ
    const kept = files.filter((f) => fs.readFileSync(f).includes(Buffer.from(text)));
    expect(kept).toEqual([]);
  },
  '一覧にないワークスペースでターミナルを開くと、「{}」と断られる': async (w, why) => {
    const x = await w.tool();
    await refused(w, 'openTerm', { project: x.project, place: 'l999', shell: null }, why);
    const { id } = await x.do('newProject', { name: 'ほか', folder: 'hoka' });
    const dir = path.join(fs.mkdtempSync(path.join(TMP, 'term-')), 'x');
    fs.mkdirSync(dir);
    const other = { name: 'ほかの分', base: '', about: '', prepare: '', test: '' };
    const place = await x.do('addPlace', { ...other, project: id, dir });
    await refused(w, 'openTerm', { project: x.project, place: place.id, shell: null }, why);
  },
  'プロジェクトのフォルダでターミナルを開くと、「{}」と断られる': async (w, why) =>
    await refused(
      w,
      'openTerm',
      { project: (await w.tool()).project, place: null, shell: null },
      why,
    ),
  'プロジェクトのフォルダ名を変更すると、「{}」と断られる': async (w, why) =>
    await refused(w, 'moveProject', { id: (await w.tool()).project, folder: 'betsu' }, why),
  'ターミナルを閉じ始めてすぐに、フォルダ名を変更できるまで繰り返す': async (w) => {
    const x = await w.tool();
    // シェルが起動したコマンドの親が、シェル
    const file = fresh();
    await type(w, command('shell', file));
    const pid = Number(await written(file));
    expect(alive(pid)).toBe(true);
    const closing = x.do('closeTerm', { id: now(w).id });
    const got: Tried = { whys: [], hurt: false };
    for (const end = Date.now() + 30_000; ; await sleep(20)) {
      const r = await x.raw('moveProject', { id: x.project, folder: 'betsu' });
      if (r.ok) {
        got.hurt = alive(pid);
        break;
      }
      got.whys.push(((await r.json()) as { error: string }).error);
      if (Date.now() > end) throw new Error(`フォルダ名を変更できません: ${got.whys.at(-1)}`);
    }
    await closing;
    tried.set(w, got);
  },
  'フォルダ名が変わったのは、シェルが終わった後で、それまでは「{}」か「{}」と断られた': async (
    w,
    wait,
    open,
  ) => {
    const got = tried.get(w);
    expect(got?.hurt).toBe(false);
    // Windowsでは、シェルが終わった直後に、フォルダをまだ放していないことがある。その時は、名前の変更そのものが失敗する
    const os = process.platform === 'win32' ? 'フォルダ名を変更できません' : wait;
    for (const why of got?.whys ?? [])
      expect(
        [wait, open, os].some((x) => why.includes(x)),
        why,
      ).toBe(true);
    expect(path.basename((await w.view()).projects[0]?.dir ?? '')).toBe('betsu');
  },
  '終了に時間のかかるツールが、プロジェクトのフォルダで動いている': async (w) => {
    w.options = { bad: 'stubborn' };
    const x = await w.tool();
    await x.do('say', { project: x.project, text: '1つ目' });
    await x.until(
      (v) => v.msgs.some((m) => m.who === 'main') && v.projects[0]?.main === 'idle',
      '返事',
    );
  },
  'フォルダ名を変更し始めてすぐに、ターミナルを開く': async (w) => {
    const x = await w.tool();
    const moving = x.do('moveProject', { id: x.project, folder: 'betsu' });
    const opened = await x
      .do('openTerm', { project: x.project, place: null, shell: null })
      .then(() => '開けた', String);
    await moving;
    late.set(w, opened);
  },
  'ターミナルは「{}」と断られ、フォルダ名は変わる': async (w, why) => {
    expect(late.get(w)).toContain(why);
    expect(path.basename((await w.view()).projects[0]?.dir ?? '')).toBe('betsu');
  },
  'プロジェクトを、フォルダも一緒に削除する': async (w) => {
    const x = await w.tool();
    const id = x.project;
    const { preview } = await x.do('deleteProject', { id, sure: false, stamp: '', folder: true });
    const stamp = preview?.stamp ?? '';
    const done = await x.do('deleteProject', { id, sure: true, stamp, folder: true });
    expect(done).toEqual({ preview: null, changed: false, left: [] });
  },
  '鍵のない相手には、ターミナルの文字を渡さず、打たせない': async (w) => {
    await shutOut(w, {}, 401);
    await shutOut(w, { 'x-key': 'a'.repeat(32), 'x-app': VERSION }, 401);
  },
  'ほかのページからは、ターミナルの文字を渡さず、打たせない': async (w) => {
    const key = { 'x-key': (await w.tool()).key, 'x-app': VERSION };
    await shutOut(w, { ...key, origin: 'http://evil.example' }, 403);
    await shutOut(w, { ...key, host: 'evil.example' }, 403);
  },
  'ターミナルのコマンドに、アプリの鍵や設定は渡らない': async (w) => {
    const { env } = await lookIn(w);
    expect(Object.keys(env).filter((k) => k.startsWith('KM_'))).toEqual([]);
    expect(JSON.stringify(env)).not.toContain((await w.tool()).key);
  },
};
