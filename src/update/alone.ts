import { createHash } from 'node:crypto';
import net from 'node:net';
import { foldPath, WIN } from '../server/common/proc.ts';

/**
 * 同じフォルダの更新を、一度に1つだけにする。すでに動いていればnull。
 * ファイルの印と違い、プロセスが終わると必ず消えるので、途中で閉じても残らない。
 */
export async function alone(root: string): Promise<net.Server | null> {
  const id = createHash('sha256').update(foldPath(root)).digest('hex').slice(0, 16);
  const name = `kiro-manager-update-${id}`;
  const server = net.createServer();
  return await new Promise((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRINUSE') resolve(null);
      else reject(e);
    });
    server.listen(WIN ? `\\\\.\\pipe\\${name}` : `\0${name}`, () => {
      // 開いたままでも、更新が終わればプロセスを終われる
      server.unref();
      resolve(server);
    });
  });
}
