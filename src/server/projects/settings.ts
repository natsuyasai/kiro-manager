// アプリ設定。
import path from 'node:path';
import { MAX_AT_ONCE } from '../../shared/plan.ts';
import { paneWidth } from '../../shared/states.ts';
import type { Ops, Settings } from '../../shared/types.ts';
import type { Core } from '../common/core.ts';
import { Bad, must } from '../common/errors.ts';
import { foldPath } from '../common/proc.ts';
import type { Parts } from '../parts.ts';
import { badPath, plainPath, realAhead, rootRefusal, storeRefusal, within } from './place.ts';

const isNew = (a: string, b: string): boolean => foldPath(a) !== foldPath(b);

export class SettingsKeeper {
  readonly #core: Core;
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#core = parts.core;
    this.#parts = parts;
  }

  get root(): string {
    return this.#core.settings().root;
  }

  /** 起動の時に指定された、既定のフォルダ */
  setRoot(root: string): void {
    this.#save({ ...this.#core.settings(), root });
  }

  /** 前と違う場所だけを確かめる。前の版で決めた場所は、そのまま使い続けられる */
  setSettings(change: Ops['setSettings']): void {
    const old = this.#core.settings();
    const { wtRoot = old.wtRoot, root = old.root } = change;
    const next = { ...old, ...change, wtRoot: plainPath(wtRoot), root: plainPath(root) };
    const projects = this.#core.store.all('project');
    if (isNew(next.root, old.root)) {
      const why =
        badPath(next.root) ??
        rootRefusal(realAhead(path.resolve(next.root)), this.#parts.places.grounds(projects));
      if (why !== null) throw new Bad(why, 'root');
    }
    if (isNew(next.wtRoot, old.wtRoot)) {
      // 書き方で断る場所は、重なりを調べられないので、保存しない
      const why =
        badPath(next.wtRoot) ??
        storeRefusal(realAhead(path.resolve(next.wtRoot)), this.#parts.places.grounds(projects));
      if (why !== null) throw new Bad(why, 'wtRoot');
    }
    this.#save(next);
  }

  #save({ max, hooks, claudeHooks, backs, code, wtRoot, root, sendKey }: Settings): void {
    must(
      Number.isInteger(max) && max >= 1 && max <= MAX_AT_ONCE,
      `同時に実行する作業の数は、1から${MAX_AT_ONCE}までです。`,
      'max',
    );
    const full = 'C:\\ から始まるパスを入力してください。';
    must(path.isAbsolute(wtRoot), full, 'wtRoot');
    must(path.isAbsolute(root), full, 'root');
    const paths = { wtRoot: path.resolve(wtRoot), root: path.resolve(root) };
    must(
      !within(paths.root, paths.wtRoot) && !within(paths.wtRoot, paths.root),
      '既定のフォルダと作業用コピーの保存先は、別のフォルダにしてください。',
      foldPath(paths.wtRoot) === foldPath(this.#core.settings().wtRoot) ? 'root' : 'wtRoot',
    );
    this.#core.store.put('kv', {
      ...this.#core.settings(),
      max,
      hooks,
      ...(claudeHooks === undefined ? {} : { claudeHooks }),
      backs,
      code,
      sendKey,
      ...paths,
    });
    this.#core.touch();
  }

  setTheme({ theme }: Ops['setTheme']): void {
    this.#core.store.put('kv', { ...this.#core.settings(), theme });
    this.#core.touch();
  }

  setPane({ width }: Ops['setPane']): void {
    must(Number.isFinite(width), '詳細パネルの幅が正しくありません。');
    this.#core.store.put('kv', { ...this.#core.settings(), pane: paneWidth(width) });
    this.#core.touch();
  }

  /** 左の欄の開き方。次に起動した時も、同じ開き方で始める */
  setTree({ open }: Ops['setTree']): void {
    this.#core.store.put('kv', { ...this.#core.settings(), tree: open });
    this.#core.touch();
  }
}
