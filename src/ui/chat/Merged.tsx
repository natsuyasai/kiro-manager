// 「自分でマージしたので、完了にする」。依頼の完了の報告と、作業1件のカードで、同じ動きにする。
import type { ReactNode } from 'react';
import type { OpResults } from '../../shared/types.ts';
import { Button, Care } from '../common/parts.tsx';

export type Missing = OpResults['mergedAll']['missing'];

/** マージが見つからなかった所。なければ何も出さない */
export function NotMerged({ missing }: { missing: Missing }): ReactNode {
  return missing.length === 0 ? null : (
    <Care>
      {missing.map(({ place, base }) => (
        <span className="line" key={`${place} ${base}`}>
          {place} の {base} に、この変更は見つかりません。
        </span>
      ))}
      <span className="line">
        まだなら、先にマージしてください。スカッシュマージをした時は、マージ済みでも見つかりません。
      </span>
    </Care>
  );
}

/** 見つからなかった後は、確かめ直すか、そのまま完了にするかを選ぶ */
export function MergedButtons({
  missing,
  busy,
  onMerged,
}: {
  missing: Missing;
  busy: boolean;
  onMerged: (sure: boolean) => void;
}): ReactNode {
  return missing.length === 0 ? (
    <Button tone="primary" disabled={busy} onClick={() => onMerged(false)}>
      自分でマージしたので、完了にする
    </Button>
  ) : (
    <>
      <Button tone="primary" disabled={busy} onClick={() => onMerged(false)}>
        マージをもう一度確かめる
      </Button>
      <Button disabled={busy} onClick={() => onMerged(true)}>
        このまま完了にする
      </Button>
    </>
  );
}
