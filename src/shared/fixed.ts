// アプリが入れる指示（変更は非推奨）。項目の一覧、入れ替える言葉、変えた時に動かなくなることを、画面とサーバーの両方が見る。
import type { Abilities } from './tools.ts';
import type { GuideKind } from './types.ts';

/** 1つの項目に書ける長さ。返答の書き方は、初めの内容でも長い */
export const FIXED_MAX = 12_000;

export const FIXED_IDS = [
  'main-role',
  'main-rules-lead',
  'main-rules-each',
  'main-reply-lead',
  'main-reply-each',
  'task-role',
  'task-rules-worktree',
  'task-rules-plain',
  'task-rules-read',
  'task-flow',
  'task-goal',
  'task-report',
  'task-report-flow',
] as const;
export type FixedId = (typeof FIXED_IDS)[number];
export const isFixedId = (v: unknown): v is FixedId =>
  typeof v === 'string' && (FIXED_IDS as readonly string[]).includes(v);

/** 今の文。書き換えていなければ、初めの内容 */
export type Fixed = (id: FixedId) => string;

/** アプリが、送信する時に入れ替える言葉 */
export const HOLES = {
  key: '合言葉',
  max: '同時に動かせる数',
  place: 'ワークスペース名',
  folder: 'フォルダの説明',
  apart: '同じ名前のフォルダの注意',
  utf8: '文字化けの対策',
  test: 'テストの案内',
} as const;
type Hole = (typeof HOLES)[keyof typeof HOLES];
export const hole = (name: Hole): string => `{${name}}`;

const ABOUT: Record<Hole, string> = {
  合言葉: '応答ごとに変わる値。枠に写させて、その応答の枠かどうかを確かめます',
  同時に動かせる数: 'アプリ設定の、同時に実行する数',
  ワークスペース名: '作業をするワークスペースの名前',
  フォルダの説明: '作業用コピーか、本物のフォルダか',
  同じ名前のフォルダの注意:
    'プロジェクトのフォルダの作業で、ワークスペースと同じ名前のフォルダを作らせない行。要らない時は、行ごとなくなります',
  文字化けの対策: 'Windowsで日本語を表示する時の行。Windowsでなければ、行ごとなくなります',
  テストの案内: 'ワークスペースのテストのコマンドの行。決めていなければ、行ごとなくなります',
};

export interface FixedInfo {
  kind: GuideKind;
  name: string;
  /** 送信する場面 */
  when: string;
  /** 変えた時に、動かなくなるかもしれないこと */
  risk: string;
  holes: readonly Hole[];
  /** アプリが返答を読み取る時に頼る言葉。なくなると、読み取れない */
  needs: readonly string[];
  /** できるツールにだけ見せる */
  only?: keyof Abilities;
}

const LIMITS = 'コマンドの確認やプッシュの拒否などの制限は、文を変えてもゆるみません。';
const RULES_RISK = `操作の名前（"start" や "plan" など）や手順の説明を消すと、メインセッションが作業を始められなかったり、アプリに断られる操作を繰り返したりします。${LIMITS}`;
const REPLY_RISK =
  'アプリは、返答の最後の枠を読み取って動きます。枠の名前、"type" の名前、合言葉を変えると読み取れなくなり、聞き直しが続いて、依頼が進まなくなります。';
const TASK_RULES_RISK = `フォルダの外を変えようとしたり、終わり方が変わったりして、アプリに拒否されて「続行できない」で止まることが増えます。${LIMITS}`;
const REPORT_RISK =
  'アプリは、返答の最後の枠を読み取って、作業の状態を決めます。枠の名前、"status" の値、合言葉を変えると読み取れなくなり、作業が終わったことも質問も伝わらなくなります。';

export const FIXED: Record<FixedId, FixedInfo> = {
  'main-role': {
    kind: 'main',
    name: '役割の説明',
    when: '会話の初めに、プロジェクトの名前とワークスペースの一覧の前に送信します。',
    risk: 'メインセッションが、依頼を作業に分けて任せる役割だと分からなくなり、何もかも自分で進めようとすることがあります。',
    holes: [],
    needs: [],
  },
  'main-rules-lead': {
    kind: 'main',
    name: 'アプリの決まり（任せ方が「計画だけ確認する」「計画も任せる」の時）',
    when: '会話の初めに、基本の指示と追加の指示の後に送信します。',
    risk: RULES_RISK,
    holes: [HOLES.max],
    needs: [],
  },
  'main-rules-each': {
    kind: 'main',
    name: 'アプリの決まり（任せ方が「1つずつ確認する」の時）',
    when: '会話の初めに、基本の指示と追加の指示の後に送信します。',
    risk: RULES_RISK,
    holes: [HOLES.max],
    needs: [],
  },
  'main-reply-lead': {
    kind: 'main',
    name: '返答の書き方（任せ方が「計画だけ確認する」「計画も任せる」の時）',
    when: '会話の初めと、書き方を守れなかった時に、依頼の後ろに付けて送信します。',
    risk: REPLY_RISK,
    holes: [HOLES.key],
    needs: [hole(HOLES.key), '```manager', '"actions"'],
  },
  'main-reply-each': {
    kind: 'main',
    name: '返答の書き方（任せ方が「1つずつ確認する」の時）',
    when: '会話の初めと、書き方を守れなかった時に、依頼の後ろに付けて送信します。',
    risk: REPLY_RISK,
    holes: [HOLES.key],
    needs: [hole(HOLES.key), '```manager', '"actions"'],
  },
  'task-role': {
    kind: 'task',
    name: '役割の説明',
    when: '作業の初めに、プロジェクトの名前と作業の内容の前に送信します。',
    risk: '作業のセッションが、今のフォルダが作業用コピーなのか本物のフォルダなのかを取り違えることがあります。',
    holes: [HOLES.place, HOLES.folder],
    needs: [],
  },
  'task-rules-worktree': {
    kind: 'task',
    name: 'アプリの決まり（ファイルを変更する作業、Gitあり）',
    when: '作業の初めに、基本の指示と追加の指示の後に送信します。',
    risk: `${TASK_RULES_RISK} コミットについての行を消すと、変更が作業用コピーに残ったままになり、結果の確認で差分が出ません。`,
    holes: [HOLES.apart, HOLES.utf8, HOLES.test],
    needs: [],
  },
  'task-rules-plain': {
    kind: 'task',
    name: 'アプリの決まり（ファイルを変更する作業、Gitなし）',
    when: '作業の初めに、基本の指示と追加の指示の後に送信します。',
    risk: TASK_RULES_RISK,
    holes: [HOLES.apart, HOLES.utf8, HOLES.test],
    needs: [],
  },
  'task-rules-read': {
    kind: 'task',
    name: 'アプリの決まり（調査だけの作業）',
    when: '作業の初めに、基本の指示と追加の指示の後に送信します。',
    risk: `調べるだけの作業が、ファイルを変えようとして、アプリに拒否されて止まることが増えます。${LIMITS}`,
    holes: [HOLES.utf8, HOLES.test],
    needs: [],
  },
  'task-flow': {
    kind: 'task',
    name: 'ワークフローの進め方',
    when: 'ワークフローを使う作業の初めに、アプリの決まりの後に送信します。',
    risk: '計画の承認の前にワークフローが始まって、アプリに止められることが増えます。承認していないワークフローを止める動きは、文を変えても変わりません。',
    holes: [],
    needs: [],
    only: 'flows',
  },
  'task-goal': {
    kind: 'task',
    name: 'できるまで繰り返す進め方',
    when: 'できるまで繰り返す作業の初めに、アプリの決まりの後に送信します。',
    risk: `繰り返しの途中で報告の枠を書いて、作業が途中で終わったように見えることがあります。${LIMITS}`,
    holes: [],
    needs: [],
    only: 'goals',
  },
  'task-report': {
    kind: 'task',
    name: '報告の書き方',
    when: '作業への文の後ろに、毎回付けて送信します。',
    risk: REPORT_RISK,
    holes: [HOLES.key],
    needs: [hole(HOLES.key), '```report', '"status"'],
  },
  'task-report-flow': {
    kind: 'task',
    name: '報告の書き方（ワークフローを使う作業）',
    when: 'ワークフローを使う作業への文の後ろに、毎回付けて送信します。',
    risk: `${REPORT_RISK} 計画の書き方を変えると、ワークフローの計画を承認できなくなります。`,
    holes: [HOLES.key],
    needs: [hole(HOLES.key), '```report', '"status"', '"plan"'],
    only: 'flows',
  },
};

const ABOUT_OF: Readonly<Record<string, string>> = ABOUT;
export const holeAbout = (name: string): string =>
  Object.hasOwn(ABOUT_OF, name) ? (ABOUT_OF[name] ?? '') : '';

/** そのツールで使う項目 */
export const fixedFor = (kind: GuideKind, can: Abilities): FixedId[] =>
  FIXED_IDS.filter((id) => {
    const { only } = FIXED[id];
    return FIXED[id].kind === kind && (only === undefined || can[only]);
  });

const HOLE = /\{([^{}\n]+)\}/g;

/**
 * 入れ替える言葉に、その時の値を入れる。知らない言葉と、JSONの波かっこは、そのまま残す。
 * 値が空で、入れた後に何も残らない行は、行ごとなくす。入れた値の中は、もう入れ替えない
 */
export function render(template: string, values: Readonly<Record<string, string>>): string {
  const valueOf = (name: string): string | undefined =>
    Object.hasOwn(values, name) ? values[name] : undefined;
  return template
    .split('\n')
    .flatMap((line) => {
      const out = line.replace(HOLE, (all, name: string) => valueOf(name) ?? all);
      // 空の値を入れて、何も残らなくなった行
      const emptied = [...line.matchAll(HOLE)].some((m) => valueOf(m[1] ?? '') === '');
      return emptied && out.trim() === '' ? [] : [out];
    })
    .join('\n');
}

/** アプリが読み取りに頼る言葉のうち、この文にないもの */
export const missing = (id: FixedId, text: string): string[] =>
  FIXED[id].needs.filter((n) => !text.includes(n));
