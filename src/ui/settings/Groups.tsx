// 設定のページを項目ごとに分ける。選んだ項目だけを出し、書きかけの欄は残す。
import { createContext, useContext, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { panelOf, TabList } from '../common/Tabs.tsx';

/** 前に見ていた項目。アプリを開いている間だけ、ページごとに覚えておく */
export const GroupsContext = createContext<Map<string, string> | null>(null);

/** プロジェクト設定の項目の名前。詳細の「プロジェクト設定で編集」から、この項目を開く */
export const PLACES = 'ワークスペースとモデル';

export function Groups({
  page,
  groups,
}: {
  /** どのページの項目か */
  page: string;
  groups: readonly (readonly [string, ReactNode])[];
}): ReactNode {
  const kept = useContext(GroupsContext);
  const [chosen, setChosen] = useState(() => kept?.get(page));
  const id = useId();
  const at = Math.max(
    0,
    groups.findIndex(([name]) => name === chosen),
  );
  return (
    <>
      <TabList
        id={id}
        label="設定の項目"
        className="tabs groups"
        items={groups.map(([name], i) => ({ id: String(i), name }))}
        now={String(at)}
        onPick={(i) => {
          const name = groups[Number(i)]?.[0] ?? '';
          kept?.set(page, name);
          setChosen(name);
        }}
      />
      {groups.map(([name, body], i) => (
        <div key={name} {...panelOf(id, String(i))} className="group" hidden={i !== at}>
          {body}
        </div>
      ))}
    </>
  );
}
