import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { explainCommand } from '../../shared/commands.ts';
import type { Ask } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Card, Care, Checkbox, Fold, PathText } from '../common/parts.tsx';

/** 続けて押した時に、次の求めを読まずに許可しないよう、出てからこの間は押せない */
export const HOLD_MS = 1000;

/** 会話の中の別のカードに答えた直後。カードの位置がずれるので、少しの間は押せない */
export const SettlingContext = createContext(false);

interface Props {
  ask: Ask;
  /** この作業を始めた場所 */
  place: string;
  onDone: () => void;
}

export function PermitCard({ ask, place, onDone }: Props): ReactNode {
  const action = useAction();
  const [held, setHeld] = useState(true);
  const [remember, setRemember] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setHeld(false), HOLD_MS);
    return () => clearTimeout(timer);
  }, []);
  const answer = async (yes: boolean): Promise<void> => {
    if ((await action.run('permit', { id: ask.id, yes, remember: yes && remember })) !== null)
      onDone();
  };
  const explained = ask.command === null ? null : explainCommand(ask.command);
  const what = ask.command === null ? '操作を許可しますか？' : 'コマンドの実行を許可しますか？';
  const settling = useContext(SettlingContext);
  const off = held || settling || action.busy;
  return (
    <Card title={`${ask.label}: ${what}`} since={ask.at}>
      {ask.command === null ? <p>{ask.title}</p> : <pre className="command">{ask.command}</pre>}
      {explained === null ? null : <p className="mut">{explained}</p>}
      {ask.care.map((c) => (
        <Care key={c}>{c}</Care>
      ))}
      <dl>
        <dt>実行するフォルダ</dt>
        <dd>
          <PathText>{place}</PathText>
        </dd>
        {ask.files.length === 0 ? null : (
          <>
            <dt>対象ファイル</dt>
            <dd>{ask.files.join('、')}</dd>
          </>
        )}
      </dl>
      {ask.command !== null && ask.care.length === 0 ? null : (
        <Fold title="詳細を表示">
          <pre>{ask.detail}</pre>
        </Fold>
      )}
      {ask.canRemember ? (
        <Checkbox checked={remember} onChange={setRemember}>
          この作業では、まったく同じコマンドを次から確認しない
        </Checkbox>
      ) : null}
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button tone="primary" disabled={off} onClick={() => void answer(true)}>
          {remember ? '許可して、次から確認しない' : '今回だけ許可'}
        </Button>
        <span className="far" />
        <Button disabled={off} onClick={() => void answer(false)}>
          拒否
        </Button>
      </div>
    </Card>
  );
}
