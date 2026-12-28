// 作業かメインセッションが、利用者の返事を待っている時のカード。
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import type { Area, Finish, ProjectView, Question, Task, View } from '../../shared/types.ts';
import { useAction } from '../common/client.ts';
import { useDraft } from '../common/drafts.ts';
import { DropTask } from '../common/DropTask.tsx';
import { Alert, Button, Card, clock, Field, StatusChip } from '../common/parts.tsx';
import { ResumeModel } from './Quiet.tsx';

const OWN = '自分で入力';

/** 選ぶか、自分で書くかして、1つの答えを送る */
export function Answer({
  draft,
  options,
  proposal = null,
  action,
  busy,
  error,
  label = '回答',
  children,
  onSend,
}: {
  /** 書きかけの文を覚えておく名前 */
  draft: string;
  options: readonly string[];
  /** メインセッションの返事案 */
  proposal?: string | null;
  action: string;
  busy: boolean;
  error: string | null;
  label?: string;
  children?: ReactNode;
  /** 送信できたらtrue */
  onSend: (text: string, fromProposal: boolean) => Promise<boolean>;
}): ReactNode {
  const name = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText, sent] = useDraft(`answer:${draft}`);
  const choices =
    proposal === null ? options : [proposal, ...options.filter((o) => o !== proposal)];
  // 提案は後から届くことがある。もう選んだか書き始めた答えは、変えない
  const mine = picked === OWN || (picked !== null && choices.includes(picked)) ? picked : null;
  const now = mine ?? (text === '' ? null : OWN) ?? proposal ?? (choices.length === 0 ? OWN : null);
  const send = async (words: string, fromProposal: boolean): Promise<void> => {
    if ((await onSend(words, fromProposal)) && !fromProposal) sent(words);
  };
  const own = now === OWN;
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (own) void send(text, false);
        else if (now !== null) void send(now, now === proposal);
      }}
    >
      {choices.length === 0 ? null : (
        <fieldset className="choices">
          <legend>{label}</legend>
          {[...choices, OWN].map((c) => (
            <label key={c}>
              <input type="radio" name={name} checked={now === c} onChange={() => setPicked(c)} />
              <span className="lines">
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
            if (!busy && text.trim() !== '') void send(text, false);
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
  /** 変更している所。中止する前に、変更がどうなるかを書く */
  area?: Area | null;
  onDone: () => void;
}

/** 質問中、進めない、報告を読めない、メインセッションからの追加の指示 */
export function ReplyCard({
  task,
  place,
  thinking = false,
  area = null,
  onDone,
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
  const send = async (text: string, fromProposal: boolean): Promise<boolean> => {
    const ok = await action.run(fromProposal ? 'sendProposal' : 'answer', { id: task.id, text });
    if (ok !== null) onDone();
    return ok !== null;
  };
  const finished = async (): Promise<void> => {
    if ((await action.run('asDone', { id: task.id })) !== null) onDone();
  };
  const drop = async (): Promise<void> => {
    await action.run('dropProposal', { id: task.id });
  };
  return (
    <Card title={title} since={task.since}>
      {task.state === 'unread' ? (
        <p>
          理由: {task.why}
          。「詳細を開く」でKiroとのやり取りを読んで、終わっているかどうかを判断してください。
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
        draft={task.id}
        options={isQuestion ? (report?.options ?? []) : []}
        proposal={proposal}
        action={isQuestion ? '回答を送信' : '指示を送信'}
        label={isQuestion ? '回答' : '指示'}
        busy={action.busy}
        error={action.error}
        onSend={send}
      >
        {proposal === null || isQuestion ? null : (
          <>
            <span className="far" />
            <Button disabled={action.busy} onClick={() => void drop()}>
              この提案を破棄
            </Button>
          </>
        )}
        {task.state === 'blocked' || task.state === 'unread' ? (
          <>
            {proposal === null ? <span className="far" /> : null}
            <DropTask task={task} area={area} onDone={onDone} />
          </>
        ) : null}
      </Answer>
    </Card>
  );
}

/** 止まった作業。変更の状態と、再開するとを書く */
export function StoppedCard({ task, place, area = null, onDone }: TaskProps): ReactNode {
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
      since={task.since}
    >
      <dl>
        <dt>理由</dt>
        <dd>{task.why}</dd>
        <dt>停止した時刻</dt>
        <dd>{clock(task.since)}</dd>
        <dt>変更の状態</dt>
        <dd>
          {begun
            ? `途中までの変更が、${area?.mode === 'plain' ? '元のフォルダ' : '作業用コピー'}に残っています。`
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
            ここまでの変更を検査
          </Button>
        ) : null}
        <span className="far" />
        <DropTask task={task} area={area} onDone={onDone} />
      </div>
    </Card>
  );
}

interface MainProps {
  project: ProjectView;
  onDone: () => void;
}

export function MainQuestionCard({
  project,
  question,
  onDone,
}: MainProps & { question: Question }): ReactNode {
  const action = useAction();
  const send = async (answer: string): Promise<boolean> => {
    const text = `質問「${question.text}」への回答: ${answer}`;
    const ok = await action.run('say', {
      project: project.id,
      text,
      ...(question.id === undefined ? {} : { question: question.id }),
    });
    if (ok !== null) onDone();
    return ok !== null;
  };
  return (
    <Card title={question.text}>
      <p className="mut">メインセッションからの質問です。</p>
      <Answer
        draft={`${project.id}:${question.text}`}
        options={question.options}
        action="回答を送信"
        busy={action.busy}
        error={action.error}
        onSend={send}
      />
    </Card>
  );
}

/** モデルを変えれば続けられるかもしれない理由 */
const MODEL_TROUBLE = /応答がない|モデル|エフォート/;

export function MainStoppedCard({ project, view, onDone }: MainProps & { view?: View }): ReactNode {
  const action = useAction();
  const [model, setModel] = useState('');
  const resume = async (): Promise<void> => {
    const change = model === '' ? {} : { model };
    if ((await action.run('resumeMain', { project: project.id, ...change })) !== null) onDone();
  };
  return (
    <Card title="メインセッションが停止しています" chip={<StatusChip tone="ng">停止中</StatusChip>}>
      <p>{project.mainWhy}</p>
      {project.disk.found ? null : (
        <p>
          先に、会話の上の「フォルダを付け直す」で、移動先を選んでください。その後で、続きから再開できます。
        </p>
      )}
      <p className="mut">会話は残っています。再開すると、これまでの記録をKiroに渡して続けます。</p>
      <Alert>{action.error}</Alert>
      <div className="actions">
        {view === undefined || !MODEL_TROUBLE.test(project.mainWhy) ? null : (
          <ResumeModel view={view} value={model} onChange={setModel} />
        )}
        <Button
          {...(project.disk.found ? { tone: 'primary' as const } : {})}
          disabled={action.busy}
          onClick={() => void resume()}
        >
          続きから再開
        </Button>
      </div>
    </Card>
  );
}

export function FinishCard({
  project,
  finish,
  merges = 0,
  onDone,
}: MainProps & {
  finish: Finish;
  /** マージを待っている変更の数 */
  merges?: number;
}): ReactNode {
  const action = useAction();
  const close = async (): Promise<void> => {
    if ((await action.run('keepGoing', { project: project.id, job: finish.job })) !== null)
      onDone();
  };
  return (
    <Card title="メインセッションが、依頼が完了したと報告しました">
      <p className="lines">{finish.text}</p>
      {merges === 0 ? null : (
        <p>
          <b>マージ待ちの変更が{merges}件あります。</b>
          確認済みにすると、マージの手順を1件ずつ表示します。
        </p>
      )}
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
