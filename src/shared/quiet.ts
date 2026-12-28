// Kiroが黙っている時に、いつ、何と知らせるか。
import type { ActorView, KiroStage } from './types.ts';

/**
 * 知らせるまでの秒数。
 * Kiroの公開の報告では、動いている時でも、答えが8〜29秒遅れることがある。その倍を待つ。
 * コマンドの実行中は、黙っているのが普通なので、長く待つ
 */
export const QUIET = 60;
export const QUIET_TOOL = 120;

export const STAGE_TEXT: Record<KiroStage, string> = {
  boot: 'Kiroの起動',
  model: 'モデルの指定',
  reply: '応答',
};

/** コマンドなどの操作が、まだ終わっていない */
const working = (a: ActorView): boolean => a.tools.some((t) => t.status === 'in_progress');

export const isQuiet = (a: ActorView | null | undefined): a is ActorView =>
  a !== null && a !== undefined && a.quiet >= (working(a) ? QUIET_TOOL : QUIET);

/** 待っている段階と、考えられること */
export function quietNote(a: ActorView): string {
  if (a.limited === true) return 'Kiroが、利用の制限を知らせています。';
  if (a.stage === 'boot')
    return `${STAGE_TEXT.boot}を待っています。文は、まだKiroに渡していません。`;
  if (a.stage === 'model')
    return `${STAGE_TEXT.model}を待っています。文は、まだKiroに渡していません。`;
  return working(a)
    ? 'Kiroの操作が終わるのを待っています。時間のかかるコマンドのこともあります。'
    : '文はKiroに渡しました。長く考えているだけのこともあります。';
}
