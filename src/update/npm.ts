// 新しい版のフォルダで、npmを動かす。
import { spawn } from 'node:child_process';

const DOT_MS = 5000;

export interface NpmResult {
  ok: boolean;
  text: string;
}

/**
 * 出した文はためておき、失敗した時だけ見せる。止まって見えないよう、動いている間は点を出す。
 * npmはWindowsではバッチファイルなので、シェルから呼ぶ。commandには決まった文だけを渡す。
 * コンソールを分けないので、ウィンドウを閉じるとnpmも一緒に終わる。
 */
export async function npm(command: string, cwd: string): Promise<NpmResult> {
  return await new Promise((resolve) => {
    const p = spawn(`npm ${command}`, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const parts: Buffer[] = [];
    p.stdout.on('data', (d: Buffer) => parts.push(d));
    p.stderr.on('data', (d: Buffer) => parts.push(d));
    const dots = setInterval(() => process.stdout.write('.'), DOT_MS);
    const end = (ok: boolean): void => {
      clearInterval(dots);
      resolve({ ok, text: Buffer.concat(parts).toString() });
    };
    p.on('error', (e) => {
      parts.push(Buffer.from(e.message));
      end(false);
    });
    p.on('close', (code) => {
      end(code === 0);
    });
  });
}
