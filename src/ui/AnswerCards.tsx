// 作業かメインセッションが、利用者の返事を待っている時のカード。
import { useId, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import type { ProjectView, Task } from '../shared/types.ts';
import { useAction } from './client.ts';
import { Alert, Button, Card, clock, Field, StatusChip } from './parts.tsx';

type Heading = Ref<HTMLHeadingElement> | undefined;

const OWN = '自分で入力';

/** 選ぶか、自分で書くかして、1つの答えを送る */
export function Answer({
  options,
  proposal = null,
  action,
  busy,
  error,
  label = '回答',
  children,
  onSend,
}: {
  options: readonly string[];
  /** メインセッションの返事案 */
  proposal?: string | null;
  action: string;
  busy: boolean;
  error: string | null;
  label?: string;
  children?: ReactNode;
  onSend: (text: string, fromProposal: boolean) => void;
}): ReactNode {
  const name = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState('');
  const choices =
    proposal === null ? options : [proposal, ...options.filter((o) => o !== proposal)];
  const now = picked ?? proposal ?? (choices.length === 0 ? OWN : null);
  const own = now === OWN;
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (own) onSend(text, false);
        else if (now !== null) onSend(now, now === proposal);
      }}
    >
      {choices.length === 0 ? null : (
        <fieldset className="choices">
          <legend>{label}</legend>
          {[...choices, OWN].map((c) => (
            <label key={c}>
              <input type="radio" name={name} checked={now === c} onChange={() => setPicked(c)} />
              <span>
                {c}
                {c === proposal ? <span className="mut">（メインセッションの提案）</span> : null}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {own ? (
        <Field
          label={choices.length === 0 ? label : '入力する内容'}
          rows={3}
          value={text}
          onChange={setText}
          onSend={() => {
            if (!busy && text.trim() !== '') onSend(text, false);
          }}
        />
      ) : null}
      <Alert>{error}</Alert>
      <div className="actions">
        <Button
          type="submit"
          tone="primary"
          disabled={busy || now === null || (own && text.trim() === '')}
        >
          {action}
        </Button>
        {children}
      </div>
    </form>
  );
}

interface TaskProps {
  task: Task;
  place: string;
  /** メインセッションが返事案を考えている */
  thinking?: boolean;
  onDone: () => void;
  headingRef?: Heading;
}

/** 質問中、進めない、報告を読めない、メインセッションからの追加の指示 */
export function ReplyCard({
  task,
  place,
  thinking = false,
  onDone,
  headingRef,
}: TaskProps): ReactNode {
  const action = useAction();
  const { report, proposal } = task;
  const isQuestion = task.state === 'question';
  const title = isQuestion
    ? `${place}からの質問: ${report?.question ?? ''}`
    : task.state === 'blocked'
      ? `${place}の作業を続行できません。どうしますか？`
      : task.state === 'unread'
        ? `${place}の報告を読み取れませんでした。作業は終わっていますか？`
        : `メインセッションからの追加の指示を、${place}に送信しますか？`;
  const send = async (text: string, fromProposal: boolean): Promise<void> => {
    const ok = await action.run(fromProposal ? 'sendProposal' : 'answer', { id: task.id, text });
    if (ok !== null) onDone();
  };
  const finished = async (): Promise<void> => {
    if ((await action.run('asDone', { id: task.id })) !== null) onDone();
  };
  const drop = async (): Promise<void> => {
    await action.run('dropProposal', { id: task.id });
  };
  return (
    <Card title={title} since={task.since} headingRef={headingRef}>
      {task.state === 'unread' ? (
        <p>
          理由: {task.why}
          。下の「Kiroとのやり取り（全文）」を読んで、終わっているかどうかを判断してください。
        </p>
      ) : (
        <p className="lines">{task.why === '' ? report?.summary : task.why}</p>
      )}
      {isQuestion && proposal === null && thinking ? (
        <p className="mut">メインセッションが回答案を作成しています。待たずに回答できます。</p>
      ) : null}
      {task.state === 'unread' ? (
        <div className="actions">
          <Button disabled={action.busy} onClick={() => void finished()}>
            作業は終わっている。検査へ進む
          </Button>
        </div>
      ) : null}
      <Answer
        key={proposal ?? ''}
        options={isQuestion ? (report?.options ?? []) : []}
        proposal={proposal}
        action={isQuestion ? '回答を送信' : '指示を送信'}
        label={isQuestion ? '回答' : '指示'}
        busy={action.busy}
        error={action.error}
        onSend={(text, own) => void send(text, own)}
      >
        {proposal === null || isQuestion ? null : (
          <>
            <span className="far" />
            <Button disabled={action.busy} onClick={() => void drop()}>
              この提案を破棄
            </Button>
          </>
        )}
      </Answer>
    </Card>
  );
}

/** 止まった作業。変更の状態と、再開するとを書く */
export function StoppedCard({
  task,
  place,
  plain,
  onDone,
  headingRef,
}: TaskProps & { plain: boolean }): ReactNode {
  const action = useAction();
  const resume = async (): Promise<void> => {
    if ((await action.run('resume', { id: task.id })) !== null) onDone();
  };
  const look = async (): Promise<void> => {
    await action.run('recheck', { id: task.id });
  };
  const begun = task.area !== null && task.kind !== 'research';
  return (
    <Card
      title={`${place}の作業が停止しています`}
      chip={<StatusChip tone="ng">停止中</StatusChip>}
      headingRef={headingRef}
    >
      <dl>
        <dt>理由</dt>
        <dd>{task.why}</dd>
        <dt>停止した時刻</dt>
        <dd>{clock(task.since)}</dd>
        <dt>変更の状態</dt>
        <dd>
          {begun
            ? `途中までの変更が、${plain ? '元のフォルダ' : '作業用コピー'}に残っています。`
            : 'まだ何も変更していません。'}
        </dd>
        <dt>再開すると</dt>
        <dd>これまでの記録をKiroに渡し、続きから進めます。</dd>
      </dl>
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button tone="primary" disabled={action.busy} onClick={() => void resume()}>
          続きから再開
        </Button>
        {begun && task.check === null ? (
          <Button disabled={action.busy} onClick={() => void look()}>
            ここまでの変更を表示
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

interface MainProps {
  project: ProjectView;
  onDone: () => void;
  headingRef?: Heading;
}

export function MainQuestionCard({ project, onDone, headingRef }: MainProps): ReactNode {
  const action = useAction();
  const { question } = project;
  if (question === null) return null;
  const send = async (answer: string): Promise<void> => {
    const text = `質問「${question.text}」への回答: ${answer}`;
    if ((await action.run('say', { project: project.id, text })) !== null) onDone();
  };
  return (
    <Card title={question.text} headingRef={headingRef}>
      <p className="mut">メインセッションからの質問です。</p>
      <Answer
        options={question.options}
        action="回答を送信"
        busy={action.busy}
        error={action.error}
        onSend={(text) => void send(text)}
      />
    </Card>
  );
}

export function MainStoppedCard({ project, onDone, headingRef }: MainProps): ReactNode {
  const action = useAction();
  const resume = async (): Promise<void> => {
    if ((await action.run('resumeMain', { project: project.id })) !== null) onDone();
  };
  return (
    <Card
      title="メインセッションが停止しています"
      chip={<StatusChip tone="ng">停止中</StatusChip>}
      headingRef={headingRef}
    >
      <p>{project.mainWhy}</p>
      <p className="mut">会話は残っています。再開すると、これまでの記録をKiroに渡して続けます。</p>
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button tone="primary" disabled={action.busy} onClick={() => void resume()}>
          続きから再開
        </Button>
      </div>
    </Card>
  );
}

export function FinishCard({ project, onDone, headingRef }: MainProps): ReactNode {
  const action = useAction();
  const close = async (): Promise<void> => {
    if ((await action.run('keepGoing', { project: project.id })) !== null) onDone();
  };
  return (
    <Card title="メインセッションが、依頼が完了したと報告しました" headingRef={headingRef}>
      <p className="lines">{project.finish}</p>
      <p className="mut">次の依頼は、メインセッションの入力欄から送信できます。</p>
      <Alert>{action.error}</Alert>
      <div className="actions">
        <Button tone="primary" disabled={action.busy} onClick={() => void close()}>
          確認済みにする
        </Button>
      </div>
    </Card>
  );
}
