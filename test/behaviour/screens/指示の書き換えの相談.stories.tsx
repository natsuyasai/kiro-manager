import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/指示の書き換えの相談' };

export const 案は_今の文との違いを見てから欄に入れ_保存するまで伝わらない = scenario(
  '指示の書き換えの相談',
  '案は、今の文との違いを見てから欄に入れ、保存するまで伝わらない',
);
export const 読み取れない案では_欄に入れるボタンを出さない = scenario(
  '指示の書き換えの相談',
  '読み取れない案では、欄に入れるボタンを出さない',
);
export const プロジェクトを開いていない時は_相談できない理由が分かる = scenario(
  '指示の書き換えの相談',
  'プロジェクトを開いていない時は、相談できない理由が分かる',
);
