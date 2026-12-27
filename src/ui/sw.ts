// サービスワーカーの入口。中身は browser/worker.ts にある。
import { setUp } from './browser/worker.ts';
import type { WorkerScope } from './browser/worker.ts';

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- このファイルは、サービスワーカーとしてだけ動く
setUp(globalThis as unknown as WorkerScope);
