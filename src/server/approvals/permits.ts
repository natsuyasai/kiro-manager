// Kiroからの許可の求め。決まりで答えるか、利用者に聞く。
import {
  KINDS,
  loosened,
  rangeOf,
  rangeProblem,
  rangeTitle,
  sameRange,
} from '../../shared/range.ts';
import { ruleProblem } from '../../shared/rules.ts';
import type { Ask, AutoRange, OpKind, OpResults, Ops } from '../../shared/types.ts';
import type { Keep } from '../changes/keep.ts';
import type { Core } from '../common/core.ts';
import { Bad, found, must } from '../common/errors.ts';
import { asJson, asList, asText, dig } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { cut } from '../common/text.ts';
import { MAX_SHOWN, now, placesIn, random } from '../common/values.ts';
import { refusedNote, stoppedNote } from '../agents/range-prompts.ts';
import type { Parts } from '../parts.ts';
import { doubtsAbout } from './auto.ts';
import { learnable, lookAt, rulesFrom } from './learn.ts';
import type { Again } from './learn.ts';
import { commandOf, filesOf, isCommand, judge, settingOf } from './policy.ts';
import type { Scope, Verdict } from './policy.ts';
import { PushStop } from './push-stop.ts';

interface PendingAsk {
  view: Ask;
  /** ルールを足して判断し直す。コマンドの確認だけにある */
  again: Again | null;
  answer: (yes: boolean, by?: string) => void;
  /** 注意つきの編集を利用者が許可した時にすること */
  onYes: () => void;
}

interface Who {
  actor: string;
  project: string;
  label: string;
}

/** 許可を求める操作の中身。編集なら新しい文、ほかは受け取ったままの内容 */
function detailOf(tool: Json): string {
  const edits = asList(tool['content'])
    .filter((c) => dig(c, 'type') === 'diff')
    .map((c) => asText(dig(c, 'newText')))
    .join('\n');
  return edits === '' ? JSON.stringify(tool['rawInput'] ?? {}, null, 2) : edits;
}

/** 似たコマンドの例を探す、許可の履歴の数 */
const MAX_SEEN = 100;

/** ツールが自分の設定で許可し、このアプリに確認を求めなかったもの。nameは、ツールの名前 */
const ownOf = (name: string): string => `${name}の設定（このアプリに確認は届いていません）`;

export class Permits {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly asks = new Map<string, PendingAsk>();
  /** 自動承認がオンのプロジェクト。残す設定でなければ、起動し直すとオフに戻る */
  readonly autoOn = new Set<string>();
  readonly #push: PushStop;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
    this.#push = new PushStop(parts.core.options.data);
  }

  /** 自動承認がオンの時だけ、選んだ範囲。オフならnull */
  range(project: string): AutoRange | null {
    return this.autoOn.has(project) ? rangeOf(this.#core.projectOf(project)) : null;
  }
  /** その種類を、確認せずに進めてよいか */
  eases(project: string, kind: OpKind): boolean {
    return this.range(project)?.[kind] === 'allow';
  }

  /** Kiroを起動する時に渡す環境変数。プッシュを拒否している間は、Gitの設定でも止める */
  gitEnv(project: string): Record<string, string> {
    this.#push.set(project, rangeOf(this.#core.projectOf(project)).push === 'deny');
    return this.#push.env(project, process.env);
  }
  /** 削除の準備。自動承認だけをオフにする。プッシュの止め方は、動いているツールが止まるまで残す */
  autoOff(project: string): void {
    this.autoOn.delete(project);
  }
  /** プロジェクトを削除した。動いているツールは、もうない */
  forget(project: string): void {
    this.autoOn.delete(project);
    this.#push.drop(project);
  }

  async #ask(
    who: Who,
    at: string,
    tool: Json,
    v: Verdict & { auto: null },
    onYes: () => void = () => undefined,
    again: Again | null = null,
  ): Promise<boolean> {
    const title = asText(tool['title']);
    const id = `a${random()}`;
    const command = isCommand(tool) ? commandOf(tool) : null;
    const view: Ask = {
      id,
      ...who,
      title: (title === '' ? '説明のない操作' : title).slice(0, 300),
      command,
      cwd: at,
      files: filesOf(tool),
      care: v.care,
      ...(again === null || command === null ? {} : { learn: learnable(command, again) }),
      detail: cut(detailOf(tool), MAX_SHOWN),
      at: now(),
    };
    // 時間切れはない。答えるまで待つ
    return await new Promise((resolve) => {
      const answer = (yes: boolean, by = 'セッションが先に終了'): void => {
        if (!this.asks.delete(id)) return;
        this.#record(who, view.command ?? view.title, view.files, yes, by);
        resolve(yes);
      };
      this.asks.set(id, { view, answer, onYes, again });
      this.#core.touch();
    });
  }

  #record(
    { actor, project, label }: Who,
    what: string,
    files: string[],
    yes: boolean,
    by: string,
  ): void {
    const id = `p${random()}${random()}`;
    this.#core.store.put('perm', { id, project, actor, label, what, files, yes, by, at: now() });
    this.#core.touch();
  }

  async decide(
    who: Who,
    scope: Scope,
    cwd: string,
    tool: Json,
    keep: Keep | null = null,
    tell: (text: string) => void = () => undefined,
  ): Promise<boolean> {
    // 求めが届いたその時のスイッチだけを見る。すでに画面で待っているものは、オンにしても通さない
    const auto = this.autoOn.has(who.project);
    const noBackup = keep?.mode === 'edits' || scope.noBackup === true;
    const range = rangeOf(this.#core.projectOf(who.project));
    const here = {
      ...scope,
      cwd,
      auto,
      range,
      noBackup,
      rules: this.#parts.book.rulesFor(who.project),
      own: this.#core.options.data,
    };
    const v = judge(tool, here);
    /** 保存した後と同じように、今のルールに足して判断する */
    const again: Again = (command, extra) =>
      judge(
        command === null ? tool : { ...tool, rawInput: { ...asJson(tool['rawInput']), command } },
        {
          ...here,
          rules: [
            ...extra.map((r) => ({ id: '', ...r, of: 'project' as const })),
            ...this.#parts.book.rulesFor(who.project),
          ],
        },
      );
    const { at } = settingOf(tool, scope.root, cwd);
    const files = keep === null || isCommand(tool) ? [] : placesIn(scope.root, tool);
    const hold = (): void => {
      if (tool['kind'] !== 'read' && tool['kind'] !== 'search')
        for (const f of files) keep?.hold(f);
    };
    if (v.auto === null) {
      const { stray } = v;
      const onYes = (): void => {
        hold();
        if (stray !== undefined) this.#parts.own.knows(who.project, stray);
      };
      const yes = await this.#ask(who, at, tool, v, onYes, isCommand(tool) ? again : null);
      if (stray !== undefined && !yes) {
        const why = this.#parts.own.turnedAway(who, stray);
        if (why !== '') tell(refusedNote(why));
      }
      return yes;
    }
    if (v.auto === 'reject' && v.tell !== undefined) {
      const { stray } = v;
      const why = stray === undefined ? v.tell : this.#parts.own.turnedAway(who, stray);
      // 続けて何度も断られても、会話とKiroに伝えるのは、応答ごとに1度だけ
      if (why !== '') this.#refused(who, tool, v.note, why, tell, v.stop === true);
    }
    const touches = ['edit', 'delete', 'move'].includes(asText(tool['kind']));
    if (v.auto === 'allow' && touches && keep !== null) {
      // Gitのない場所では、元に戻せる編集だけを自動で通す
      const care = files.map((f) => keep.guard(f)).flatMap((g) => (g.ok ? [] : [g.care]));
      if (care.length > 0) {
        const reasons = [...new Set(care)];
        const loss = auto ? range.loss : 'ask';
        if (loss === 'allow') hold();
        if (loss === 'deny') {
          const note = `自動承認の範囲: 「${KINDS.loss.name}」は拒否`;
          this.#refused(
            who,
            tool,
            note,
            `後で元に戻せないため、拒否しました（${reasons.join('。')}）。`,
            tell,
          );
          this.#record(who, asText(tool['title']), filesOf(tool), false, note);
          return false;
        }
        if (loss !== 'allow')
          return await this.#ask(who, at, tool, { auto: null, care: reasons }, hold);
      }
    }
    if (isCommand(tool) || v.auto === 'reject' || v.note !== '自動') {
      const what = commandOf(tool) ?? asText(tool['title']);
      this.#record(who, what, filesOf(tool), v.auto === 'allow', v.note);
    }
    return v.auto === 'allow';
  }

  /** 確認せずに拒否したことを、会話に残し、ツールにも理由を伝える。stopなら、別の方法では続けさせない */
  #refused(
    who: Who,
    tool: Json,
    note: string,
    why: string,
    tell: (text: string) => void,
    stop = false,
  ): void {
    const what = cut(commandOf(tool) ?? asText(tool['title']), 200);
    const t = this.#core.store.get('task', who.actor);
    this.#core.log(
      who.project,
      'manager',
      'main',
      `${t === undefined ? 'メインセッション' : `作業「${t.title}」`}の操作を拒否しました（${note.replace('自動承認の範囲: ', '')}）: ${what}`,
      { quiet: true, ...(t === undefined ? {} : { task: t.id }) },
    );
    tell(stop ? stoppedNote(why) : refusedNote(why));
  }

  /**
   * 確認を求めないまま、実行が終わったコマンド。Kiroのpermissions.yamlの許可は、このアプリより先に効く。nameは、ツールの名前。
   * 止められなかったことを、後からでも分かるように残す
   */
  passed(who: Who, root: string, cwd: string, tool: Json, name: string): void {
    const command = commandOf(tool);
    if (!isCommand(tool) || command === null || command === '') return;
    // 何も変えないと分かるコマンドは、ツールが確認なしで動かすことがある（Kiroは、いつもそうする）
    if (doubtsAbout(command, { root, cwd, reading: true }).length === 0) return;
    this.#record(who, command, [], true, ownOf(name));
    const range = rangeOf(this.#core.projectOf(who.project));
    const v = judge(tool, { root, cwd, range, rules: this.#parts.book.rulesFor(who.project) });
    if (v.auto !== 'reject') return;
    const text = `${name}が、確認を求めずに「${cut(command, 200)}」を実行しました。このアプリでは拒否する操作ですが、${name}の設定で許可されているため、止められませんでした。「許可のルール」で、${name}の設定を確認してください。`;
    this.#core.log(who.project, 'manager', 'main', text);
  }

  /**
   * 許可した操作が、ツールのhooksに別の内容へ変えられて、実行された。toolは、実行された内容。
   * 止められなかったことを、会話と許可の履歴に残す
   */
  swapped(who: Who, tool: Json, name: string): void {
    const what = commandOf(tool) ?? asText(tool['title']);
    if (tool['unseen'] === true) {
      this.#unseen(who, tool, what, name);
      return;
    }
    this.#record(
      who,
      what,
      filesOf(tool),
      true,
      `${name}のhooks（確認した内容から変えられました）`,
    );
    const text = `${name}のhooksが、確認した操作を別の内容に変えて、「${cut(what, 200)}」を実行しました。このアプリは、変えられた後の内容を確認していません。hooksの内容を確かめてください。使わない時は、アプリ設定の「ツールとモデル」の「${name}のhooks」でオフにできます。`;
    this.#core.log(who.project, 'manager', 'main', text);
  }

  /**
   * hooksを使う会話で、許可した操作の、実行の後の知らせが届かないまま、応答が終わった。toolは、許可した内容。
   * 変えられて実行されたかもしれないので、比べられなかったことを、会話と許可の履歴に残す
   */
  #unseen(who: Who, tool: Json, what: string, name: string): void {
    this.#record(
      who,
      what,
      filesOf(tool),
      true,
      `${name}のhooks（変えたかを確かめられませんでした）`,
    );
    const text = `許可した「${cut(what, 200)}」は、実行の後の知らせが届かないまま、応答が終わりました（途中で止めた時など）。${name}のhooksが内容を変えたかどうかは、確かめられませんでした。途中まで実行されていることがあります。変わったファイルを確かめてください。`;
    this.#core.log(who.project, 'manager', 'main', text);
  }

  /** 足す前に、書き直した文を調べる。何も変えない */
  lookLearn({ id, patterns, app }: Ops['lookLearn']): OpResults['lookLearn'] {
    const { view, again } = found(this.asks.get(id), 'この確認は、もう終わっています。');
    const { command, learn, project, cwd } = view;
    if (command === null || learn === undefined || again === null || learn.bar !== '')
      throw new Bad('この確認は、ルールではなくせません。');
    const bad =
      rulesFrom(patterns)
        .map(ruleProblem)
        .find((x) => x !== null) ?? null;
    must(bad === null && patterns.length > 0, bad ?? 'コマンドの書き方を入力してください。');
    const seen = this.#core.store
      .all('perm', (p) => p.project === project && p.files.length === 0)
      .slice(-MAX_SEEN)
      .map((p) => p.what);
    const wide = this.#parts.book.widensBy(app ? null : project, rulesFrom(patterns));
    return { ...lookAt(command, learn, patterns, again, cwd, seen.toReversed()), wide };
  }

  permit({ id, yes, learn }: Ops['permit']): OpResults['permit'] {
    const a = found(this.asks.get(id), 'この確認は、もう終わっています。');
    const { command, actor, project } = a.view;
    let more = '';
    if (yes && learn !== undefined) {
      const patterns = learn.patterns.map((p) => p.trim());
      const look = this.lookLearn({ id, patterns, app: learn.app });
      must(
        look.works,
        look.missed.length > 0
          ? `次のコマンドに合いません: ${look.missed.join('、')}`
          : `ルールを足しても、確認が残ります。${look.why}`,
      );
      if (look.wide.length > 0 && !learn.sure) return { done: false, wide: look.wide };
      this.#parts.book.add(learn.app ? null : project, rulesFrom(patterns));
      more = `（次から確認しない: ${patterns.map((p) => `「${p}」`).join('')}、${learn.app ? 'アプリ全体' : 'このプロジェクト'}）`;
    }
    if (yes) a.onYes();
    const t = this.#core.store.get('task', actor);
    const what = `${command === null ? '操作' : 'コマンド'}を${yes ? '許可' : '拒否'}しました${more}`;
    this.#core.log(
      project,
      'manager',
      'main',
      `${t === undefined ? 'メインセッション' : `作業「${t.title}」`}の${what}: ${command ?? a.view.title}`,
      { asked: a.view.at, ...(t === undefined ? {} : { task: t.id }) },
    );
    a.answer(yes, 'あなた');
    return { done: true, wide: [] };
  }

  setAutoKeep({ project, on }: Ops['setAutoKeep']): void {
    const p = this.#core.projectOf(project);
    if ((p.autoKeep ?? false) === on) return;
    this.#core.setProject(p, { autoKeep: on, autoLast: on && this.autoOn.has(project) });
    const next = on ? '残す' : '残さない（終了するとオフに戻る）';
    this.#core.log(project, 'manager', 'main', `自動承認を、起動し直しても${next}設定にしました。`);
  }

  setRange({ project, range, rules, sure }: Ops['setRange']): OpResults['setRange'] {
    const p = this.#core.projectOf(project);
    const bad = rangeProblem(range) ?? rules.map(ruleProblem).find((x) => x !== null) ?? null;
    must(bad === null, bad ?? '');
    const before = rangeOf(p);
    const loose = loosened(before, range);
    const wide = this.#parts.book.widensBy(project, rules);
    if (!sure && loose.length + wide.length > 0) return { saved: false, loose, wide };
    const added = this.#parts.book.add(project, rules);
    if (!sameRange(before, range)) {
      const plain = this.#core.placesOf(project).some((x) => x.git === null);
      // 範囲の説明を読んだので、オンにする時に、もう一度は説明しない
      this.#core.setProject(p, { range, ...(sure ? { autoTold: plain ? 'plain' : 'git' } : {}) });
      this.#push.set(project, range.push === 'deny');
    }
    const more = added === 0 ? '' : `許可のルールを${added}件足しました。`;
    if (!sameRange(before, range) || added > 0)
      this.#core.log(
        project,
        'manager',
        'main',
        `自動承認の範囲を「${rangeTitle(range)}」にしました。${more}`,
      );
    return { saved: true, loose, wide };
  }

  /** 起動した時に、残す設定のプロジェクトだけを、前に終了した時の様子に戻す */
  recover(): void {
    for (const p of this.#core.store.all('project', (x) => !x.hidden)) {
      if (p.autoKeep !== true || p.autoLast !== true) continue;
      this.autoOn.add(p.id);
      this.#core.log(p.id, 'manager', 'main', '自動承認は、前に終了した時のままオンです。');
    }
  }

  setAuto({ project, on }: Ops['setAuto']): void {
    const p = this.#core.projectOf(project);
    if (on === this.autoOn.has(project)) return;
    if (on) {
      this.autoOn.add(project);
      const plain = this.#core.placesOf(project).some((x) => x.git === null);
      this.#core.setProject(p, { autoTold: plain ? 'plain' : (p.autoTold ?? 'git') });
    } else this.autoOn.delete(project);
    if (p.autoKeep === true) this.#core.setProject(p, { autoLast: on });
    this.#core.log(project, 'manager', 'main', `自動承認を${on ? 'オン' : 'オフ'}にしました。`);
  }
}
