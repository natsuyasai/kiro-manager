// 新しい版のフォルダで、pnpmを動かす。
import { spawn } from 'node:child_process';
import { AGAIN } from '../server/common/entry.ts';
import { run, WIN } from '../server/common/proc.ts';
import { Stop } from './stop.ts';

const DOT_MS = 5000;

export interface PnpmResult {
  ok: boolean;
  text: string;
}

/**
 * 出した文はためておき、失敗した時だけ見せる。止まって見えないよう、動いている間は点を出す。
 * pnpmはWindowsではバッチファイルのことがあるので、シェルから呼ぶ。commandには決まった文だけを渡す。
 * コンソールを分けないので、ウィンドウを閉じるとpnpmも一緒に終わる。
 */
export async function pnpm(command: string, cwd: string): Promise<PnpmResult> {
  return await new Promise((resolve) => {
    const p = spawn(`pnpm ${command}`, {
      cwd,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Corepackが入口の時に、見えない所で返事を待たせない
      env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' },
    });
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

/**
 * 新しい版が指定するpnpm（package.jsonのpackageManager）を使えるか確かめる。
 * 版が違う時は、pnpmかCorepackが、指定の版を自分用のフォルダに取得して使う。ここでは何も入れない。
 */
export async function checkPnpm(wanted: string, cwd: string): Promise<void> {
  const major = /^pnpm@(\d+)/.exec(wanted)?.[1] ?? '';
  const help = [
    `次を実行してから、${AGAIN}: npm install -g pnpm@${major}`,
    'ほかの入れ方は https://pnpm.io/installation にあります。',
  ];
  if ((await run(WIN ? 'where' : 'which', ['pnpm'])).code !== 0) {
    throw new Stop('pnpmが見つかりません。', help);
  }
  const r = await pnpm('--version', cwd);
  const now = r.text.match(/^\d+\.\d+\.\d+\S*$/gm)?.at(-1);
  if (r.ok && now?.split('.')[0] === major) return;
  const seen = now === undefined ? '' : `（今は ${now}）`;
  throw new Stop(`pnpm ${major} が必要です${seen}。`, help, now === undefined ? r.text : '');
}
