// ターミナル1つにつき1つ動く、小さなプロセス。シェルをWindowsの擬似コンソールにつなぎ、文字を受け渡す。
// アプリと分けておくと、部品が落ちてもKiroのセッションは止まらない。このプロセスが終わると、シェルも終わる。
import { asJson } from '../common/json.ts';
import { messageOf } from '../common/errors.ts';

export interface HostOpen {
  kind: 'open';
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
}
export type ToHost =
  | HostOpen
  | { kind: 'type'; text: string }
  | { kind: 'size'; cols: number; rows: number }
  | { kind: 'hold'; on: boolean };

export type FromHost =
  | { kind: 'opened'; pid: number }
  | { kind: 'failed'; why: string }
  | { kind: 'out'; text: string }
  | { kind: 'over'; code: number };

const tell = (m: FromHost, then?: () => void): void => {
  process.send?.(m, undefined, undefined, () => then?.());
};

async function open(o: HostOpen): Promise<void> {
  const { spawn } = await import('node-pty');
  const { cwd, env, cols, rows } = o;
  const pty = spawn(o.file, o.args, { name: 'xterm-256color', cwd, env, cols, rows });
  tell({ kind: 'opened', pid: pty.pid });
  pty.onData((text) => tell({ kind: 'out', text }));
  pty.onExit(({ exitCode }) => tell({ kind: 'over', code: exitCode }, () => process.exit(0)));
  process.on('message', (raw) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 起動したアプリだけが、この形で渡す
    const m = asJson(raw) as unknown as ToHost;
    if (m.kind === 'type') pty.write(m.text);
    else if (m.kind === 'hold') {
      if (m.on) pty.pause();
      else pty.resume();
    } else if (m.kind === 'size') {
      try {
        pty.resize(m.cols, m.rows);
      } catch {
        // 終わったばかりのシェルの大きさは、変えられない
      }
    }
  });
}

process.on('disconnect', () => process.exit(0));
process.once('message', (raw) => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 起動したアプリだけが、この形で渡す
  open(asJson(raw) as unknown as HostOpen).catch((e: unknown) =>
    tell({ kind: 'failed', why: messageOf(e) }, () => process.exit(1)),
  );
});
