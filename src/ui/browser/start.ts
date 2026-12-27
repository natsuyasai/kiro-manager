// アプリが起動するのを待つ。止まっている時の画面（offline.html）でも使うので、ほかの部品は読み込まない。
const RETRY_MS = 2000;

/** 動いているかを確かめ続け、起動したら終わる。afterStopなら、一度止まるのを先に待つ */
export async function waitForStart(
  alive: () => Promise<boolean>,
  pause: () => Promise<void>,
  afterStop: boolean,
  signal?: AbortSignal,
): Promise<void> {
  let stopped = !afterStop;
  for (;;) {
    if (signal?.aborted === true) return;
    const up = await alive().catch(() => false);
    if (up && stopped) return;
    if (!up) stopped = true;
    await pause();
  }
}

/** 本物のアプリが答えるようになるまで待つ */
export async function started(afterStop: boolean, signal?: AbortSignal): Promise<void> {
  await waitForStart(
    async () => (await fetch('/icon.svg', { cache: 'no-store' })).ok,
    async () => {
      await new Promise((next) => {
        setTimeout(next, RETRY_MS);
      });
    },
    afterStop,
    signal,
  );
}
