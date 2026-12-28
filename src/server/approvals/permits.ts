// Kiroからの許可の求め。決まりで答えるか、利用者に聞く。
import type { Ask, Ops } from '../../shared/types.ts';
import type { Keep } from '../changes/keep.ts';
import type { Core } from '../common/core.ts';
import { found } from '../common/errors.ts';
import { asList, asText, dig } from '../common/json.ts';
import type { Json } from '../common/json.ts';
import { cut } from '../common/text.ts';
import { MAX_SHOWN, now, placesIn, random } from '../common/values.ts';
import type { Parts } from '../parts.ts';
import { doubtsAbout } from './auto.ts';
import { commandOf, filesOf, isCommand, judge, settingOf } from './policy.ts';
import type { Scope, Verdict } from './policy.ts';

interface PendingAsk {
  view: Ask;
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

/** Kiroが自分の設定で許可し、このアプリに確認を求めなかったもの */
const KIRO_OWN = 'Kiroの設定（このアプリに確認は届いていません）';

export class Permits {
  readonly #core: Core;
  readonly #parts: Parts;
  readonly asks = new Map<string, PendingAsk>();
  /** 自動承認がオンのプロジェクト。残す設定でなければ、起動し直すとオフに戻る */
  readonly autoOn = new Set<string>();

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  async #ask(
    who: Who,
    at: string,
    tool: Json,
    v: Verdict & { auto: null },
    onYes: () => void = () => undefined,
  ): Promise<boolean> {
    const title = asText(tool['title']);
    const id = `a${random()}`;
    const view: Ask = {
      id,
      ...who,
      title: (title === '' ? 'Kiroから説明のない操作' : title).slice(0, 300),
      command: isCommand(tool) ? commandOf(tool) : null,
      cwd: at,
      files: filesOf(tool),
      care: v.care,
      canRemember: v.canRemember && this.#core.store.get('task', who.actor) !== undefined,
      detail: cut(detailOf(tool), MAX_SHOWN),
      at: now(),
    };
    // 時間切れはない。答えるまで待つ
    return await new Promise((resolve) => {
      const answer = (yes: boolean, by = 'Kiroが先に終了'): void => {
        if (!this.asks.delete(id)) return;
        this.#record(who, view.command ?? view.title, view.files, yes, by);
        resolve(yes);
      };
      this.asks.set(id, { view, answer, onYes });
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
  ): Promise<boolean> {
    // 求めが届いたその時のスイッチだけを見る。すでに画面で待っているものは、オンにしても通さない
    const auto = this.autoOn.has(who.project);
    const noBackup = keep?.mode === 'edits' || scope.noBackup === true;
    const v = judge(tool, {
      ...scope,
      cwd,
      auto,
      noBackup,
      rules: this.#parts.book.rulesFor(who.project),
      own: this.#core.options.data,
    });
    const { at } = settingOf(tool, scope.root, cwd);
    const files = keep === null || isCommand(tool) ? [] : placesIn(scope.root, tool);
    const hold = (): void => {
      if (tool['kind'] !== 'read' && tool['kind'] !== 'search')
        for (const f of files) keep?.hold(f);
    };
    if (v.auto === null) return await this.#ask(who, at, tool, v, hold);
    if (v.auto === 'allow' && tool['kind'] === 'edit' && keep !== null) {
      // Gitのない場所では、元に戻せる編集だけを自動で通す
      const care = files.map((f) => keep.guard(f)).flatMap((g) => (g.ok ? [] : [g.care]));
      if (care.length > 0) {
        const reasons = [...new Set(care)];
        return await this.#ask(
          who,
          at,
          tool,
          { auto: null, care: reasons, canRemember: false },
          hold,
        );
      }
    }
    if (isCommand(tool) || v.auto === 'reject' || v.note !== '自動') {
      const what = commandOf(tool) ?? asText(tool['title']);
      this.#record(who, what, filesOf(tool), v.auto === 'allow', v.note);
    }
    return v.auto === 'allow';
  }

  /**
   * 確認を求めないまま、実行が終わったコマンド。Kiroのpermissions.yamlの許可は、このアプリより先に効く。
   * 止められなかったことを、後からでも分かるように残す
   */
  passed(who: Who, root: string, cwd: string, tool: Json): void {
    const command = commandOf(tool);
    if (!isCommand(tool) || command === null || command === '') return;
    // 何も変えないと分かるコマンドは、Kiroがいつも確認なしで動かす
    if (doubtsAbout(command, { root, cwd, reading: true }).length === 0) return;
    this.#record(who, command, [], true, KIRO_OWN);
    const v = judge(tool, { root, cwd, rules: this.#parts.book.rulesFor(who.project) });
    if (v.auto !== 'reject') return;
    const text = `Kiroが、確認を求めずに「${cut(command, 200)}」を実行しました。このアプリでは拒否する操作ですが、Kiroの設定で許可されているため、止められませんでした。「許可のルール」で、Kiroの設定を確認してください。`;
    this.#core.log(who.project, 'manager', 'main', text);
  }

  permit({ id, yes, remember }: Ops['permit']): void {
    const a = found(this.asks.get(id), 'この確認は、もう終わっています。');
    const { command, canRemember, actor } = a.view;
    if (yes && remember && canRemember && command !== null) {
      const t = this.#core.taskOf(actor);
      this.#core.setTask(t, { remember: [...new Set([...t.remember, command])] });
    }
    if (yes) a.onYes();
    const t = this.#core.store.get('task', actor);
    const what = `${command === null ? '操作' : 'コマンド'}を${yes ? '許可' : '拒否'}しました${yes && remember && canRemember ? '（次から確認しない）' : ''}`;
    this.#core.log(
      a.view.project,
      'manager',
      'main',
      `${t === undefined ? 'メインセッション' : `作業「${t.title}」`}の${what}: ${command ?? a.view.title}`,
      { asked: a.view.at, ...(t === undefined ? {} : { task: t.id }) },
    );
    a.answer(yes, 'あなた');
  }

  setAutoKeep({ project, on }: Ops['setAutoKeep']): void {
    const p = this.#core.projectOf(project);
    if ((p.autoKeep ?? false) === on) return;
    this.#core.setProject(p, { autoKeep: on, autoLast: on && this.autoOn.has(project) });
    const next = on ? '残す' : '残さない（終了するとオフに戻る）';
    this.#core.log(project, 'manager', 'main', `自動承認を、起動し直しても${next}設定にしました。`);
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
