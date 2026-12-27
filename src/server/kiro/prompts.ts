// Kiroに渡す文。どの会話も、記録だけを頼りに始められるように書く。
// 利用者が設定で変えられるのは FIRST だけ。アプリが読み取る枠、操作の名前、入れる値、安全の決まりに触れる文は、
// 変えられない側に書く。安全の制限そのものは、文ではなく approvals/ と sessions/starts.ts が守る。
import { STATE_LABEL } from '../../shared/states.ts';
import type {
  Agreement,
  Area,
  GuideKind,
  GuidePart,
  Message,
  Place,
  Project,
  Task,
} from '../../shared/types.ts';
import { cut } from '../common/text.ts';

const UTF8 =
  '日本語を表示するPowerShellのコマンドには、先頭に [Console]::OutputEncoding=[Text.Encoding]::UTF8; を付けてください。付けないと文字化けします。';
const MAX_MESSAGE = 1500;

const orNone = (lines: string[], none: string, between = '\n'): string =>
  lines.length === 0 ? none : lines.join(between);
const slashes = (dir: string): string => dir.replaceAll('\\', '/');

/** 基本の指示の、初めの内容。書き換えていない利用者には、次の版からここの新しい内容を渡す */
export const FIRST: Record<GuideKind, string> = {
  main: `- 仕事に合う分け方を選びます。1つのワークスペースで足りるなら、作業は1つだけにします。
- 複数のワークスペースの作業が同じ仕様（API契約など）に合わせる必要がある時だけ、先に共通仕様を決める作業（"agree"）を1つ始め、承認されてから残りを始めます。
- 互いに待たなくてよい作業は、並べて始めます。
- 作業から質問が来たら、分かっていることから答えられるものは答え、決められないものは利用者に聞きます。
- 利用者への文では、番号（t1など）ではなく作業の題名で書きます。`,
  task: `- 決まっていないことは、推測で進めずに質問してください。
- 調べた結果には、根拠にしたファイルの名前を添えてください。`,
};

const OWN: GuidePart[] = [
  { slot: 'base', head: '進め方:' },
  { slot: 'extra', head: '利用者からの追加の指示:' },
];
const RULES = 'このアプリの決まり（上の指示と食い違う時は、こちらに従ってください）:';

export interface PlaceOutline {
  place: Place;
  /** .kiroの中の文書の一覧 */
  docs: string[];
}

const NO_PLACE =
  '（まだありません。利用者の文にフォルダのパスが書いてあれば、それを "place" に書きます。分からない時は、推測せずに "ask_user" でパスを聞きます）';

export function mainParts(
  project: Pick<Project, 'name'>,
  places: readonly PlaceOutline[],
  max: number,
): GuidePart[] {
  const list = places.map(({ place, docs }) => {
    const about = place.about === '' ? '' : `: ${place.about}`;
    const git = place.git === null ? 'Gitなし' : `Gitあり、元のブランチ ${place.git.base}`;
    return `- ${place.name}${about}（${slashes(place.dir)}、${git}）\n${orNone(docs, '  （.kiroの文書はなし）')}`;
  });
  return [
    {
      text: `あなたは「メインセッション」です。利用者の頼みを、いくつかの作業に分けて別のKiroに任せ、報告をまとめます。自分ではファイルを変えません。

プロジェクト: ${project.name}

使えるワークスペース（作業をするフォルダ。利用者が名前だけを書いた時は、この中から選びます）:
${orNone(list, NO_PLACE)}`,
    },
    ...OWN,
    {
      text: `${RULES}
1. 作業は "start" で頼みます。PCのどのフォルダでも頼めます。上にないフォルダは、フルパスで書いてください。初めて使うワークスペースは、利用者が許可してから始まります。
2. 同時に動くのは、ほかのプロジェクトも合わせて${max}つまでです。Gitのないワークスペースで同時に変更できるのは1つだけです。
3. 作業は、互いの会話もあなたの会話も見えません。要ることは "goal" と "done" にすべて書きます。
4. 作業への返事は "send"、利用者への質問は "ask_user" で書きます。
5. 開始と返信は、利用者が確認してから送られます。プッシュと、元のブランチへのマージは利用者が行うので、頼まないでください。
6. 頼まれたことがすべて済んだら "finish" を書きます。利用者は、その後も続けて別のことを頼めます。`,
    },
  ];
}

/** 続いている会話に、変わった指示を渡す。会話の初めに渡した文の、代わりになるように書く */
export const mainChange = (own: string): string =>
  `利用者が、このアプリの設定で、あなたへの指示を変えました。会話の初めに渡した「進め方」と「利用者からの追加の指示」は取り消します。${own === '' ? '代わりの指示はありません。' : '代わりに、次に従ってください。'}「このアプリの決まり」は変わりません。${own === '' ? '' : `\n\n${own}`}`;

/** 利用者が書いた部分だけ */
export const OWN_PARTS: readonly GuidePart[] = OWN;

/** 会話を新しく始める時は、記録からこれまでの経過を渡す（Kiroの記憶には頼らない） */
export function mainHandover(
  intro: string,
  agreement: Agreement | null,
  tasks: readonly { task: Task; place: string }[],
  messages: readonly Message[],
): string {
  const states = tasks.map(({ task, place }) => {
    const report = task.report === null ? '' : `。最後の報告: ${cut(task.report.summary, 300)}`;
    return `- ${task.id} ${place}「${task.title}」: ${STATE_LABEL[task.state]}${report}`;
  });
  const talk = messages.map(
    (m) =>
      `${m.who === 'user' ? '利用者' : 'メインセッション（あなた）'}: ${cut(m.text, MAX_MESSAGE)}`,
  );
  const agreed =
    agreement === null
      ? 'なし'
      : `${agreement.placeName} の ${agreement.version}（承認済み。${agreement.files.join('、')}）`;
  return `${intro}

これは前の会話の続きです。前の会話の記録は次のとおりです。
共通仕様: ${agreed}
作業の状況:
${orNone(states, '- なし')}

やり取り:
${orNone(talk, 'なし', '\n\n')}`;
}

/** 承認済みの共通仕様の伝え方。whereは写しを置いた場所。この作業のフォルダにあるならnull */
export function agreementNote(a: Agreement, where: string | null): string {
  const files = a.files.join('、');
  return where === null
    ? `共通仕様: このフォルダの ${a.version} で承認済みです（${files}）。この内容は変えないでください。`
    : `共通仕様: ${a.placeName} の ${a.version} で承認済みです。コピーが ${slashes(where)} にあります（${files}。変更点は changes.diff）。コピーは読むだけにし、変えないでください。`;
}

const FOLDER: Record<Area['mode'], string> = {
  worktree: '今のフォルダは、この作業のための作業用コピー（Gitのworktree）です。',
  plain: '今のフォルダは、利用者が使っている本物のフォルダです。Gitはありません。',
  read: '今のフォルダは、利用者が使っている本物のフォルダです。',
};

const FINISH: Record<Area['mode'], string> = {
  worktree:
    '- 終わったら、変更を今のブランチにコミットしてください。プッシュ、マージ、ブランチの切り替えはしないでください。',
  plain:
    '- Gitのリポジトリは作らないでください。頼まれていないファイルの整理、名前の変更、削除はしないでください。',
  read: '- 調べるだけの作業です。ファイルを作ること、変えること、消すことはしないでください。\n- 分かったことは、枠の前の本文に書いてください。',
};

export function taskParts(o: {
  task: Pick<Task, 'title' | 'goal' | 'done' | 'kind'>;
  project: Pick<Project, 'name'>;
  place: Pick<Place, 'name' | 'test'>;
  mode: Area['mode'];
  agreement: string;
  windows: boolean;
}): GuidePart[] {
  const { task, place, mode } = o;
  const about = [
    `あなたは、「${place.name}」での作業を1つ受け持ちます。${FOLDER[mode]}`,
    '',
    `プロジェクト: ${o.project.name}`,
    `作業: ${task.title}`,
    `すること: ${task.goal}`,
    `完了の条件: ${task.done}`,
  ];
  if (o.agreement !== '') about.push(o.agreement);
  if (task.kind === 'agree') {
    about.push('この作業では、決める内容を書いたファイルだけを変え、実装はしないでください。');
  }
  const lines = [RULES];
  if (mode !== 'read') {
    lines.push(
      '- このフォルダの中だけを変えてください。ファイルの変更はシェルではなくKiroの編集機能で行ってください。',
    );
  }
  lines.push(
    FINISH[mode],
    '- 操作を拒否されたら、別の方法で同じことをしようとせず、続行できないと報告してください。',
  );
  if (o.windows) lines.push(`- ${UTF8}`);
  if (task.kind === 'work' && place.test !== '') {
    lines.push(`- テストは「${place.test}」です。報告の後に、管理アプリも同じテストを実行します。`);
  }
  return [{ text: about.join('\n') }, ...OWN, { text: lines.join('\n') }];
}

export interface Progress {
  log: string[];
  /** まだコミットしていない、または保管した変更前の内容と違うファイル */
  changed: string[];
}

export function taskHandover(
  intro: string,
  task: Task,
  now: Progress,
  messages: readonly Message[],
): string {
  const r = task.report;
  const question = r === null || r.question === '' ? '' : ` 質問: ${r.question}`;
  const last = r === null ? 'なし' : `${r.status} ${r.summary}${question}`;
  const talk = messages.map(
    (m) => `${m.who === task.id ? 'あなた' : '管理アプリ'}: ${cut(m.text, MAX_MESSAGE)}`,
  );
  return `${intro}
これは途中まで進んだ作業の続きです。前の会話の記憶はないので、次の記録とフォルダの中身を見て、続きから進めてください。同じ変更を二重に入れないでください。
済んだコミット: ${orNone(now.log, 'なし', '、')}
変更の途中のファイル: ${orNone(now.changed.slice(0, 40), 'なし', '、')}
最後の報告: ${last}
これまでのやり取り:
${orNone(talk, 'なし', '\n\n')}
`;
}
