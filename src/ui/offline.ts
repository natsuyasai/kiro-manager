// アプリが止まっている時の画面。起動したら、いつもの画面へ戻る。
import { started } from './browser/start.ts';

await started(false);
location.reload();
