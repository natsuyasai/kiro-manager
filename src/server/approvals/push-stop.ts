// プッシュを、Gitの設定で止める。コマンドの文を見るだけでは、スクリプトやほかの道具の中からのプッシュを見つけられない。
// Kiroを起動する時に、このファイルを読むGitの設定を環境変数で渡す。中身を書き換えると、動いているKiroにもすぐに効く。
import fs from 'node:fs';
import path from 'node:path';

/** 送り先のアドレスの前に付く。Gitは知らない方式なので、つなぐ前に失敗する */
export const STOPPED_BY = 'kiro-manager-stops-push';

const STOP = `# Agent Projects（kiro-manager）: プッシュを止める設定。利用者が自動承認の範囲で「プッシュ」を拒否している間だけ入る
[url "${STOPPED_BY}://"]
	pushInsteadOf = ""
`;
const OPEN = '# Agent Projects（kiro-manager）: プッシュは止めていない\n';

export class PushStop {
  readonly #dir: string;

  constructor(data: string) {
    this.#dir = path.join(data, 'git-push');
  }

  #file(project: string): string {
    return path.join(this.#dir, `${project}.gitconfig`);
  }

  set(project: string, stop: boolean): void {
    fs.mkdirSync(this.#dir, { recursive: true });
    fs.writeFileSync(this.#file(project), stop ? STOP : OPEN);
  }

  drop(project: string): void {
    fs.rmSync(this.#file(project), { force: true });
  }

  /** Kiroに渡す環境変数。利用者が同じ仕組みを使っていれば、その後ろに足す */
  env(project: string, now: NodeJS.ProcessEnv): Record<string, string> {
    const count = Number(now['GIT_CONFIG_COUNT'] ?? 0);
    const at = Number.isInteger(count) && count > 0 ? count : 0;
    return {
      GIT_CONFIG_COUNT: String(at + 1),
      [`GIT_CONFIG_KEY_${at}`]: 'include.path',
      [`GIT_CONFIG_VALUE_${at}`]: this.#file(project).replaceAll('\\', '/'),
    };
  }
}
