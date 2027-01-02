// 設定のページを項目ごとに分ける。選んだ項目だけを出し、書きかけの欄は残す。
import { createContext, useContext, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { panelOf, TabList } from '../common/Tabs.tsx';

/** 前に見ていた項目。アプリを開いている間だけ、ページごとに覚えておく */
export const GroupsContext = createContext<Map<string, string> | null>(null);

/** アプリ設定の項目の名前。ほかの画面の案内と、そこから開く時にも使う */
export const APP_PARTS = {
  general: '全般',
  tool: 'ツールとモデル',
  rules: '許可のルール',
  guides: 'セッションへの指示',
  desktop: '通知とインストール',
  data: 'フォルダと記録',
} as const;
/** プロジェクト設定の項目の名前 */
export const PROJECT_PARTS = {
  trust: '任せ方と自動承認',
  rules: '許可のルール',
  notes: '指示と記憶',
  places: 'ワークスペースとモデル',
  data: '名前とデータ',
} as const;

export function Groups({
  page,
  lead,
  groups,
}: {
  /** どのページの項目か */
  page: string;
  /** どこに効く設定か。見出しのすぐ下に出す */
  lead: string;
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
      <p className="mut">
        {lead}選ぶ欄は、選ぶとすぐに保存します。文を書く欄は、ボタンで保存します。
      </p>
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
