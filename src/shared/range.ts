// 自動承認の範囲。操作の種類ごとに、確認せずに許可するか、確認するか、拒否するかを決める。
// 記録には、選んだ範囲の名前ではなく、種類ごとの値を残す。用意した範囲の中身を後の版で変えても、
// 使っている人の範囲が、知らない間に広がらないようにするため。
import { named, TOOLS } from './tools.ts';
import type { ToolId } from './tools.ts';
import type { AutoRange, OpKind, RuleEffect } from './types.ts';

export interface KindInfo {
  name: string;
  /** 何が当てはまるか。例を付ける */
  about: string;
  /** 確認に出す短い例 */
  sample: string;
  /** 選べるもの */
  can: readonly RuleEffect[];
  /** コマンドではなく、作業の進め方の確認 */
  flow?: boolean;
  /** ワークフローのあるツールでだけ起こる。ないツールでは、画面に出さない */
  needsFlows?: boolean;
}

const ALL: readonly RuleEffect[] = ['allow', 'ask', 'deny'];
const NO_DENY: readonly RuleEffect[] = ['allow', 'ask'];

export const KINDS: Readonly<Record<OpKind, KindInfo>> = {
  delete: {
    name: 'ファイルの削除',
    about: 'ワークスペースの中のファイルやフォルダを消します。',
    sample: 'rm -r build',
    can: ALL,
  },
  history: {
    name: 'Gitのやり直し',
    about: '作業用コピーの中で、コミットや変更を取り消すか、書き換えます。',
    sample: 'git reset --hard',
    can: ALL,
  },
  install: {
    name: 'パッケージの追加',
    about: '外からプログラムを取り込みます。取り込む時に、その中のプログラムも動きます。',
    sample: 'npm install left-pad',
    can: ALL,
  },
  network: {
    name: '外部との通信',
    about: 'Webページの取得や、ファイルの受け渡しです。内容を外へ送信することもできます。',
    sample: 'curl https://example.com',
    can: ALL,
  },
  unknown: {
    name: '判断できないコマンド',
    about: 'このアプリが知らないコマンドと、実行するまで中身が決まらない書き方です。',
    sample: 'mytool --all',
    can: ALL,
  },
  outside: {
    name: 'ワークスペースの外',
    about: 'ワークスペースの外のファイルを読むか、変えます。',
    sample: 'cp a.txt ../b.txt',
    can: ALL,
  },
  loss: {
    name: '元に戻せない操作',
    about:
      'バックアップのないファイルの上書き、ワークスペース全体の削除、ブランチの削除、データベースの表の削除などです。',
    sample: 'git branch -D main',
    can: ALL,
  },
  push: {
    name: 'プッシュ',
    about: 'GitHubなどへ、変更やプルリクエストを送信します。自動承認がオフの時も、拒否が効きます。',
    sample: 'git push',
    can: ALL,
  },
  publish: {
    name: '公開とデプロイ',
    about: 'パッケージの公開、デプロイ、クラウドやほかのサーバーの操作です。',
    sample: 'npm publish',
    can: ALL,
  },
  system: {
    name: 'PCの設定とほかのプログラム',
    about: 'PC全体の設定やソフトの追加、動いているプログラムの停止、中身を隠せる書き方です。',
    sample: 'npm install -g left-pad',
    can: ALL,
  },
  guard: {
    name: '設定と記録',
    about:
      'ツールとGitの設定フォルダと、このアプリの記録です。ここを変えられると、ツールが自分の許可を広げられます。そのため、許可は選べません。',
    sample: 'cat .kiro/settings.json',
    can: ['ask', 'deny'],
  },
  flow: {
    name: 'ワークフローの開始',
    about: 'ワークフローを使う作業で、ツールが出した計画の承認です。',
    sample: 'ワークフローの計画',
    can: NO_DENY,
    flow: true,
    needsFlows: true,
  },
  extra: {
    name: '計画にない作業の追加',
    about:
      '承認した計画の途中で、メインセッションが自分から足す計画と作業です。指示1回につき5つまで始めます。',
    sample: '追加の計画',
    can: NO_DENY,
    flow: true,
  },
};

export const isKind = (v: string): v is OpKind => Object.hasOwn(KINDS, v);
export const KIND_LIST: readonly OpKind[] = Object.keys(KINDS).filter(isKind);

/**
 * そのツールで起こる操作の種類。ワークフローのないツールでは、その開始だけを外す。
 * 「計画にない作業の追加」は、どのツールでも起こるので、外さない
 */
export const kindsFor = (can: { flows: boolean }): OpKind[] =>
  KIND_LIST.filter((k) => can.flows || KINDS[k].needsFlows !== true);

/** 画面に出す、種類の説明と例。「ツール」は選んだツールの名前にし、設定フォルダの例もそのツールのものにする */
export const kindText = (kind: OpKind, tool: ToolId): { about: string; sample: string } => ({
  about: named(KINDS[kind].about, tool),
  sample: kind === 'guard' ? `cat ${TOOLS[tool].folder}/settings.json` : KINDS[kind].sample,
});

const every = (effect: RuleEffect, but: Partial<AutoRange>): AutoRange => ({
  delete: effect,
  history: effect,
  install: effect,
  network: effect,
  unknown: effect,
  outside: effect,
  loss: effect,
  push: effect,
  publish: effect,
  system: effect,
  guard: effect,
  flow: effect,
  extra: effect,
  ...but,
});

export type RangeName = 'known' | 'work' | 'most';
/** 選んでいない時の範囲 */
export const FIRST_RANGE: RangeName = 'known';

/** 用意した範囲。初めは、2.31までと同じknown */
export const RANGES: Readonly<
  Record<RangeName, { name: string; about: string; range: AutoRange }>
> = {
  known: {
    name: '知っているコマンドだけ任せる',
    about: '安全と分かっているコマンドだけを、確認せずに進めます。ほかは確認で止まります。',
    range: every('ask', { push: 'deny' }),
  },
  work: {
    name: '開発の作業を任せる',
    about:
      'ファイルの削除、パッケージの追加、Gitのやり直しも任せます。通信や、判断できないコマンドは確認します。',
    range: every('ask', {
      delete: 'allow',
      history: 'allow',
      install: 'allow',
      flow: 'allow',
      push: 'deny',
    }),
  },
  most: {
    name: '禁止した操作のほかは任せる',
    about: '確認で止まらずに進めます。禁止した操作は拒否し、理由を伝えて、別の方法で続けさせます。',
    range: every('allow', {
      outside: 'deny',
      loss: 'deny',
      push: 'deny',
      publish: 'deny',
      system: 'deny',
      guard: 'deny',
    }),
  },
};
export const isRangeName = (v: string): v is RangeName => Object.hasOwn(RANGES, v);
export const RANGE_NAMES: readonly RangeName[] = Object.keys(RANGES).filter(isRangeName);

/** 届いた値を範囲として読む。種類が足りないか、多いか、値が違えばnull */
export function readRange(v: Readonly<Record<string, unknown>>): AutoRange | null {
  const out: Partial<AutoRange> = {};
  for (const k of KIND_LIST) {
    const effect = v[k];
    if (effect !== 'allow' && effect !== 'ask' && effect !== 'deny') return null;
    out[k] = effect;
  }
  return Object.keys(v).length === KIND_LIST.length ? { ...RANGES.known.range, ...out } : null;
}

/** 今の範囲。決めていない種類は、確認が残る初めの値にする */
export const rangeOf = (p: { range?: Partial<AutoRange> }): AutoRange => ({
  ...RANGES[FIRST_RANGE].range,
  ...p.range,
});

/** プッシュの今の扱い。拒否は、自動承認がオフの時も効く。許可は、オンの間だけ効く */
const PUSH_NOW: Readonly<Record<RuleEffect, string>> = {
  deny: '拒否（自動承認がオフの時も）',
  ask: '確認（自動承認がオフの時も）',
  allow: '許可（自動承認がオンの間だけ。オフの時は確認）',
};
/** 自動承認の説明と設定の両方に、同じ言葉で出す */
export const pushEffect = (range: AutoRange): string => PUSH_NOW[range.push];
export const pushNow = (range: AutoRange): string =>
  range.push === 'deny'
    ? 'プッシュ: 拒否（自動承認がオフの時も効きます）。'
    : `プッシュ: ${pushEffect(range)}。`;

export const sameRange = (a: AutoRange, b: AutoRange): boolean =>
  KIND_LIST.every((k) => a[k] === b[k]);

/** 用意した範囲と同じなら、その名前。1つでも違えばnull */
export const rangeName = (range: AutoRange): RangeName | null =>
  RANGE_NAMES.find((n) => sameRange(RANGES[n].range, range)) ?? null;

export const OWN_RANGE = '自分で決めた範囲';
export function rangeTitle(range: AutoRange): string {
  const name = rangeName(range);
  return name === null ? OWN_RANGE : RANGES[name].name;
}

/** 値ごとに、種類をまとめる */
export const kindsWith = (range: AutoRange, effect: RuleEffect): OpKind[] =>
  KIND_LIST.filter((k) => range[k] === effect);

const LOOSE: Record<RuleEffect, number> = { deny: 0, ask: 1, allow: 2 };
/** 前より緩くなる種類。確認から許可、拒否から確認か許可 */
export const loosened = (before: AutoRange, after: AutoRange): OpKind[] =>
  KIND_LIST.filter((k) => LOOSE[after[k]] > LOOSE[before[k]]);

/** 保存できない理由。なければnull */
export function rangeProblem(range: AutoRange): string | null {
  const bad = KIND_LIST.find((k) => !KINDS[k].can.includes(range[k]));
  if (bad === undefined) return null;
  const word = range[bad] === 'allow' ? '許可' : '拒否';
  return `「${KINDS[bad].name}」は、${word}にはできません。`;
}

/** 範囲を変えても、利用者が決めること */
export const ALWAYS_ASKS =
  '初めて使うフォルダ、作業からの質問、元に戻せない変更があるかもしれない結果、マージ。';

/** 種類を見分けられず、禁止していても動くことがあるもの */
export const BLIND: readonly string[] = [
  'テストやビルドの道具（make、gradle、vitestなど）が、自分の設定やテストの中から行う操作。',
  '取り込んだパッケージと、ビルド済みのプログラムが、中で行う操作。',
  '文字をつないで作った命令や、スクリプトがさらに読み込む別のファイル。',
  'ツールが自分の設定で許可した操作（Kiroの permissions.yaml など）。このアプリに確認が届きません。',
];
