// 検索の窓。入力した言葉で、すべてのプロジェクトから探し、選んだものを開く。
import { Brain, Folder, MessageSquare, SquareCheck, SquarePen } from 'lucide-react';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Found, FoundAll } from '../../shared/types.ts';
import { ClientContext, messageOf } from './client.ts';
import { Alert, Button, day, Modal } from './parts.tsx';

const KIND: Record<Found['kind'], { name: string; Icon: typeof Folder }> = {
  project: { name: 'プロジェクト', Icon: Folder },
  request: { name: '依頼', Icon: SquarePen },
  task: { name: '作業', Icon: SquareCheck },
  note: { name: '記憶', Icon: Brain },
  message: { name: '会話', Icon: MessageSquare },
};
/** 打っている途中の言葉では探さない */
const PAUSE_MS = 150;

function Line({ item }: { item: Found }): ReactNode {
  const { Icon } = KIND[item.kind];
  return (
    <>
      <Icon size={16} aria-hidden="true" />
      <span className="found-text">
        <span className="one-line">{item.text}</span>
        <span className="mut one-line">
          {[item.kind === 'project' ? '' : item.projectName, item.more ?? '']
            .filter((x) => x !== '')
            .join('・')}
        </span>
      </span>
      {item.at === '' ? null : <time className="mut">{day(item.at)}</time>}
    </>
  );
}

/** 探した結果。言葉が変わったら、前の結果は、次が届くまで残す */
function useFound(query: string): FoundAll & { of: string; error: string | null } {
  const client = useContext(ClientContext);
  const [found, setFound] = useState<FoundAll & { of: string }>({ of: '', items: [], cut: [] });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (query === '') return undefined;
    const stop = new AbortController();
    const look = async (): Promise<void> => {
      try {
        const all = await client.find(query, stop.signal);
        if (stop.signal.aborted) return;
        setFound({ of: query, ...all });
        setError(null);
      } catch (e) {
        if (!stop.signal.aborted) setError(`検索できませんでした（${messageOf(e)}）。`);
      }
    };
    const timer = setTimeout(() => void look(), PAUSE_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [client, query]);
  return query === '' ? { of: '', items: [], cut: [], error: null } : { ...found, error };
}

export function Finder({
  onOpen,
  onClose,
}: {
  onOpen: (item: Found) => void;
  onClose: () => void;
}): ReactNode {
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const query = text.trim();
  const { of, items, cut, error } = useFound(query);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const chosen = items[Math.min(at, items.length - 1)];
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  const onKeyDown = (e: KeyboardEvent): void => {
    // 変換を確定するEnterや、変換の候補を選ぶ矢印キーでは動かさない
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      setAt(Math.min(Math.max(0, at + step), Math.max(0, items.length - 1)));
    } else if (e.key === 'Enter' && chosen !== undefined && of === query) {
      e.preventDefault();
      onOpen(chosen);
    }
  };
  const kinds = [...new Set(items.map((i) => i.kind))];
  return (
    <Modal title="検索" onClose={onClose}>
      <div className="finder field">
        <input
          type="text"
          role="combobox"
          aria-label="プロジェクトをまたいで検索"
          aria-expanded={items.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={
            chosen === undefined ? undefined : `${id}-${chosen.kind}-${chosen.id}`
          }
          placeholder="依頼、作業、会話の文、記憶"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKeyDown}
        />
        <Alert>{error}</Alert>
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- 入力欄に位置を残したまま選ぶので、selectは使えない */}
        <div className="found" id={`${id}-list`} role="listbox" aria-label="検索の結果" ref={list}>
          {kinds.map((kind) => (
            <div
              key={kind}
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- 選ぶ一覧の中のまとまり
              role="group"
              aria-label={`${KIND[kind].name}${cut.includes(kind) ? '（ほかにもあります）' : ''}`}
            >
              <h3 aria-hidden="true">{KIND[kind].name}</h3>
              {items
                .filter((i) => i.kind === kind)
                .map((i) => (
                  // oxlint-disable-next-line jsx-a11y/click-events-have-key-events -- キーは、上の入力欄が受け取る
                  <div
                    key={i.id}
                    id={`${id}-${i.kind}-${i.id}`}
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- 2行の結果は、optionでは書けない
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === chosen}
                    className="found-line"
                    onClick={() => onOpen(i)}
                  >
                    <Line item={i} />
                  </div>
                ))}
              {cut.includes(kind) ? (
                <p className="hint" aria-hidden="true">
                  ほかにもあります。言葉を足すと絞れます。
                </p>
              ) : null}
            </div>
          ))}
        </div>
        {query === '' || error !== null ? null : of !== query ? (
          <output className="mut">探しています…</output>
        ) : items.length === 0 ? (
          <output className="mut">「{query}」に一致するものはありません。</output>
        ) : null}
        <p className="hint">
          空白で区切ると、すべての言葉を含むものを探します。↑↓で選び、Enterで開きます。
        </p>
      </div>
      <div className="actions end">
        <Button onClick={onClose}>閉じる</Button>
      </div>
    </Modal>
  );
}
