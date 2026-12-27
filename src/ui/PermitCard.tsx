import { useEffect, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { explainCommand } from '../shared/commands.ts';
import type { Ask } from '../shared/types.ts';
import { useAction } from './client.ts';
import { Alert, Button, Card, Care, Checkbox, Fold, PathText } from './parts.tsx';

/** 続けて押した時に、次の求めを読まずに許可しないよう、出てからこの間は押せない */
export const HOLD_MS = 1000;

interface Props {
  ask: Ask;
  /** この作業を始めた場所 */
  place: string;
  onDone: () => void;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}

export function PermitCard({ ask, place, onDone, headingRef }: Props): ReactNode {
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
  const what =
    ask.command === null ? 'この操作をしてよいですか？' : 'このコマンドを動かしてよいですか？';
  const off = held || action.busy;
  return (
    <Card title={`${ask.label}で、${what}`} since={ask.at} headingRef={headingRef}>
      {ask.command === null ? <p>{ask.title}</p> : <pre className="command">{ask.command}</pre>}
      {explained === null ? null : <p className="mut">{explained}</p>}
      {ask.care.map((c) => (
        <Care key={c}>{c}</Care>
      ))}
      <dl>
        <dt>始める場所</dt>
        <dd>
          <PathText>{place}</PathText>
        </dd>
        {ask.files.length === 0 ? null : (
          <>
            <dt>対象</dt>
            <dd>{ask.files.join('、')}</dd>
          </>
        )}
      </dl>
      {ask.command !== null && ask.care.length === 0 ? null : (
        <Fold title="中身を見る">
          <pre>{ask.detail}</pre>
        </Fold>
      )}
      {ask.canRemember ? (
        <Checkbox checked={remember} onChange={setRemember}>
          この作業の間、まったく同じコマンドは聞かない
        </Checkbox>
      ) : null}
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button tone="primary" disabled={off} onClick={() => void answer(true)}>
          {remember ? '許可して、次から聞かない' : '今回だけ許可'}
        </Button>
        <span className="far" />
        <Button disabled={off} onClick={() => void answer(false)}>
          断る
        </Button>
      </div>
    </Card>
  );
}
