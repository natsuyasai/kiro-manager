// Kiroの返答。Markdownを、見出し、表、箇条書き、コードの形で出す。自分の文やアプリの知らせには使わない。
import { Component, memo, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import Markdown from 'react-markdown';
import type { Components, ExtraProps, Options } from 'react-markdown';
import remarkCjkFriendly from 'remark-cjk-friendly';
import remarkGfm from 'remark-gfm';
import { destinationOf, isHeavy, tellsHost } from '../../shared/replies.ts';
import { Button, Prose } from './parts.tsx';
import { safeTree } from './reply-tree.ts';

type Element = NonNullable<ExtraProps['node']>;
type Part = Element['children'][number];

const wordsOf = (parts: readonly Part[]): string =>
  parts
    .map((p) => (p.type === 'text' ? p.value : 'children' in p ? wordsOf(p.children) : ''))
    .join('');

/** 枠より広い中身を、枠の中だけで動かす。動かせる時だけ、キーボードでも選べる */
function Wide({ children, label }: { children: ReactNode; label: string }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const [moves, setMoves] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    const look = new ResizeObserver(() =>
      setMoves(el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight),
    );
    look.observe(el);
    for (const child of el.children) look.observe(child);
    return () => look.disconnect();
  }, []);
  return (
    <div
      className="scroller"
      ref={box}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- fieldsetは入力欄のまとまりに使う
      role="group"
      aria-label={label}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 隠れた所を、キーボードでも読めるようにする
      tabIndex={moves ? 0 : undefined}
    >
      {children}
    </div>
  );
}

function Code({ language, code }: { language: string; code: string }): ReactNode {
  const [told, setTold] = useState('');
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      setTold('コピーしました');
    } catch {
      setTold('コピーできませんでした。コードを選択してコピーしてください');
    }
  };
  return (
    <div className="code-box">
      <div className="code-top">
        <span>{language}</span>
        <span className="far" />
        <output>{told}</output>
        <Button small tone="quiet" label="コードをコピー" onClick={() => void copy()}>
          コピー
        </Button>
      </div>
      <Wide label="コード">
        <pre>
          <code>{code}</code>
        </pre>
      </Wide>
    </div>
  );
}

/** 文の中のパスを、区切りで折り返す形にする */
const prose = (children: ReactNode): ReactNode =>
  Array.isArray(children) ? (
    children.map((c: ReactNode, i) =>
      typeof c === 'string' ? <Prose key={`text-${i}`}>{c}</Prose> : c,
    )
  ) : typeof children === 'string' ? (
    <Prose>{children}</Prose>
  ) : (
    children
  );

const PARTS: Components = {
  p: ({ children }) => <p>{prose(children)}</p>,
  strong: ({ children }) => <strong>{prose(children)}</strong>,
  em: ({ children }) => <em>{prose(children)}</em>,
  li: ({ children, className }) => <li className={className}>{prose(children)}</li>,
  td: ({ children, style }) => <td style={style}>{prose(children)}</td>,
  th: ({ children, style }) => (
    <th scope="col" style={style}>
      {children}
    </th>
  ),
  table: ({ children }) => (
    <Wide label="表">
      <table>{children}</table>
    </Wide>
  ),
  pre: ({ node }) => {
    const code = node?.children[0];
    if (code?.type !== 'element') return null;
    const names = code.properties['className'];
    const [name = ''] = Array.isArray(names) ? names.map(String) : [];
    // 最後の改行も渡すと、貼り付けただけでコマンドが動くことがある
    const text = wordsOf(code.children).replace(/\n$/, '');
    return <Code language={name.replace(/^language-/, '')} code={text} />;
  },
  a: ({ href = '', children, node }) => {
    const to = destinationOf(href);
    if (to === null) return children;
    return (
      <a href={to.href} target="_blank" rel="noopener noreferrer" title={to.href}>
        {children}
        {tellsHost(wordsOf(node?.children ?? []), to) ? null : (
          <span className="host">（{to.host}）</span>
        )}
        <ExternalLink size={12} aria-hidden="true" />
        <span className="sr">別のタブで開く</span>
      </a>
    );
  },
  input: ({ checked }) => (
    <>
      <span aria-hidden="true">{checked === true ? '☑ ' : '☐ '}</span>
      <span className="sr">{checked === true ? '済み: ' : '未完了: '}</span>
    </>
  ),
  img: () => null,
};

const plugins = (top: number): NonNullable<Options['remarkPlugins']> => [
  // 「3~5件、10~20件」を、取り消し線にしない
  [remarkGfm, { singleTilde: false }],
  // 「**重要。**です」のように、すぐ後に文字が続く太字も読む
  remarkCjkFriendly,
  [safeTree, { top }],
];
const PLUGINS: Record<number, ReturnType<typeof plugins>> = {
  2: plugins(2),
  3: plugins(3),
  4: plugins(4),
};

interface Tried {
  text: string;
  failed: boolean;
}

/** 形にできない返答は、もとの文のまま出す。会話の全体を止めない。続きが届いたら、もう一度試す */
class Plain extends Component<{ text: string; children: ReactNode }, Tried> {
  override state: Tried = { text: '', failed: false };
  static getDerivedStateFromError(): Partial<Tried> {
    return { failed: true };
  }
  static getDerivedStateFromProps({ text }: { text: string }, now: Tried): Tried | null {
    return text === now.text ? null : { text, failed: false };
  }
  override render(): ReactNode {
    const { text, children } = this.props;
    return this.state.failed ? <p className="lines">{text}</p> : children;
  }
}

/** topは、返答のいちばん上の見出しにする段。周りの見出しの1つ下にする */
export const Reply = memo(function Reply({
  children,
  top,
}: {
  children: string;
  top: 2 | 3 | 4;
}): ReactNode {
  return (
    <div className="reply">
      {isHeavy(children) ? (
        <p className="lines">{children}</p>
      ) : (
        <Plain text={children}>
          <Markdown remarkPlugins={PLUGINS[top]} components={PARTS}>
            {children}
          </Markdown>
        </Plain>
      )}
    </div>
  );
});
