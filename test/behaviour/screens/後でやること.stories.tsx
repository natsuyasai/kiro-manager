import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/後でやること' };

export const 書き留めて_後で始める = scenario('後でやること', '書き留めて、後で始める');
export const 書き留めたことを削除する = scenario('後でやること', '書き留めたことを削除する');
