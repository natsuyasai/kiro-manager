// ターミナルを、画面と同じ受け取り方で見る道具。
import { setTimeout as sleep } from 'node:timers/promises';
import headless from '@xterm/headless';
import type { TermEvent } from '../../src/shared/types.ts';
import type { Tool } from './boot.ts';

const WAIT_MS = process.platform === 'win32' ? 90_000 : 15_000;

export class Viewer {
  readonly #term = new headless.Terminal({ cols: 80, rows: 24, allowProposedApi: true });
  readonly #stop = new AbortController();
  over = false;

  constructor(x: Tool, id: string) {
    void this.#read(x, id).catch(() => undefined);
  }

  #take(e: TermEvent): void {
    if (e.kind === 'start') this.#term.resize(e.cols, e.rows);
    if (e.kind === 'start' || e.kind === 'out') this.#term.write(e.text);
    if (e.kind === 'size') this.#term.resize(e.cols, e.rows);
    if (e.kind === 'over') this.over = true;
  }

  async #read(x: Tool, id: string): Promise<void> {
    const r = await x.fetch(`/api/term?id=${id}`, { signal: this.#stop.signal });
    let rest = '';
    const decoder = new TextDecoder();
    for await (const part of r.body ?? []) {
      const lines = (rest + decoder.decode(part, { stream: true })).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) this.#take(JSON.parse(line) as TermEvent);
    }
  }

  /** 今見えている文字。幅で折り返した行は、つなげる */
  get text(): string {
    const { active } = this.#term.buffer;
    let out = '';
    for (let i = 0; i < active.length; i++) {
      const line = active.getLine(i);
      out += `${line?.isWrapped === true ? '' : '\n'}${line?.translateToString(true) ?? ''}`;
    }
    return out;
  }

  async until(ok: (text: string) => boolean, what: string): Promise<void> {
    for (const end = Date.now() + WAIT_MS; !ok(this.text); await sleep(40))
      if (Date.now() > end) throw new Error(`ターミナルに出ません: ${what}\n${this.text.trim()}`);
  }

  close(): void {
    this.#stop.abort();
    this.#term.dispose();
  }
}
