import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/自動承認の相談の画面' };

export const 案は_今との違いと_動くものの例を見てから使う = scenario(
  '自動承認の相談の画面',
  '案は、今との違いと、動くものの例を見てから使う',
);

export const 案は_使う前に自分で直せる = scenario(
  '自動承認の相談の画面',
  '案は、使う前に自分で直せる',
);

export const 読み取れない案では_使うボタンを出さない = scenario(
  '自動承認の相談の画面',
  '読み取れない案では、使うボタンを出さない',
);
export const 直した案は_続けて相談しても残る = scenario(
  '自動承認の相談の画面',
  '直した案は、続けて相談しても残る',
);
