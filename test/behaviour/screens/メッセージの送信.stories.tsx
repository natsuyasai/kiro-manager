import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/メッセージの送信' };

export const Enterで送信し_ShiftとEnterで改行する = scenario(
  'メッセージの送信',
  'Enterで送信し、Shift＋Enterで改行する',
);
export const CtrlとEnterで送信する設定では_Enterは改行になる = scenario(
  'メッセージの送信',
  'Ctrl＋Enterで送信する設定では、Enterは改行になる',
);
export const 日本語の変換を確定するEnterでは送信しない = scenario(
  'メッセージの送信',
  '日本語の変換を確定するEnterでは送信しない',
);
export const CtrlとEnterの設定でも_変換の確定では送信しない = scenario(
  'メッセージの送信',
  'Ctrl＋Enterの設定でも、変換の確定では送信しない',
);
export const 何も入力していなければ_送信できない = scenario(
  'メッセージの送信',
  '何も入力していなければ、送信できない',
);
export const 新しい依頼か_進行中の依頼への指示かが_送信する前に分かる = scenario(
  'メッセージの送信',
  '新しい依頼か、進行中の依頼への指示かが、送信する前に分かる',
);
export const メインセッションが応答している間に送信した文は_応答の後に渡ると分かる = scenario(
  'メッセージの送信',
  'メインセッションが応答している間に送信した文は、応答の後に渡ると分かる',
);
export const メインセッションが停止している間は_送信すると再開すると分かる = scenario(
  'メッセージの送信',
  'メインセッションが停止している間は、送信すると再開すると分かる',
);
export const 新しい依頼は_どのページからでも書き始められる = scenario(
  'メッセージの送信',
  '新しい依頼は、どのページからでも書き始められる',
);
export const 送信キーを_アプリ設定で変える = scenario(
  'メッセージの送信',
  '送信キーを、アプリ設定で変える',
);
export const 進行中の依頼があっても_新しい依頼_からは_新しい依頼として送信する = scenario(
  'メッセージの送信',
  '進行中の依頼があっても、「新しい依頼」からは、新しい依頼として送信する',
);
export const 書きかけの文は_ほかのページやプロジェクトを開いても残る = scenario(
  'メッセージの送信',
  '書きかけの文は、ほかのページやプロジェクトを開いても残る',
);
export const 送信している間に書き足した文は_消えない = scenario(
  'メッセージの送信',
  '送信している間に書き足した文は、消えない',
);
export const 画面を読み込み直しても_書きかけの文は残る = scenario(
  'メッセージの送信',
  '画面を読み込み直しても、書きかけの文は残る',
);
