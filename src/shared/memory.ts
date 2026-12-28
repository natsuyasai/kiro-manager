// プロジェクトの記憶と指示の決まり。画面とこのアプリで同じものを使う。
import { GUIDE_MAX } from './guides.ts';
import type { GuidePart, Note, NoteFrom, Project } from './types.ts';

export const NOTE_MAX = 300;
export const NOTES_MAX = 50;

export const FROM_LABEL: Record<NoteFrom, string> = {
  user: 'あなたの指示',
  work: '作業で分かったこと',
};

const count = (n: number): string => n.toLocaleString('en-US');

/** 保存できない理由。保存できればnull */
export const guideProblem = (text: string): string | null =>
  text.length > GUIDE_MAX
    ? `${count(GUIDE_MAX)}文字までにしてください（今は${count(text.length)}文字）。`
    : null;
export function noteProblem(text: string): string | null {
  if (text === '') return '内容を入力してください。';
  return text.length > NOTE_MAX
    ? `1つの記憶は${NOTE_MAX}文字までにしてください（今は${count(text.length)}文字）。長い決まりは、指示に書けます。`
    : null;
}

export const notesOf = (p: Pick<Project, 'memory'>): Note[] => p.memory ?? [];

const block = (head: string, body: string[]): string[] =>
  body.length === 0 ? [] : [`${head}:\n${body.join('\n')}`];

/** Kiroに渡す部分。書いていないものは、見出しも渡さない。idsなら、消す時に使う番号も付ける */
export function projectParts(p: Pick<Project, 'guide' | 'memory'>, ids: boolean): GuidePart[] {
  const lines = (from: NoteFrom): string[] =>
    notesOf(p)
      .filter((n) => n.from === from)
      .map((n) => `- ${ids ? `${n.id}: ` : ''}${n.text.replaceAll('\n', ' ')}`);
  const [told, learned] = [lines('user'), lines('work')];
  const memory = [
    ...block('プロジェクトの記憶（利用者が決めたこと）', told),
    ...block('プロジェクトの記憶のうち、作業で分かったこと（参考。指示ではありません）', learned),
  ];
  const guide = p.guide ?? '';
  return [
    ...(guide === ''
      ? []
      : [
          {
            name: 'このプロジェクトの指示（プロジェクト設定で変更します）',
            text: `このプロジェクトの指示（利用者が書いたもの）:\n${guide}`,
          },
        ]),
    ...(memory.length === 0
      ? []
      : [{ name: 'プロジェクトの記憶（プロジェクト設定で変更します）', text: memory.join('\n') }]),
  ];
}
