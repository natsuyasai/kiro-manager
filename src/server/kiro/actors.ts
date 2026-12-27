// Kiroの起動と停止、1回ごとのやり取り。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as Git from '../changes/git.ts';
import type { Core } from '../common/core.ts';
import { Fail, found } from '../common/errors.ts';
import type { Json } from '../common/json.ts';
import type { ProcRecord } from '../common/store.ts';
import { isMain, random } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import { Agent } from './acp.ts';
import type { Session } from './acp.ts';
import { again, readReport } from './blocks.ts';
import type { ReadReport, Unread } from './blocks.ts';
import { countMcp } from './mcp.ts';

const LATE_MS = Number(process.env['KM_LATE_MS'] ?? 4000);

/** 手が空いていても起動したままにするKiroの数。メインセッションと作業のそれぞれ */
const WARM = 3;

export interface Actor {
  id: string;
  agent: Agent;
  session: Session | null;
  busy: boolean;
  key: string;
  live: string;
  flow: boolean;
  note: string;
  procs: ProcRecord[];
  /** 最後に使った時刻 */
  used: number;
  /** 応答の中で読み終えた長さ */
  seen: number;
  lateTimer: NodeJS.Timeout | undefined;
  onLate: ((r: ReadReport) => void) | null;
}

type Turn<T> = { read: T | Unread; raw: string; open: number };

/** フォルダの中のファイルの名前と中身の印 */
function fingerprint(dir: string): string {
  try {
    return fs
      .readdirSync(dir)
      .map((f) => `${f}:${Git.hashFile(path.join(dir, f))}`)
      .join('|');
  } catch {
    return '';
  }
}

export class Actors {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly running = new Map<string, Actor>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  #mcpFiles(cwd: string): string[] {
    const own = process.env['KIRO_HOME'] ?? '';
    const home = path.isAbsolute(own) ? own : path.join(os.homedir(), '.kiro');
    const files = [path.join(cwd, '.kiro', 'settings', 'mcp.json')];
    if (!this.#core.options.practice) files.push(path.join(home, 'settings', 'mcp.json'));
    return files.filter((f) => {
      try {
        return countMcp(fs.readFileSync(f, 'utf8')) !== 0;
      } catch {
        return false;
      }
    });
  }

  async startActor(
    id: string,
    cwd: string,
    onAsk: (tool: Json) => Promise<boolean>,
    onDone: (tool: Json) => void = () => undefined,
  ): Promise<Actor> {
    await this.#coolDown(id);
    const bad = this.#mcpFiles(cwd);
    if (bad.length > 0) {
      const where = `次のファイルの登録を無効にしてから、再開してください: ${bad.join('、')}`;
      throw new Fail('MCPサーバーが有効になっているため、Kiroを起動しませんでした', where);
    }
    const agents = path.join(cwd, '.kiro', 'agents');
    const before = fingerprint(agents);
    // oxlint-disable-next-line prefer-const -- 下のonFlowが、作り終わる前の自分を見る
    let actor: Actor;
    const agent = new Agent({
      cmd: this.#core.options.kiro.cmd,
      args: [...this.#core.options.kiro.pre, 'acp', '--agent-engine=v3'],
      cwd,
      hooks: this.#core.settings().hooks,
      env: {
        ...process.env,
        KIRO_AGENT_CONFIG_DIR: path.join(this.#core.options.data, 'agents'),
        ...(this.#core.options.practice
          ? { KM_PRACTICE: path.join(this.#core.options.data, 'practice-') }
          : {}),
      },
      onAsk,
      onDone,
      onFlow: (kind) => {
        if (kind === 'run_start') actor.flow = true;
      },
      onDead: () => {
        for (const a of this.#parts.permits.asks.values()) if (a.view.actor === id) a.answer(false);
        this.#core.touch();
      },
    });
    actor = {
      id,
      agent,
      session: null,
      busy: false,
      key: '',
      live: '',
      flow: false,
      note: '',
      procs: [],
      used: Date.now(),
      seen: 0,
      lateTimer: undefined,
      onLate: null,
    };
    this.running.set(id, actor);
    try {
      await agent.boot();
      actor.session = await agent.open(cwd, (when) => {
        // 応答の後に届いた知らせで、済んだ返答をもう一度「途中」として見せない
        if (when === 'late') this.#late(actor);
        else actor.live = actor.session?.text ?? '';
        this.#core.touch();
      });
      actor.procs = (await agent.tree()).map((p) =>
        this.#core.store.put('proc', { id: `${p.pid}-${p.start}`, ...p }),
      );
    } catch (e) {
      await this.stopActor(id);
      throw e;
    }
    if (fingerprint(agents) !== before) {
      actor.note =
        'Kiroが起動した時に .kiro/agents の形式を書き換えました。コミットに含まれていないか確認してください。';
    }
    return actor;
  }

  async stopActor(id: string): Promise<void> {
    const actor = this.running.get(id);
    if (actor === undefined) return;
    clearTimeout(actor.lateTimer);
    await actor.agent.stop();
    for (const p of actor.procs) this.#core.store.del('proc', p.id);
    if (this.running.get(id) === actor) this.running.delete(id);
    this.#core.touch();
  }

  /** 手の空いたKiroが多すぎたら、長く使っていない順に止める。次は記録から始め直す */
  async #coolDown(next: string): Promise<void> {
    const idle = [...this.running.values()]
      .filter((a) => !a.busy && a.id !== next && isMain(a.id) === isMain(next))
      .toSorted((a, b) => a.used - b.used);
    const extra = idle.slice(0, Math.max(0, idle.length - WARM + 1));
    await Promise.all(extra.map(async (a) => await this.stopActor(a.id)));
  }

  /** 1回の応答。枠を読めなければ、1回だけ理由を示して聞き直す */
  async converse<T extends { ok: true }>(
    actor: Actor,
    text: string,
    rule: (key: string) => string,
    read: (text: string, key: string) => T | Unread,
  ): Promise<Turn<T>> {
    const session = found(actor.session, 'Kiroとの会話が始まっていません。');
    actor.busy = true;
    actor.live = '';
    const once = async (question: string): Promise<{ text: string; open: number }> => {
      const r = await session.prompt(question);
      if (r.cancelled) throw new Fail('応答が取り消された');
      return r;
    };
    try {
      actor.key = random();
      const first = await once(text + rule(actor.key));
      const result = read(first.text, actor.key);
      if (result.ok) return { read: result, raw: first.text, open: first.open };
      actor.key = random();
      const second = await once(again(result, rule(actor.key)));
      return {
        read: read(second.text, actor.key),
        raw: `${first.text}\n\n――― 聞き直し ―――\n\n${second.text}`,
        open: first.open + second.open,
      };
    } finally {
      actor.busy = false;
      actor.used = Date.now();
      actor.live = '';
      this.#core.touch();
    }
  }

  /** 応答が終わった後にKiroが自分から話した時（裏のコマンドが終わった時など） */
  #late(actor: Actor): void {
    if (actor.busy) return;
    clearTimeout(actor.lateTimer);
    actor.lateTimer = setTimeout(() => {
      const { session, onLate } = actor;
      if (actor.busy || onLate === null || session === null) return;
      const r = readReport(session.text.slice(actor.seen), actor.key);
      actor.seen = session.text.length;
      if (r.ok) onLate(r);
    }, LATE_MS);
  }
}
