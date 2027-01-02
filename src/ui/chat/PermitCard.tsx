import { use, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { explainCommand } from '../../shared/commands.ts';
import { named } from '../../shared/tools.ts';
import type { Ask } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { Alert, Button, Card, Care, Fold, PathText, SettlingContext } from '../common/parts.tsx';
import { ToolContext } from '../common/tool.tsx';
import { LearnPart } from './Learn.tsx';
import type { Learning } from './Learn.tsx';

/** 続けて押した時に、次の求めを読まずに許可しないよう、出てからこの間は押せない */
export const HOLD_MS = 1000;

/** 理由は、句点のない短い言い方でも届く。並べた時に、終わり方をそろえる */
export const sentence = (text: string): string => (/[。！？]$/u.test(text) ? text : `${text}。`);

/** 次から確認しないことにした時に、まだ押せない理由。書き方が合わない時は、欄の下に出ている */
function learnWhy(learning: Learning | null): string {
  if (learning === null) return '';
  if (learning.patterns.some((p) => p.trim() === ''))
    return '確認しないコマンドを入力してください。';
  return learning.look === null && !learning.failed ? '書き方を確かめています…' : '';
}

interface Props {
  ask: Ask;
  onDone: () => void;
}

export function PermitCard({ ask, onDone }: Props): ReactNode {
  const action = useAction();
  const [held, setHeld] = useState(true);
  const [learning, setLearning] = useState<Learning | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setHeld(false), HOLD_MS);
    return () => clearTimeout(timer);
  }, []);
  const answer = async (yes: boolean): Promise<void> => {
    const { patterns = [], app = false, look = null } = learning ?? {};
    // 広すぎる時の例は、もうこのカードに出ている。押したのは、それを読んだ後
    const sure = (look?.wide.length ?? 0) > 0;
    const done = await action.run('permit', {
      id: ask.id,
      yes,
      ...(yes && learning !== null ? { learn: { patterns, app, sure } } : {}),
    });
    if (done?.done === true) onDone();
  };
  const explained = ask.command === null ? null : explainCommand(ask.command);
  const what = ask.command === null ? '操作を許可しますか？' : 'コマンドの実行を許可しますか？';
  const settling = useContext(SettlingContext);
  const off = held || settling || action.busy;
  // どのツールにも当てはまる文の「ツール」は、使うツールの名前にして出す
  const tool = use(ToolContext);
  const why = learnWhy(learning);
  return (
    <Card title={`${ask.label}: ${what}`} since={ask.at}>
      {ask.command === null ? <p>{ask.title}</p> : <pre className="command">{ask.command}</pre>}
      {explained === null ? null : <p className="mut">{named(explained, tool)}</p>}
      {ask.care.map((c) => (
        <Care key={c}>{named(sentence(c), tool)}</Care>
      ))}
      <dl>
        <dt>実行するフォルダ</dt>
        <dd>
          <PathText>{ask.cwd}</PathText>
        </dd>
        {ask.files.length === 0 ? null : (
          <>
            <dt>対象ファイル</dt>
            <dd>
              <ul className="plain">
                {ask.files.map((f, i) => (
                  <li key={`${i} ${f}`}>
                    <PathText>{f}</PathText>
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
      {ask.command !== null && ask.care.length === 0 ? null : (
        <Fold title="操作の内容を表示">
          <pre>{ask.detail}</pre>
        </Fold>
      )}
      {ask.learn === undefined ? null : (
        <LearnPart ask={ask} learn={ask.learn} value={learning} onChange={setLearning} />
      )}
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button
          tone="primary"
          disabled={off || (learning !== null && learning.look?.works !== true)}
          onClick={() => void answer(true)}
        >
          {learning === null
            ? '今回だけ許可'
            : (learning.look?.wide.length ?? 0) > 0
              ? 'それでも、次から確認しない'
              : '許可して、次から確認しない'}
        </Button>
        {why === '' ? null : <output className="mut">{why}</output>}
        <span className="far" />
        <Button disabled={off} onClick={() => void answer(false)}>
          拒否
        </Button>
      </div>
    </Card>
  );
}
