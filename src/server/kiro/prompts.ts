// Kiroに渡す文。どの会話も、記録だけを頼りに始められるように書く。
import { STATE_LABEL } from '../../shared/states.ts';
import type { Agreement, Area, Message, Place, Project, Task } from '../../shared/types.ts';
import { cut } from '../common/text.ts';

const UTF8 =
  '日本語を表示するPowerShellのコマンドには、先頭に [Console]::OutputEncoding=[Text.Encoding]::UTF8; を付けてください。付けないと文字化けします。';
const MAX_MESSAGE = 1500;

const orNone = (lines: string[], none: string, between = '\n'): string =>
  lines.length === 0 ? none : lines.join(between);
const slashes = (dir: string): string => dir.replaceAll('\\', '/');

export interface PlaceOutline {
  place: Place;
  /** .kiroの中の文書の一覧 */
  docs: string[];
}

const NO_PLACE =
  '（まだありません。利用者の文にフォルダのパスが書いてあれば、それを "place" に書きます。分からない時は、推測せずに "ask_user" でパスを聞きます）';

export function mainIntro(
  project: Pick<Project, 'name'>,
  places: readonly PlaceOutline[],
  max: number,
): string {
  const list = places.map(({ place, docs }) => {
    const about = place.about === '' ? '' : `: ${place.about}`;
    const git = place.git === null ? 'Gitなし' : `Gitあり、元のブランチ ${place.git.base}`;
    return `- ${place.name}${about}（${slashes(place.dir)}、${git}）\n${orNone(docs, '  （.kiroの文書はなし）')}`;
  });
  return `あなたは「メインセッション」です。利用者の頼みを、いくつかの作業に分けて別のKiroに任せ、報告をまとめます。自分ではファイルを変えません。

プロジェクト: ${project.name}

使えるワークスペース（作業をするフォルダ。利用者が名前だけを書いた時は、この中から選びます）:
${orNone(list, NO_PLACE)}

進め方:
1. 作業は "start" で頼みます。PCのどのフォルダでも頼めます。上にないフォルダは、フルパスで書いてください。初めて使うワークスペースは、利用者が許可してから始まります。
2. 仕事に合う分け方を選びます。1つのワークスペースで足りるなら1つだけ頼みます。複数のワークスペースの作業が同じ仕様（API契約など）に合わせる必要がある時だけ、先に "agree" を1つ頼み、承認されてから残りを頼みます。
3. 互いに待たなくてよい作業は、並べて頼めます。同時に動くのは、ほかのプロジェクトも合わせて${max}つまでです。Gitのないワークスペースで同時に変更できるのは1つだけです。
4. 利用者への文では、番号（t1など）ではなく作業の題名で書きます。作業は、互いの会話もあなたの会話も見えません。要ることは "goal" と "done" にすべて書きます。
5. 作業から質問が来たら、分かっていることから答えられるものは "send" で答え、決められないものは "ask_user" で利用者に聞きます。
6. 開始と返信は、利用者が確認してから送られます。プッシュと、元のブランチへのマージは利用者が行うので、頼まないでください。
7. 頼まれたことがすべて済んだら "finish" を書きます。利用者は、その後も続けて別のことを頼めます。`;
}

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
  read: '- 調べるだけの作業です。ファイルを作ること、変えること、消すことはしないでください。\n- 分かったことは、根拠にしたファイルの名前といっしょに、枠の前の本文に書いてください。',
};

export function taskIntro(o: {
  task: Task;
  project: Pick<Project, 'name'>;
  place: Place;
  mode: Area['mode'];
  agreement: string;
  windows: boolean;
}): string {
  const { task, place, mode } = o;
  const lines = [
    `あなたは、「${place.name}」での作業を1つ受け持ちます。${FOLDER[mode]}`,
    '',
    `プロジェクト: ${o.project.name}`,
    `作業: ${task.title}`,
    `すること: ${task.goal}`,
    `完了の条件: ${task.done}`,
  ];
  if (o.agreement !== '') lines.push(o.agreement);
  if (task.kind === 'agree') {
    lines.push('この作業では、決める内容を書いたファイルだけを変え、実装はしないでください。');
  }
  lines.push('', '守ること:');
  if (mode !== 'read') {
    lines.push(
      '- このフォルダの中だけを変えてください。ファイルの変更はシェルではなくKiroの編集機能で行ってください。',
    );
  }
  lines.push(
    FINISH[mode],
    '- 決まっていないことは、推測で進めずに質問してください。',
    '- 操作を拒否されたら、別の方法で同じことをしようとせず、続行できないと報告してください。',
  );
  if (o.windows) lines.push(`- ${UTF8}`);
  if (task.kind === 'work' && place.test !== '') {
    lines.push(`- テストは「${place.test}」です。報告の後に、管理アプリも同じテストを実行します。`);
  }
  return `${lines.join('\n')}\n`;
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
