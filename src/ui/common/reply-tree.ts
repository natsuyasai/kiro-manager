// 返答のMarkdownを読んだ木を、画面に出してよい形に直す。HTML、画像、行き先の怪しいリンクは、ここで文に変える。
import type {
  Definition,
  Heading,
  Nodes,
  Parents,
  PhrasingContent,
  Root,
  RootContent,
} from 'mdast';
import { destinationOf, keepPaths, splitUrl } from '../../shared/replies.ts';

type Node = RootContent;
const text = (value: string): PhrasingContent => ({ type: 'text', value });
const isBreak = (html: string): boolean => /^<br\s*\/?>$/i.test(html.trim());
const wordsOf = (nodes: readonly Nodes[]): string =>
  nodes.map((n) => ('value' in n ? n.value : 'children' in n ? wordsOf(n.children) : '')).join('');

interface Reading {
  source: string;
  definitions: ReadonlyMap<string, Definition>;
}

const rawOf = ({ source }: Reading, { position }: Nodes): string =>
  position === undefined ? '' : source.slice(position.start.offset, position.end.offset);

/** 押せるリンクか、行き先を添えた文 */
function link(url: string, children: PhrasingContent[]): PhrasingContent[] {
  const to = destinationOf(url);
  if (to !== null) {
    return [{ type: 'link', url: to.href, children }];
  }
  const same = [url, url.replace(/^mailto:/, '')].includes(wordsOf(children));
  return same || url === '' ? children : [...children, text(`（${url}）`)];
}

/** 画像は読み込まない。読み込むだけで、開いたことが相手に伝わるため */
const image = (url: string, alt: string | null | undefined): PhrasingContent[] =>
  link(url, [text(`画像: ${alt === '' || alt === null || alt === undefined ? '説明なし' : alt}`)]);

function definitionsIn(
  node: Nodes,
  found = new Map<string, Definition>(),
): Map<string, Definition> {
  if (node.type === 'definition' && !found.has(node.identifier)) found.set(node.identifier, node);
  if ('children' in node) for (const child of node.children) definitionsIn(child, found);
  return found;
}

/** 1つの部品を、出してよい部品に変える。中身は先に直してある */
function change(node: Node, r: Reading, parent: Parents): Node[] {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- ほかの部品は、そのまま出してよい
  switch (node.type) {
    case 'text':
      // 会話の文なので、1つの改行もそのまま改行にする
      return keepPaths(rawOf(r, node), node.value)
        .split('\n')
        .flatMap((line, i): Node[] => (i === 0 ? [text(line)] : [{ type: 'break' }, text(line)]));
    case 'html': {
      if (isBreak(node.value)) return [{ type: 'break' }];
      const asIs = text(node.value);
      const inline = ['paragraph', 'heading', 'tableCell', 'emphasis', 'strong', 'delete', 'link'];
      return inline.includes(parent.type) ? [asIs] : [{ type: 'paragraph', children: [asIs] }];
    }
    case 'link': {
      const bare = /^(?![<[])/.test(rawOf(r, node));
      const { url, rest } = bare ? splitUrl(node.url) : { url: node.url, rest: '' };
      return rest === '' || !wordsOf(node.children).endsWith(rest)
        ? link(node.url, node.children)
        : [...link(url, [text(url)]), text(rest)];
    }
    case 'linkReference':
      return link(r.definitions.get(node.identifier)?.url ?? '', node.children);
    case 'image':
      return image(node.url, node.alt);
    case 'imageReference':
      return image(r.definitions.get(node.identifier)?.url ?? '', node.alt);
    // 注は、ページの中のリンクになる。鍵の入ったアドレスを変えないよう、番号の文にする
    case 'footnoteReference':
      return [text(`[${node.label ?? node.identifier}]`)];
    case 'footnoteDefinition': {
      const mark = text(`[${node.label ?? node.identifier}] `);
      const [first, ...rest] = node.children;
      if (first?.type !== 'paragraph')
        return [{ type: 'paragraph', children: [mark] }, ...node.children];
      return [{ type: 'paragraph', children: [mark, ...first.children] }, ...rest];
    }
    default:
      return [node];
  }
}

function tidy(parent: Parents, r: Reading): void {
  const children = parent.children.flatMap((child): Node[] => {
    if ('children' in child) tidy(child, r);
    // リンクの中に、リンクは置けない
    const made = change(child, r, parent);
    return parent.type === 'link' || parent.type === 'linkReference'
      ? made.flatMap((n): Node[] => (n.type === 'link' ? n.children : [n]))
      : made;
  });
  Object.assign(parent, { children });
}

/** 返答の見出しの深さを、画面の見出しの続きにそろえる。段は飛ばさない。大きさは、もとの深さのまま */
function settle(headings: readonly Heading[], top: number): void {
  const depths = [...new Set(headings.map((h) => h.depth))].toSorted((a, b) => a - b);
  let before = top - 1;
  for (const h of headings) {
    before = Math.min(top + depths.indexOf(h.depth), before + 1, 6);
    h.data = { hName: `h${before}`, hProperties: { className: [`depth-${h.depth}`] } };
  }
}

const headingsIn = (node: Nodes): Heading[] =>
  node.type === 'heading' ? [node] : 'children' in node ? node.children.flatMap(headingsIn) : [];

/** topは、返答のいちばん上の見出しにする段 */
export function safeTree({ top }: { top: number }) {
  return (tree: Root, file: { value: string | Uint8Array }): void => {
    tidy(tree, { source: String(file.value), definitions: definitionsIn(tree) });
    settle(headingsIn(tree), top);
  };
}
