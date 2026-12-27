// Gitの差分を、行番号つきの行に分ける。
export type LineKind = 'same' | 'add' | 'del' | 'gap' | 'note';

export interface DiffLine {
  kind: LineKind;
  /** 変更後の行番号。消した行は変更前の番号 */
  number: number | null;
  text: string;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

export function parseDiff(text: string): DiffLine[] {
  const out: DiffLine[] = [];
  let before = 1;
  let after = 1;
  // 見出し（diff --git など）は、最初の区切りまで読み飛ばす
  let started = !text.startsWith('diff --');
  for (const line of text.replace(/\n$/, '').split('\n')) {
    const hunk = HUNK.exec(line);
    if (hunk !== null) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      if (out.length > 0) out.push({ kind: 'gap', number: null, text: (hunk[3] ?? '').trim() });
      started = true;
      continue;
    }
    if (!started) continue;
    const body = line.slice(1);
    if (line.startsWith('+')) out.push({ kind: 'add', number: after++, text: body });
    else if (line.startsWith('-')) out.push({ kind: 'del', number: before++, text: body });
    else if (line.startsWith(' ')) {
      out.push({ kind: 'same', number: after++, text: body });
      before++;
    } else if (line.startsWith('\\'))
      out.push({ kind: 'note', number: null, text: 'ファイルの終わりに改行がありません' });
    else if (line !== '') out.push({ kind: 'note', number: null, text: line });
  }
  return out;
}
