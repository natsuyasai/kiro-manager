// 性質を確かめるテストで使う、でたらめな入力の作り方。
import * as fc from 'fast-check';

const JAPANESE = Array.from('あいう漢字カタカナ、。「」～ー％𠮷👨‍👩‍👧é');
/** 日本語、記号、改行の入った文 */
export const words = fc.string({
  unit: fc.oneof(
    fc.constantFrom(...JAPANESE),
    fc.constantFrom('\n', '`', '"', '\\', '{', '}', ' ', '\t'),
    fc.string({ minLength: 1, maxLength: 1 }),
  ),
  maxLength: 60,
});
/** 空白だけではない文 */
export const text = words.filter((s) => s.trim() !== '' && !s.includes('\uFFFD'));
/** 枠の中に入っても、枠の終わりと取り違えない文 */
export const plain = text.filter((s) => !s.includes('```'));

export const fileName = fc
  .string({
    unit: fc.constantFrom(...Array.from('abcXYZ019_-日本語ファイル')),
    minLength: 1,
    maxLength: 8,
  })
  .filter((s) => !/^(node_modules|venv)$/i.test(s));
export const relPath = fc.array(fileName, { minLength: 1, maxLength: 4 }).map((p) => p.join('/'));
export const content = fc.oneof(
  words.map((s) => Buffer.from(s)),
  fc.uint8Array({ maxLength: 40 }).map((b) => Buffer.from(b)),
);
