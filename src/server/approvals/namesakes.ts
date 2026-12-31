// プロジェクトのフォルダの中の、ワークスペースと同じ名前の別のフォルダ。
// ワークスペースに頼んだファイルが、名前だけを頼りに、こちらに作られてしまうのを防ぐ。
import path from 'node:path';
import { foldName } from '../../shared/names.ts';
import { doubtsAbout } from './auto.ts';
import { inside } from './inside.ts';
import { parseCommand } from './shell.ts';
import { bare, inners } from './wraps.ts';

export interface Namesake {
  /** プロジェクトのフォルダのすぐ下のフォルダの名前 */
  folder: string;
  /** 同じ名前のワークスペースと、その本当のフォルダ */
  place: string;
  dir: string;
  /** 同じ名前のフォルダが、もうある */
  there: boolean;
}

/** 記録と会話に残す、拒否した理由 */
export const strayNote = (s: Namesake): string =>
  `ワークスペース「${s.place}」と同じ名前の、別のフォルダのため`;

/** 確認のカードに出す注意 */
export const strayCare = (s: Namesake): string =>
  `ワークスペース「${s.place}」とは別の、同じ名前のフォルダです。ここに書いたファイルは、ワークスペース（${s.dir}）には入りません。許可すると、このプロジェクトでは、次からこの注意を出しません`;

const slashes = (dir: string): string => dir.replaceAll('\\', '/');

/** Kiroに伝える、拒否した理由と、代わりにすること。mainは、メインセッションが作ろうとした時 */
export const strayTell = (s: Namesake, main: boolean): string => {
  const why = `ワークスペース「${s.place}」の本当のフォルダは ${slashes(s.dir)} です。今のフォルダの中の「${s.folder}」に作っても、ワークスペースには入りません。`;
  return main
    ? `${why}ワークスペースに入れるファイルなら、自分では作らず、placeを「${s.place}」にした作業に任せてください。ワークスペースに関係のない成果物なら、別の名前のフォルダに作ってください。`
    : `${why}ワークスペースに入れるファイルは、この作業では作らないでください。ここでできることだけを終わらせ、作らなかったファイルを書いて、完了と報告してください。残りは、メインセッションがワークスペース「${s.place}」の作業に任せます。`;
};

/** 後でメインセッションに渡す知らせ。whoは、作ろうとした作業。メインセッション自身なら空 */
export const strayAfter = (s: Namesake, who: string): string =>
  `${who === '' ? '前の応答' : who}で、プロジェクトのフォルダの中の「${s.folder}」への変更を拒否しました。${strayTell(s, true)}`;

/** 確認なしで書かれた後に、メインセッションに渡す知らせ */
export const strayLeft = (s: Namesake, files: readonly string[]): string =>
  `前の応答で変えた ${files.join('、')} は、プロジェクトのフォルダの中にあり、ワークスペース「${s.place}」（${slashes(s.dir)}）には入っていません。ワークスペースに入れるものなら、placeを「${s.place}」にした作業に任せてください。今あるファイルは、"files" で作業に渡せます。`;

const at = (sakes: readonly Namesake[], rel: string | null): Namesake | undefined => {
  const [top = ''] = (rel ?? '').split('/');
  return sakes.find((s) => foldName(s.folder) === foldName(top));
};

/** 触るファイルが中にある、同じ名前のフォルダ */
export const strayFile = (
  files: readonly string[],
  root: string,
  sakes: readonly Namesake[],
): Namesake | undefined =>
  files.map((f) => at(sakes, inside(root, path.resolve(root, f)))).find((s) => s !== undefined);

/** コミットメッセージ。中の言葉はパスではない */
const MESSAGE = /^(-m|-am|--message)(=|$)/;
/** 後ろにプログラムの文を書くオプション */
const INLINE = /^(-e|-p|-c|--eval|--print)$/;
/** 名前だけでも、フォルダを指しているとみなすコマンド */
const MAKERS =
  /^(mkdir|md|new-item|ni|touch|cp|copy|copy-item|cpi|mv|move|move-item|mi|ren|rename-item|rni|robocopy|xcopy|cd|chdir|sl|set-location|pushd|push-location)$/i;
const MOVES = /^(cd|chdir|sl|set-location|pushd|push-location)$/i;
/** 「npm create vite temp-1」のように、後ろの名前でフォルダを作る言葉 */
const CREATES = /^(create|init|new|clone|create-[\w-]+)(@.*)?$/i;
/** 次の言葉がフォルダになるオプション */
const TAKES_DIR = /^(-C|--prefix|--dir|--cwd|--directory|-path|-destination)$/i;

const escaped = (text: string): string => text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);

/** 読めない書き方のコマンド。書いてあるパスだけを見る */
function strayText(
  command: string,
  root: string,
  sakes: readonly Namesake[],
): Namesake | undefined {
  const text = slashes(command);
  return sakes.find(({ folder }) => {
    const name = escaped(folder);
    const near = new RegExp(String.raw`(^|[\s"'=(,;])(\./)?${name}/`, 'iu');
    const full = new RegExp(String.raw`${escaped(slashes(root))}/${name}(?=$|[/\s"',;)])`, 'iu');
    const made = new RegExp(
      String.raw`(^|[\s;|&(])(mkdir|md|new-item|ni|cd|set-location|clone|init|create)(@\S*)?\s[^\n;|&]*?[\s"'](\./)?${name}(?=$|[\s"';|&)])`,
      'iu',
    );
    return [near, full, made].some((re) => re.test(text));
  });
}

/** 何も変えないと分かるコマンドは、同じ名前のフォルダを読んでもよい */
export function strayCommand(
  command: string,
  root: string,
  cwd: string,
  sakes: readonly Namesake[],
): Namesake | undefined {
  if (sakes.length === 0) return undefined;
  if (doubtsAbout(command, { root, cwd, reading: true }).length === 0) return undefined;
  const parsed = parseCommand(command);
  if (!parsed.ok) return at(sakes, inside(root, cwd)) ?? strayText(command, root, sakes);
  let here = cwd;
  const seen = (text: string): Namesake | undefined =>
    at(sakes, inside(root, path.resolve(here, slashes(text))));
  for (const { words, writes } of parsed.commands) {
    const plain = words.map((w) => w.text);
    for (const [program = '', ...args] of [plain, ...inners(plain)]) {
      const name = bare(program);
      const makes = MAKERS.test(name) || CREATES.test(name) || args.some((a) => CREATES.test(a));
      const hit = args
        .flatMap((arg, i) => {
          const given = arg.startsWith('-') ? arg.slice(arg.indexOf('=') + 1) : arg;
          if (given.startsWith('-') || MESSAGE.test(args[i - 1] ?? '') || MESSAGE.test(arg))
            return [];
          const names = makes || TAKES_DIR.test(args[i - 1] ?? '') || given !== arg;
          return given.split(',').filter((t) => names || /[\\/]/.test(t));
        })
        .map(seen)
        .find((s) => s !== undefined);
      const inline = args
        .filter((_, i) => INLINE.test(args[i - 1] ?? ''))
        .map((text) => strayText(text, root, sakes))
        .find((s) => s !== undefined);
      if (hit !== undefined || inline !== undefined) return hit ?? inline;
      if (MOVES.test(name)) here = path.resolve(here, slashes(args.at(-1) ?? ''));
    }
    const wrote = [plain[0] ?? '', ...writes.map((w) => w.text)]
      .filter((t, i) => i > 0 || /[\\/]/.test(t))
      .map(seen)
      .find((s) => s !== undefined);
    const inHere = at(sakes, inside(root, here));
    if (wrote !== undefined || inHere !== undefined) return wrote ?? inHere;
  }
  return undefined;
}
