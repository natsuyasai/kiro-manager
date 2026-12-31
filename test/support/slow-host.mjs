// ターミナルの部品の代わり。シェルの代わりに、部品が止められた後もしばらく動き続けるプロセスを起動する。
// その番号を、開いたフォルダの「shell.pid」に書く。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

process.once('message', ({ cwd }) => {
  const late = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1200)'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  fs.writeFileSync(path.join(String(cwd), 'shell.pid'), String(late.pid));
  process.send({ kind: 'opened', pid: late.pid });
  // 受け取り手がなくなると、アプリとのつながりが、このプロセスを動かし続けなくなる
  process.on('message', () => undefined);
});
