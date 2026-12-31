// フォルダの、ツールの設定フォルダ（.kiro や .claude）から、エージェント、スキル、保存した指示を読む。読むだけで、書き換えない。
import fs from 'node:fs';
import path from 'node:path';
import { COMMON } from '../../shared/kit.ts';
import { NO_PICK } from '../../shared/models.ts';
import { pickedFor, TOOLS } from '../../shared/tools.ts';
import type { ToolId } from '../../shared/tools.ts';
import type { KitItem, KitKind } from '../../shared/kit.ts';
import type { OpResults, Ops } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad, must } from '../common/errors.ts';
import { asJson, asText, isJson } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { claudeHome } from '../agents/claude/home.ts';
import { kiroHome } from '../agents/kiro/home.ts';
import { countMcp } from '../agents/kiro/mcp.ts';

/** 1つのファイルと、1つのフォルダで読む上限 */
const MAX_BYTES = 64 * 1024;
const MAX_FILES = 200;
const ABOUT = 200;

/** 名前と中身。リンクの先は、フォルダの外かもしれないので読まない */
function read(file: string): string | null {
  try {
    const at = fs.lstatSync(file);
    if (!at.isFile() || at.size > MAX_BYTES) return null;
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

function entries(dir: string): fs.Dirent[] {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return [];
    const all = fs.readdirSync(dir, { withFileTypes: true });
    return all.toSorted((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_FILES);
  } catch {
    return [];
  }
}

const unquoted = (s: string): string => /^(["'])(.*)\1$/.exec(s)?.[2] ?? s;

/** 文の初めの、---で囲んだ見出し。1段目の「名前: 値」だけを読む */
export function matter(text: string): { head: Map<string, string>; body: string } {
  const head = new Map<string, string>();
  const lines = text.split(/\r?\n/);
  const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
  if (lines[0]?.trimEnd() !== '---' || end === -1) return { head, body: text.trim() };
  let key = '';
  for (const line of lines.slice(1, end)) {
    const m = /^([\w-]+):(.*)$/.exec(line);
    if (m === null) {
      // 次の行に続く値
      const more = line.trim();
      if (key !== '' && /^\s/.test(line) && more !== '')
        head.set(key, `${head.get(key) ?? ''} ${more}`.trim());
      continue;
    }
    key = m[1] ?? '';
    const value = (m[2] ?? '').trim();
    head.set(key, /^[|>][+-]?$/.test(value) ? '' : unquoted(value));
  }
  return {
    head,
    body: lines
      .slice(end + 1)
      .join('\n')
      .trim(),
  };
}

type Found = Pick<KitItem, 'name' | 'about' | 'text' | 'bad' | 'care'>;
const found = (name: string, about: string, more: Partial<Found> = {}): Found => ({
  name,
  about: about.slice(0, ABOUT),
  text: '',
  bad: '',
  care: '',
  ...more,
});

const NO_MCP = 'MCPの登録があるため、使えません。このアプリはMCPを使いません。';
const FREE = ['allowedTools', 'autoApprove', 'permissions', 'trustedTools'];
const FREE_CARE =
  'この定義には、確認なしで使える操作の指定があります。その操作は、このアプリの確認に出ずに実行されることがあります。';

/** 中身のある指定だけ。空の一覧は、何も許していない */
const filled = (v: unknown): boolean =>
  Array.isArray(v) ? v.length > 0 : isJson(v) ? Object.keys(v).length > 0 : v !== undefined;

function agentOf(file: string): Found {
  const name = path.basename(file, path.extname(file));
  const text = read(file);
  if (text === null) return found(name, '', { bad: 'ファイルを読めません。' });
  if (file.endsWith('.md')) {
    const { head } = matter(text);
    const free = FREE.some((k) => head.has(k));
    return found(head.get('name') ?? name, head.get('description') ?? '', {
      bad: head.has('mcpServers') ? NO_MCP : '',
      care: free ? FREE_CARE : '',
    });
  }
  let json: Json;
  let mcp: number;
  try {
    json = asJson(JSON.parse(text));
    mcp = countMcp(text);
  } catch {
    return found(name, '', { bad: '定義のファイルを読めません。' });
  }
  const own = asText(json['name']);
  return found(own === '' ? name : own, asText(json['description']), {
    bad: mcp === 0 ? '' : NO_MCP,
    care: FREE.some((k) => filled(json[k])) ? FREE_CARE : '',
  });
}

const agentsIn = (dir: string, files: RegExp): Found[] =>
  entries(dir)
    .filter((e) => e.isFile() && files.test(e.name))
    .map((e) => agentOf(path.join(dir, e.name)));

function skillsIn(dir: string): Found[] {
  return entries(dir).flatMap((e) => {
    const text = e.isDirectory() ? read(path.join(dir, e.name, 'SKILL.md')) : null;
    if (text === null) return [];
    const { head } = matter(text);
    return [found(head.get('name') ?? e.name, head.get('description') ?? '')];
  });
}

function promptsIn(dir: string): Found[] {
  return entries(dir).flatMap((e) => {
    const text = e.isFile() && e.name.endsWith('.md') ? read(path.join(dir, e.name)) : null;
    if (text === null) return [];
    const { head, body } = matter(text);
    const first = body.split('\n', 1)[0] ?? '';
    const about = head.get('description') ?? first.replace(/^#+\s*/, '');
    return body === '' ? [] : [found(path.basename(e.name, '.md'), about, { text: body })];
  });
}

/** 同じ名前なら、先にあるほうを使う。Kiroと同じ */
const once = (all: Found[]): Found[] =>
  [...new Map(all.toReversed().map((f) => [f.name, f])).values()].toReversed();

/** 1つのフォルダの分。置く所は、ツールごとに違う */
export function kitIn(
  dir: string,
  place: string | null,
  where: string,
  tool: ToolId = 'kiro',
): KitItem[] {
  const { kit } = TOOLS[tool];
  const named = (kind: KitKind, all: Found[]): KitItem[] =>
    once(all).map((f) => ({ kind, place, where, ...f }));
  // Claude Codeのエージェントは、Markdownだけ
  const agents = agentsIn(path.join(dir, kit.agents), tool === 'kiro' ? /\.(json|md)$/ : /\.md$/);
  return [
    ...named('agent', agents),
    ...named('prompt', promptsIn(path.join(dir, kit.prompts))),
    ...named(
      'skill',
      kit.skills.flatMap((s) => skillsIn(path.join(dir, s))),
    ),
  ];
}

/** 全プロジェクト共通の、保存した指示とスキル。利用者のツールの設定のフォルダにある */
function commonIn(tool: ToolId): Found[][] {
  if (tool === 'kiro') {
    const home = kiroHome();
    return [promptsIn(path.join(home, 'prompts')), skillsIn(path.join(home, 'skills'))];
  }
  const home = claudeHome();
  return [promptsIn(path.join(home, 'commands')), skillsIn(path.join(home, 'skills'))];
}

export class Kit {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  look({ project }: Ops['kit']): OpResults['kit'] {
    const p = this.#core.projectOf(project);
    const places = this.#core.store.all('place').filter((x) => x.project === p.id);
    const tool = this.#core.toolOf(p);
    // 全プロジェクト共通のエージェントは、ここでは選ばせない。練習では、利用者の本物の設定を読まない
    const [prompts = [], skills = []] = this.#core.options.practice ? [] : commonIn(tool);
    const common = [
      ...prompts.map((f) => ({ kind: 'prompt' as const, ...f })),
      ...skills.map((f) => ({ kind: 'skill' as const, ...f })),
    ].map((f) => ({ ...f, place: null, where: COMMON }));
    return {
      items: [
        ...kitIn(p.dir, null, 'プロジェクトのフォルダ', tool),
        ...places.flatMap((x) => kitIn(x.dir, x.id, x.name, this.#core.toolOf(x))),
        ...common,
      ],
    };
  }

  /** 選んだエージェントを残す。空なら、Kiroの標準に戻す */
  setAgent({ project, place, agent }: Ops['setAgent']): void {
    const p = this.#core.projectOf(project);
    const at = place === null ? null : this.#core.placeOf(place);
    must(at === null || at.project === p.id, 'ワークスペースを選び直してください。');
    const tool = this.#core.toolOf(at ?? p);
    if (agent !== '') {
      const all = kitIn((at ?? p).dir, place, '', tool).filter((i) => i.kind === 'agent');
      const item = all.find((i) => i.name === agent);
      if (item === undefined)
        throw new Bad(
          `エージェント「${agent}」が、フォルダの ${TOOLS[tool].kit.agents} にありません。`,
        );
      must(item.bad === '', item.bad);
    }
    // エージェントは、今のツールのもの。別のツールで選んだモデルは、消す
    const change = { agent, tool, ...(pickedFor(at ?? p, tool) ? {} : { pick: NO_PICK }) };
    if (at === null) this.#core.setProject(p, change);
    else {
      this.#core.store.put('place', { ...at, ...change });
      this.#core.touch();
    }
  }
}
